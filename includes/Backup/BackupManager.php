<?php
/**
 * Drives a BackupJob through its phases, one bounded step per call.
 *
 * Callers (BackupAjax::process) invoke process_step() repeatedly until the
 * job reaches a terminal status. Each step does a fixed amount of work so
 * it stays within typical PHP execution time limits no matter how large
 * the site is — this is what makes the engine timeout-safe.
 *
 * The final phase only stages files and a database dump under the
 * protected storage directory; turning that staged output into a .wbp
 * archive is handled by the Archive Writer (next development phase).
 *
 * @package WPBP\Backup
 */

namespace WPBP\Backup;

use WPBP\Core\Database\BackupsRepository;
use WPBP\Core\Database\JobsRepository;
use WPBP\Core\Settings;
use WPBP\Remote\RemoteStorage;
use WPBP\Restore\ArchiveReader;
use WPBP\Utils\Errors;
use WPBP\Utils\FileSystem;
use WPBP\Utils\Logger;
use WPBP\Utils\Sanitizer;

defined( 'ABSPATH' ) || exit;

// Backup archives and upload chunks are streamed in bounded blocks with native
// file handles (fopen/fread/fwrite/rename): WP_Filesystem has no streaming API.
// Every path is inside Wrensafe's protected storage directory, a PHP upload
// temp file, or validated by WPBP\Security\PathValidator.
// phpcs:disable WordPress.WP.AlternativeFunctions

class BackupManager {

	private const FILE_TYPES = array( 'full', 'files', 'media', 'uploads', 'themes', 'plugins', 'custom' );
	private const DB_TYPES   = array( 'full', 'database' );

	/** Transient holding the id of a backup job the user has asked to cancel. */
	const CANCEL_TRANSIENT = 'wpbp_backup_cancel';

	/** Transient that throttles the stale-job watchdog to one sweep per interval. */
	private const WATCHDOG_TRANSIENT = 'wpbp_backup_watchdog_ran';

	/** A running job whose heartbeat is older than this is considered dead. */
	const STALE_JOB_MINUTES = 10;

	/**
	 * Wall-clock deadline for the current AJAX step. Each phase does bounded
	 * work and returns before this, persisting its cursor so the browser's
	 * next request resumes it — the fix for live hosts (max_execution_time
	 * 30) killing one huge archive/checksum request and leaving the job
	 * stuck "running" at 90% with nothing logged.
	 */
	private static function request_deadline(): float {
		$max    = (int) ini_get( 'max_execution_time' );
		$budget = ( $max > 0 && $max < 20 ) ? max( 4, $max - 6 ) : 10;

		return microtime( true ) + $budget;
	}

	public function tmp_dir_for_job( int $job_id ): string {
		return FileSystem::job_tmp_dir( $job_id );
	}

	/**
	 * Flag a running backup job for cancellation. The job stops at the next
	 * safe checkpoint (the start of its next bounded step), before any archive
	 * is finalized into a completed backup record.
	 */
	public static function request_cancel( int $job_id ): void {
		set_transient( self::CANCEL_TRANSIENT, $job_id, HOUR_IN_SECONDS );
	}

	public static function is_cancel_requested( int $job_id ): bool {
		return (int) get_transient( self::CANCEL_TRANSIENT ) === $job_id;
	}

	private function clear_cancel(): void {
		delete_transient( self::CANCEL_TRANSIENT );
	}

	/**
	 * Perform one bounded unit of work for the given job.
	 *
	 * $encryption_password is never persisted — it only exists in memory
	 * for this single request, used solely if this step happens to be the
	 * archive step of a backup with encryption enabled.
	 */
	public function process_step( BackupJob $job, string $encryption_password = '' ): void {
		// One step at a time (AbstractJob::lock_step()): two requests appending to the same
		// archive would break it, so a retry of a step that is still running answers "busy".
		if ( ! $job->lock_step() ) {
			return;
		}

		try {
			if ( ! $job->is_finished() ) {
				$this->run_step( $job, $encryption_password );
			}
		} finally {
			$job->unlock_step();
		}
	}

	private function run_step( BackupJob $job, string $encryption_password ): void {
		$payload = $job->payload();
		$phase   = $payload['phase'] ?? 'init';

		// Extra head-room where the host allows it; each phase still returns
		// within its own deadline so hosts that ignore this stay safe.
		if ( function_exists( 'set_time_limit' ) ) {
			@set_time_limit( 0 ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged, WordPress.PHP.DiscouragedPHPFunctions.runtime_configuration_set_time_limit, Squiz.PHP.DiscouragedFunctions.Discouraged -- extra time where the host allows it; every step is still time-budgeted.
		}

		// Cancelled once the backup is made and in the list (its check or its
		// off-site copy is running): the backup stays, only the rest is skipped.
		if ( self::is_cancel_requested( $job->id() ) && ! empty( $payload['backup_id'] ) && in_array( $phase, array( 'verify_backup', 'remote_copy' ), true ) ) {
			$this->clear_cancel();

			if ( 'remote_copy' === $phase ) {
				$backup = BackupsRepository::find( (int) $payload['backup_id'] );
				$state  = (array) ( $payload['remote_state'] ?? array() );

				// Nothing saved yet (its first request was cut off): what was started is found by the backup's name.
				RemoteStorage::abort( array() !== $state || null === $backup ? $state : array( 'name' => (string) $backup['file_name'] ) );
			}

			unset( $payload['remote_state'] );
			$payload['destination'] = 'local'; // Nor an add-on's cloud upload (finish()).
			Logger::warning( 'backup_cancelled_late: The backup was cancelled while ' . self::log_step( (string) $phase ) . ', after ' . BackupsRepository::describe( (int) $payload['backup_id'], false ) . ' was made. The backup was kept; the rest (its check or off-site copy) was skipped.', array(), $job->id() );
			$this->finish( $job, $payload );
			return;
		}

		// Honour a cancellation request at the start of any step. Every phase
		// before 'record' is safe to cancel — nothing exists yet except temp
		// files and (during the archive phases) a partial archive, both of
		// which are deleted here. From 'record' on, a completed backup exists
		// (or is being recorded): its file is never deleted by a cancel.
		if ( empty( $payload['backup_id'] ) && self::is_cancel_requested( $job->id() ) && ! in_array( $phase, array( 'record', 'upload_cloud' ), true ) ) {
			$this->clear_cancel();
			FileSystem::delete_directory( $this->tmp_dir_for_job( $job->id() ) );

			// Remove the partially written archive, if the writer had started.
			if ( ! empty( $payload['aw_dest'] ) ) {
				foreach ( array( $payload['aw_dest'], $payload['aw_dest'] . '.encrypting.tmp' ) as $partial ) {
					if ( file_exists( $partial ) ) {
						wp_delete_file( $partial );
					}
				}
			}

			$job->cancel();
			Logger::warning( 'backup_cancelled: The backup was cancelled while ' . self::log_step( (string) $phase ) . '; its temporary files were removed.', array(), $job->id() );
			return;
		}

		try {
			switch ( $phase ) {
				case 'init':
					$this->step_init( $job, $payload );
					break;

				case 'scan_files':
					$this->step_scan_files( $job, $payload );
					break;

				case 'export_db':
					$this->step_export_db( $job, $payload );
					break;

				case 'archive':
					$this->step_archive_begin( $job, $payload );
					break;

				case 'archive_db':
					$this->step_archive_db( $job, $payload );
					break;

				case 'archive_files':
					$this->step_archive_files( $job, $payload );
					break;

				case 'archive_meta':
					$this->step_archive_meta( $job, $payload );
					break;

				case 'encrypt':
					$this->step_encrypt( $job, $payload, $encryption_password );
					break;

				case 'checksum':
					$this->step_checksum( $job, $payload );
					break;

				case 'record':
					$this->step_record( $job, $payload );
					break;

				case 'verify_backup':
					$this->step_verify_backup( $job, $payload );
					break;

				case 'remote_copy':
					$this->step_remote_copy( $job, $payload );
					break;

				case 'upload_cloud':
					$this->step_upload_cloud( $job, $payload );
					break;

				default:
					$job->mark_failed( __( 'Unknown backup phase.', 'wrensafe' ) );
			}
		} catch ( \Throwable $e ) {
			$message = Errors::text( $e );

			Logger::failed( 'backup_failed: ' . self::log_type( (string) ( $payload['backup_type'] ?? 'full' ) ) . ' backup failed while ' . self::log_step( (string) $phase ) . ': ' . $message, array(), $job->id() );
			$job->mark_failed( $message );
		}
	}

	/**
	 * Watchdog: mark long-silent "running" backup jobs as failed so a PHP
	 * request the server killed mid-step (fatal, OOM, hard timeout) can never
	 * leave a job stuck at 90% forever with nothing in the Activity Logs —
	 * exactly what the live debug bundle showed. Throttled to one sweep per
	 * 5 minutes; called from BackupAjax and the Backup/Dashboard pages.
	 */
	public static function fail_stale_jobs(): void {
		if ( false !== get_transient( self::WATCHDOG_TRANSIENT ) ) {
			return;
		}

		set_transient( self::WATCHDOG_TRANSIENT, 1, 5 * MINUTE_IN_SECONDS );

		foreach ( JobsRepository::list_stale_running( 'backup', self::STALE_JOB_MINUTES ) as $row ) {
			$job = BackupJob::get( (int) $row['id'] );

			if ( null === $job ) {
				continue;
			}

			// A step still running (slow storage) holds the job's step lock: it hasn't stopped responding.
			if ( ! $job->lock_step( 0 ) ) {
				continue;
			}

			try {
				self::fail_stale_job( $job, $row );
			} finally {
				$job->unlock_step();
			}
		}
	}

	/** Marks one silent backup failed and removes what it left (its step lock is held). */
	private static function fail_stale_job( BackupJob $job, array $row ): void {
		// Read again under the lock: a step that ended just before may have saved it.
		$fresh = \WPBP\Core\Database\JobsRepository::find( $job->id() );

		if ( ! in_array( $job->status(), array( BackupJob::STATUS_RUNNING, BackupJob::STATUS_PENDING ), true ) || null === $fresh || strtotime( (string) $fresh['updated_at'] ) > strtotime( current_time( 'mysql' ) ) - self::STALE_JOB_MINUTES * MINUTE_IN_SECONDS ) {
			return;
		}

		$payload = $job->payload();
		$phase   = (string) ( $payload['phase'] ?? 'unknown' );
		$step    = (string) ( $row['current_step'] ?? '' );

		$message = sprintf(
			/* translators: %s: backup phase the job stopped in */
			__( 'Backup failed: the job stopped responding during %s (the server likely killed the request — timeout, memory limit, or a fatal error).', 'wrensafe' ),
			'' !== $step ? $step : $phase
		);

		$job->mark_failed( $message );
		Logger::failed( 'backup_stale_job_failed: The backup stopped while ' . self::log_step( (string) $phase ) . ': no step ran for over ' . self::STALE_JOB_MINUTES . ' minutes (' . $step . '). It was marked failed and its temporary files were removed.', array(), $job->id() );

		// Clean up whatever the dead job left behind.
		FileSystem::delete_directory( FileSystem::job_tmp_dir( $job->id() ) );
		if ( ! empty( $payload['aw_dest'] ) && file_exists( $payload['aw_dest'] ) && empty( $payload['backup_id'] ) ) {
			wp_delete_file( $payload['aw_dest'] );
		}
	}

	/**
	 * Log a one-line environment summary and verify the storage/temp
	 * directories are actually writable before any work happens, so a
	 * live-host failure (permissions, open_basedir, security module, full
	 * disk) surfaces as an exact reason instead of a generic error later.
	 */
	private function check_backup_environment( BackupJob $job, string $tmp_dir ): void {
		Logger::info( 'backup_preflight_started: checking environment and storage paths.', array(), $job->id() );

		$backups_dir = FileSystem::backups_dir();
		$disk_free   = function_exists( 'disk_free_space' ) ? @disk_free_space( dirname( $backups_dir ) ) : false; // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged

		Logger::info(
			'backup_environment_summary: PHP ' . PHP_VERSION
				. ', WP ' . get_bloginfo( 'version' )
				. ', memory_limit ' . (string) ini_get( 'memory_limit' )
				. ', max_execution_time ' . (string) ini_get( 'max_execution_time' )
				. ', archive backend ' . ( class_exists( '\ZipArchive' ) ? 'ZipArchive' : ( ZipStreamWriter::available() ? 'built-in ZIP (no zip extension)' : ( class_exists( '\PharData' ) ? 'PharData' : 'none' ) ) )
				. ( false !== $disk_free ? ', disk free ' . size_format( (int) $disk_free ) : ', disk free unknown' ) . '.',
			array(),
			$job->id()
		);

		foreach ( array(
			array( $backups_dir, __( 'backups folder', 'wrensafe' ) ),
			array( $tmp_dir, __( 'temporary folder', 'wrensafe' ) ),
		) as list( $dir, $label ) ) {
			if ( ! is_dir( $dir ) || ! wp_is_writable( $dir ) ) {
				$message = sprintf(
					/* translators: 1: folder role ("backups folder" or "temporary folder"), 2: folder path */
					__( 'The %1$s is not writable (%2$s). Check file permissions/ownership or open_basedir restrictions on this server.', 'wrensafe' ),
					$label,
					Errors::utf8( basename( dirname( $dir ) ) . '/' . basename( $dir ) )
				);

				Logger::failed( 'backup_preflight_failed: ' . $message, array(), $job->id() );
				throw new \RuntimeException( esc_html( $message ) );
			}
		}

		Logger::info( 'backup_storage_paths_checked: backups and temp directories exist and are writable.', array(), $job->id() );
		Logger::info( 'backup_preflight_passed: environment and storage checks passed.', array(), $job->id() );
	}

	private function step_init( BackupJob $job, array $payload ): void {
		$type = $payload['backup_type'] ?? 'full';

		// Encryption was asked for: fail now, with the reason, rather than
		// after the whole site has been packed.
		if ( ! empty( $payload['encrypt'] ) ) {
			$reason = BackupEncryption::unavailable_reason();

			if ( '' !== $reason ) {
				throw new \RuntimeException( esc_html( $reason ) );
			}
		}

		$tmp_dir = $this->tmp_dir_for_job( $job->id() );
		FileSystem::ensure_protected_directory( $tmp_dir );
		FileSystem::ensure_protected_directory( FileSystem::backups_dir() );

		$this->check_backup_environment( $job, $tmp_dir );

		$needs_files = in_array( $type, self::FILE_TYPES, true );
		$needs_db    = in_array( $type, self::DB_TYPES, true );

		/**
		 * Choose the backup chain for this job. The free plugin always makes a
		 * full backup; an add-on can turn it into an incremental or
		 * differential link by returning a chain mode and its baseline.
		 *
		 * @param array{chain_mode:string,baseline_backup_id:int|null} $chain
		 * @param array                                               $payload Job payload.
		 */
		$chain              = (array) apply_filters(
			'wpbp_backup_chain',
			array(
				'chain_mode'         => 'full',
				'baseline_backup_id' => null,
			),
			$payload
		);
		$chain_mode         = in_array( $chain['chain_mode'] ?? '', array( 'full', 'incremental', 'differential' ), true ) ? $chain['chain_mode'] : 'full';
		$baseline_backup_id = 'full' === $chain_mode || empty( $chain['baseline_backup_id'] ) ? null : (int) $chain['baseline_backup_id'];
		$chain_mode         = null === $baseline_backup_id ? 'full' : $chain_mode;

		$payload['wp_version']         = get_bloginfo( 'version' ); // Again at the end: see ArchiveWriter.
		$payload['chain_mode']         = $chain_mode;
		$payload['baseline_backup_id'] = $baseline_backup_id;
		$payload['needs_files']        = $needs_files;
		$payload['needs_db']           = $needs_db;
		$payload['tables']             = $needs_db ? ( new DatabaseExporter() )->get_tables() : array();
		$payload['table_index']        = 0;
		$payload['row_offset']         = 0;
		$payload['db_manifest']        = array();
		$payload['file_count']         = 0;
		$payload['total_size']         = 0;

		if ( $needs_files ) {
			$payload['phase'] = 'scan_files';
		} elseif ( $needs_db ) {
			$payload['phase'] = 'export_db';
		} else {
			$payload['phase'] = 'archive';
		}

		$job->set_payload( $payload );
		$job->mark_running();
		$job->update_progress( 5, __( 'Preparing backup…', 'wrensafe' ) );

		Logger::info( 'backup_type_started: ' . $type . ' backup job #' . $job->id() . ' started.', array(), $job->id() );
	}

	private function step_scan_files( BackupJob $job, array $payload ): void {
		$type    = $payload['backup_type'] ?? 'full';
		$tmp_dir = $this->tmp_dir_for_job( $job->id() );

		$scanner = new FileScanner();
		$roots   = $scanner->get_roots_for_type( $type, $payload['custom_paths'] ?? array() );
		$cursor  = isset( $payload['scan_cursor'] ) && is_array( $payload['scan_cursor'] ) ? $payload['scan_cursor'] : array();

		// The directory stack lives in a tmp file, not the job payload, so a
		// site with thousands of folders doesn't bloat every payload write.
		$stack_file = $tmp_dir . 'scan-stack.json';

		if ( ! empty( $cursor ) && file_exists( $stack_file ) ) {
			$cursor['stack'] = json_decode( (string) file_get_contents( $stack_file ), true );
		}

		$handle = fopen( $tmp_dir . 'files.jsonl', empty( $cursor ) ? 'w' : 'a' );
		$done   = $scanner->scan_step( $roots, $handle, $this->resolve_baseline_checksums( $payload ), $cursor, self::request_deadline() );
		fclose( $handle );

		file_put_contents( $stack_file, wp_json_encode( $cursor['stack'] ) );
		$cursor['stack'] = null;

		$file_count = (int) $cursor['file_count'];

		if ( ! $done ) {
			$payload['scan_cursor'] = $cursor;
			$job->set_payload( $payload );
			$job->update_progress(
				5,
				sprintf( /* translators: %s: number of files found so far */ __( 'Scanning files… %s found so far', 'wrensafe' ), number_format_i18n( $file_count ) )
			);
			return;
		}

		wp_delete_file( $stack_file );
		unset( $payload['scan_cursor'] );

		$payload['file_count'] = $file_count;
		$payload['total_size'] = (int) $cursor['total_size'];
		$payload['phase']      = $payload['needs_db'] ? 'export_db' : 'archive';

		// Files the server doesn't let this site read: named in the log below and, when the backup is done, on the
		// screen that made it (ArchiveWriter adds those it couldn't open while packing).
		$payload['unreadable_files'] = (int) ( $cursor['unreadable'] ?? 0 );
		$payload['unreadable_names'] = array_slice( (array) ( $cursor['unreadable_names'] ?? array() ), 0, 10 );

		$job->set_payload( $payload );
		$job->update_progress(
			$payload['needs_db'] ? 35 : 82,
			sprintf( /* translators: %d: number of files */ __( 'Scanned %d files', 'wrensafe' ), $file_count )
		);

		Logger::info( 'Backup job #' . $job->id() . ' scanned ' . $file_count . ' files (' . size_format( (int) $cursor['total_size'] ) . ').', array(), $job->id() );

		if ( $cursor['excluded_count'] > 0 ) {
			Logger::info(
				'backup_exclusion_applied: skipped ' . $cursor['excluded_count'] . ' files (' . size_format( (int) $cursor['excluded_size'] ) . ') — other plugins\' backup archives, cache folders, and custom exclusions (see Settings → Backup).',
				array(),
				$job->id()
			);
		}

		// Files the server doesn't let this site read (since 1.3.2 named here, not left out without a word).
		$unreadable = (int) ( $cursor['unreadable'] ?? 0 );

		if ( $unreadable > 0 ) {
			$names = (array) ( $cursor['unreadable_names'] ?? array() );

			Logger::warning(
				'backup_files_unreadable: ' . $unreadable . ( 1 === $unreadable ? ' file could' : ' files could' ) . ' not be read and ' . ( 1 === $unreadable ? 'is' : 'are' ) . ' not in this backup: '
					. implode( ', ', $names ) . ( $unreadable > count( $names ) ? ' and ' . ( $unreadable - count( $names ) ) . ' more' : '' )
					. '. The server doesn\'t let this site open ' . ( 1 === $unreadable ? 'it' : 'them' ) . '; if you need ' . ( 1 === $unreadable ? 'it' : 'them' ) . ' in your backups, ask your host to make ' . ( 1 === $unreadable ? 'it' : 'them' ) . ' readable.',
				array(),
				$job->id()
			);
		}
	}

	/**
	 * Load the per-file checksums of whatever this backup should be
	 * compared against: the baseline itself for a differential, or the
	 * latest backup in the chain for an incremental.
	 *
	 * @return array<string,string>|null Entry name => sha256, or null for a full backup.
	 */
	private function resolve_baseline_checksums( array $payload ): ?array {
		if ( empty( $payload['baseline_backup_id'] ) ) {
			return null;
		}

		/**
		 * Checksums of the backup an incremental/differential job is compared
		 * against (entry name => sha256). Files whose checksum matches are
		 * left out of the new archive. Provided by an add-on.
		 *
		 * @param array|null $checksums null for a full backup.
		 * @param array      $payload   Job payload.
		 */
		$checksums = apply_filters( 'wpbp_backup_baseline_checksums', null, $payload );

		return is_array( $checksums ) ? $checksums : null;
	}

	/**
	 * Export each table to its own schema/data SQL file under the job's tmp
	 * dir (db/schema/{slug}.schema.sql, db/data/{slug}.data.sql), so the
	 * Archive Writer can pack a per-table database/manifest.json instead of
	 * one monolithic database.sql — this is what lets the Restore Engine
	 * replay tables individually and rewrite their prefix on the way in.
	 */
	private function step_export_db( BackupJob $job, array $payload ): void {
		$tables   = $payload['tables'] ?? array();
		$tmp_dir  = $this->tmp_dir_for_job( $job->id() );
		$deadline = self::request_deadline();
		$exporter = new DatabaseExporter();
		$table    = '';

		wp_mkdir_p( $tmp_dir . 'db/schema' );
		wp_mkdir_p( $tmp_dir . 'db/data' );

		// As many row chunks as fit in this request (one chunk per request
		// made a big wp_posts/wp_postmeta export take hundreds of requests).
		do {
			$table_index = (int) ( $payload['table_index'] ?? 0 );
			$row_offset  = (int) ( $payload['row_offset'] ?? 0 );

			if ( $table_index >= count( $tables ) ) {
				break;
			}

			$table = $tables[ $table_index ];
			$slug  = Sanitizer::table_slug( $table );

			if ( 0 === $row_offset ) {
				$schema_handle = fopen( $tmp_dir . 'db/schema/' . $slug . '.schema.sql', 'w' );
				$exporter->export_create_statement( $table, $schema_handle );
				fclose( $schema_handle );
			}

			// The primary key of the last row exported: the next chunk starts
			// after it (see DatabaseExporter::export_data_chunk()).
			$cursor      = 0 === $row_offset || ! isset( $payload['row_cursor'] ) || ! is_array( $payload['row_cursor'] ) ? null : $payload['row_cursor'];
			$data_handle = fopen( $tmp_dir . 'db/data/' . $slug . '.data.sql', 0 === $row_offset ? 'w' : 'a' );
			$written     = $exporter->export_data_chunk( $table, $row_offset, $data_handle, $cursor );
			$skipped     = ( 0 === $row_offset ? 0 : (int) ( $payload['row_skipped'] ?? 0 ) ) + $exporter->skipped();
			fclose( $data_handle );

			if ( $written < DatabaseExporter::rows_per_chunk() ) {
				$payload['db_manifest'][] = array(
					'source_table' => $table,
					'slug'         => $slug,
					'rows'         => $row_offset + $written,
					'skipped'      => $skipped, // Rows read but not in the dump (keys and salts): a restore has that many fewer.
				);
				$payload['table_index']   = $table_index + 1;
				$payload['row_offset']    = 0;
				$payload['row_cursor']    = null;
				$payload['row_skipped']   = 0;
			} else {
				$payload['row_offset']  = $row_offset + $written;
				$payload['row_cursor']  = $cursor;
				$payload['row_skipped'] = $skipped;
			}
		} while ( microtime( true ) < $deadline );

		if ( (int) $payload['table_index'] >= count( $tables ) ) {
			$payload['phase'] = 'archive';
			$progress         = 82;
		} else {
			$base     = $payload['needs_files'] ? 35 : 10;
			$progress = (int) ( $base + ( $payload['table_index'] / max( 1, count( $tables ) ) ) * ( 82 - $base ) );
		}

		$job->set_payload( $payload );
		$job->update_progress( $progress, sprintf( /* translators: %s: database table name */ __( 'Exporting table %s', 'wrensafe' ), $table ) );
	}

	/**
	 * Phase 'archive': set up the resumable archive session (destination,
	 * container backend, cursors). Bounded — no file content is packed here.
	 */
	private function step_archive_begin( BackupJob $job, array $payload ): void {
		( new ArchiveWriter() )->begin( $job, $payload );

		$payload['phase'] = ! empty( $payload['needs_db'] ) ? 'archive_db' : 'archive_files';
		$job->set_payload( $payload );
		$job->update_progress( 84, __( 'Building archive…', 'wrensafe' ) );
	}

	/**
	 * Phase 'archive_db': pack database SQL files in time-budgeted batches.
	 */
	private function step_archive_db( BackupJob $job, array $payload ): void {
		$done = ( new ArchiveWriter() )->add_database_batch( $job, $payload, self::request_deadline() );

		if ( $done ) {
			$payload['phase'] = ! empty( $payload['needs_files'] ) ? 'archive_files' : 'archive_meta';
		}

		$job->set_payload( $payload );
		$job->update_progress(
			$done ? 86 : 85,
			sprintf(
				/* translators: 1: tables packed, 2: total tables */
				__( 'Building archive (database %1$d / %2$d)…', 'wrensafe' ),
				(int) $payload['aw_db_index'],
				count( $payload['aw_db_manifest'] )
			)
		);
	}

	/**
	 * Phase 'archive_files': pack content files in time/byte-budgeted batches,
	 * resuming from the persisted files.jsonl byte offset each request.
	 */
	private function step_archive_files( BackupJob $job, array $payload ): void {
		$done = ( new ArchiveWriter() )->add_files_batch( $job, $payload, self::request_deadline() );

		if ( $done ) {
			$payload['phase'] = 'archive_meta';
		}

		$total    = max( 1, (int) ( $payload['file_count'] ?? 1 ) );
		$added    = (int) $payload['aw_files_added'];
		$progress = 86 + (int) ( min( 1, $added / $total ) * 5 ); // 86 → 91.

		$job->set_payload( $payload );
		$job->update_progress(
			$done ? 91 : min( 91, $progress ),
			sprintf(
				/* translators: 1: files packed, 2: total files */
				__( 'Building archive (%1$d / %2$d files)…', 'wrensafe' ),
				$added,
				$total
			)
		);
	}

	/**
	 * Phase 'archive_meta': write the archive's JSON metadata entries and
	 * verify the file landed on disk.
	 */
	private function step_archive_meta( BackupJob $job, array $payload ): void {
		( new ArchiveWriter() )->finish( $job, $payload );

		unset( $payload['ck_state'] );

		if ( ! empty( $payload['encrypt'] ) ) {
			// Encrypt first, then checksum the encrypted file — the encrypted
			// file is the final artifact, so hashing the plaintext would be a
			// wasted pass over the whole archive.
			$payload['phase']     = 'encrypt';
			$payload['enc_state'] = array();
			$job->set_payload( $payload );
			$job->update_progress( 92, __( 'Encrypting backup…', 'wrensafe' ) );
			return;
		}

		$payload['phase'] = 'checksum';

		$job->set_payload( $payload );
		$job->update_progress( 93, __( 'Calculating checksum…', 'wrensafe' ) );

		Logger::info( 'backup_checksum_started: hashing final archive (' . basename( (string) $payload['aw_dest'] ) . ').', array(), $job->id() );
	}

	/**
	 * Phase 'checksum': stream-hash the final archive in time-budgeted chunks,
	 * keeping the progress between requests so a multi-GB archive never needs
	 * one long request (the exact spot live jobs died at 90%), on any PHP.
	 */
	private function step_checksum( BackupJob $job, array $payload ): void {
		$result = $this->checksum_chunk( $job, $payload );

		if ( null === $result ) {
			// Not finished yet — cursor persisted, next request continues.
			$job->set_payload( $payload );
			$job->update_progress( 94, __( 'Calculating checksum…', 'wrensafe' ) );
			return;
		}

		$payload['final_checksum'] = $result;
		$payload['phase']          = 'record';

		$job->set_payload( $payload );
		$job->update_progress( 96, __( 'Saving backup record…', 'wrensafe' ) );

		Logger::info( 'backup_checksum_completed: archive hashed (chunked streaming).', array(), $job->id() );
	}

	/**
	 * Hash the next part of the final archive. Returns the finished checksum,
	 * or null when the deadline hit first (progress kept in the payload for
	 * the next request). See ArchiveChecksum: the classic whole-file SHA-256
	 * whenever this PHP allows it within bounded requests, otherwise (a large
	 * archive on PHP 7.4/8.0) the sliced checksum. Never one unbounded request.
	 */
	private function checksum_chunk( BackupJob $job, array &$payload ): ?string {
		$path  = (string) $payload['aw_dest'];
		$state = is_array( $payload['ck_state'] ?? null ) ? $payload['ck_state'] : array();

		clearstatcache( true, $path );

		if ( ! file_exists( $path ) || ! is_readable( $path ) ) {
			throw new \RuntimeException( esc_html__( 'The backup archive disappeared before its checksum could be calculated.', 'wrensafe' ) );
		}

		// A job started by an earlier version kept its progress in a file.
		$old_state = $this->tmp_dir_for_job( $job->id() ) . 'hash.state';

		if ( file_exists( $old_state ) ) {
			wp_delete_file( $old_state );
		}

		$digest = ArchiveChecksum::step( $path, '', $state, self::request_deadline() );

		if ( null === $digest ) {
			$payload['ck_state'] = $state;
			return null;
		}

		unset( $payload['ck_state'], $payload['ck_offset'] );

		if ( '' === $digest ) {
			throw new \RuntimeException( esc_html__( 'The backup checksum could not be calculated.', 'wrensafe' ) );
		}

		if ( SliceHash::is_sliced( $digest ) ) {
			Logger::info( 'backup_checksum_sliced: the archive was too large to hash in one request on PHP ' . PHP_VERSION . ', so its checksum was recorded in the sliced format (' . SliceHash::FORMAT . ').', array(), $job->id() );
		}

		return $digest;
	}

	/**
	 * Phase 'encrypt': encrypt the finished archive in time-budgeted steps
	 * (a 2-3 GB archive can't be encrypted inside one 30-second request).
	 * The password arrives with every request and is never stored.
	 */
	private function step_encrypt( BackupJob $job, array $payload, string $encryption_password ): void {
		$archive = (string) $payload['aw_dest'];
		$tmp     = $archive . '.encrypting.tmp';

		if ( '' === $encryption_password ) {
			$this->discard_unrecorded_archive( $archive, $tmp, $job );
			$job->mark_failed( __( 'Encryption is on for this backup, but its password didn’t reach this step (the page that started it may have been closed or reloaded). Start the backup again.', 'wrensafe' ) );
			return;
		}

		$state = is_array( $payload['enc_state'] ?? null ) ? $payload['enc_state'] : array();

		try {
			$done = ( new BackupEncryption() )->encrypt_step( $archive, $tmp, $encryption_password, $state, self::request_deadline() );
		} catch ( \Throwable $e ) {
			$this->discard_unrecorded_archive( $archive, $tmp, $job );
			$job->mark_failed( Errors::text( $e ) );
			return;
		}

		if ( ! $done ) {
			$payload['enc_state'] = $state;
			$job->set_payload( $payload );

			$size = file_exists( $archive ) ? max( 1, (int) filesize( $archive ) ) : 1;
			$job->update_progress(
				92,
				sprintf(
					/* translators: %d: percent of the archive encrypted */
					__( 'Encrypting backup… %d%%', 'wrensafe' ),
					min( 99, (int) ( (int) $state['in'] * 100 / $size ) )
				)
			);
			return;
		}

		if ( ! FileSystem::move( $tmp, $archive ) ) {
			$this->discard_unrecorded_archive( $archive, $tmp, $job );
			$job->mark_failed( __( 'Backup encryption failed: the encrypted file could not be moved into place.', 'wrensafe' ) );
			return;
		}

		unset( $payload['enc_state'] );
		$payload['encrypted'] = true;
		$payload['phase']     = 'checksum';
		unset( $payload['ck_state'] );

		$job->set_payload( $payload );
		$job->update_progress( 93, __( 'Calculating checksum…', 'wrensafe' ) );

		Logger::info( 'backup_encrypted: archive encrypted (AES-256).', array(), $job->id() );
	}

	/**
	 * Encryption was requested but can't be completed: remove the plaintext
	 * archive (no backup record exists yet) — the user asked for this data
	 * never to be stored unencrypted.
	 */
	private function discard_unrecorded_archive( string $archive, string $tmp, BackupJob $job ): void {
		foreach ( array( $archive, $tmp ) as $path ) {
			if ( '' !== $path && file_exists( $path ) ) {
				wp_delete_file( $path );
			}
		}

		FileSystem::delete_directory( $this->tmp_dir_for_job( $job->id() ) );
		Logger::failed( 'backup_encryption_failed: The backup couldn’t be encrypted, so the unencrypted archive was deleted.', array(), $job->id() );
	}

	/**
	 * Phase 'record': insert the completed backup record (checksum of the
	 * final — possibly encrypted — file already computed), clean up, and
	 * complete or hand off to the cloud upload.
	 */
	private function step_record( BackupJob $job, array $payload ): void {
		$backup_id = ( new ArchiveWriter() )->create_record( $job, $payload, (string) $payload['final_checksum'] );

		FileSystem::delete_directory( $this->tmp_dir_for_job( $job->id() ) );

		if ( ! empty( $payload['encrypted'] ) ) {
			BackupsRepository::update( $backup_id, array( 'is_encrypted' => 1 ) );
		}

		$payload['backup_id'] = $backup_id;

		// Optional check of the finished archive (Settings → Backup). Rollback
		// points, made in the middle of a restore, are checked by the restore.
		if ( Settings::get( 'verify_after_backup', false ) && 0 !== strpos( (string) ( $payload['note'] ?? '' ), 'Automatic rollback point' ) ) {
			$verify                   = \WPBP\Backup\VerifyManager::start( $backup_id );
			$payload['verify_job_id'] = (string) $verify['job_id'];
			$payload['phase']         = 'verify_backup';
			$job->set_payload( $payload );
			$job->update_progress( 97, __( 'Checking the backup…', 'wrensafe' ) );
			return;
		}

		$this->after_checks( $job, $payload );
	}

	/**
	 * Phase 'verify_backup': run the same integrity check as Verify in the
	 * Backup Browser. A backup that fails it is not kept as good: the job
	 * fails (and the failure email is sent), and it isn't copied off-site.
	 */
	private function step_verify_backup( BackupJob $job, array $payload ): void {
		$state = \WPBP\Backup\VerifyManager::step( (string) ( $payload['verify_job_id'] ?? '' ) );

		if ( null === $state ) {
			Logger::warning( 'backup_verify_skipped: the check of ' . BackupsRepository::describe( (int) $payload['backup_id'], false ) . ' couldn’t continue; run Verify in the Backup Browser.', array(), $job->id() );
			$this->after_checks( $job, $payload );
			return;
		}

		if ( ! in_array( $state['status'], array( 'completed', 'failed' ), true ) ) {
			$job->update_progress( 97, __( 'Checking the backup…', 'wrensafe' ) );
			return;
		}

		if ( 'failed' === ( $state['result'] ?? '' ) ) {
			/* translators: %s: what the check found */
			$job->mark_failed( sprintf( __( 'The backup was made, but it failed its check: make it again. What the check found: %s', 'wrensafe' ), (string) ( $state['message'] ?? '' ) ) );
			return;
		}

		$payload['verified'] = (string) ( $state['result'] ?? 'passed' );

		// Encrypted, checked without its password: nothing is wrong, and the check logs it once, as information. The
		// result keeps "warning" (its contents weren't read).
		if ( 'warning' === $payload['verified'] && ! \WPBP\Backup\VerifyManager::only_encrypted( $state ) ) {
			Logger::warning( 'backup_verified_with_warnings: ' . BackupsRepository::describe( (int) $payload['backup_id'], false ) . ' was checked after it was made, with warnings: ' . implode( ' ', (array) ( $state['warnings'] ?? array() ) ), array(), $job->id() );
		} elseif ( 'warning' !== $payload['verified'] ) {
			Logger::info( 'backup_verified: ' . BackupsRepository::describe( (int) $payload['backup_id'], false ) . ' passed its check after it was made.', array(), $job->id() );
		}
		$this->after_checks( $job, $payload );
	}

	/**
	 * After the archive is recorded (and checked): copy it off-site when
	 * Remote storage asks for it, then finish.
	 */
	private function after_checks( BackupJob $job, array $payload ): void {
		if ( RemoteStorage::wants( $payload ) ) {
			$payload['phase']        = 'remote_copy';
			$payload['remote_state'] = array();
			$job->set_payload( $payload );
			/* translators: %s: storage name, e.g. FTP / FTPS */
			$job->update_progress( 98, sprintf( __( 'Copying the backup to %s…', 'wrensafe' ), RemoteStorage::types()[ RemoteStorage::get()['type'] ] ?? '' ) );
			return;
		}

		$this->finish( $job, $payload );
	}

	/**
	 * Phase 'remote_copy': upload the backup to the remote storage in
	 * bounded steps. A failed copy is reported, but the backup itself is
	 * complete and stays on this server.
	 */
	private function step_remote_copy( BackupJob $job, array $payload ): void {
		$backup = BackupsRepository::find( (int) $payload['backup_id'] );
		$state  = (array) ( $payload['remote_state'] ?? array() );
		$label  = RemoteStorage::types()[ RemoteStorage::get()['type'] ] ?? '';

		if ( null === $backup ) {
			$this->finish( $job, $payload );
			return;
		}

		try {
			$done = RemoteStorage::copy_step( $state, (string) $backup['file_path'], (string) $backup['file_name'], self::remote_deadline() );
		} catch ( \Throwable $e ) {
			RemoteStorage::abort( array() !== $state ? $state : array( 'name' => (string) $backup['file_name'] ) );
			RemoteStorage::record( (int) $backup['id'], false, RemoteStorage::error_text( $e ) );
			$payload['remote_copy'] = 'failed';
			$this->finish( $job, $payload );
			return;
		}

		$payload['remote_state'] = $state;

		if ( ! $done ) {
			$job->set_payload( $payload );
			$percent = ! empty( $state['size'] ) ? (int) floor( 100 * (int) $state['offset'] / (int) $state['size'] ) : 0;
			/* translators: 1: storage name, 2: percentage */
			$job->update_progress( 98 + (int) floor( $percent / 100 ), sprintf( __( 'Copying the backup to %1$s (%2$d%%)…', 'wrensafe' ), $label, $percent ) );
			return;
		}

		RemoteStorage::record( (int) $backup['id'], true );
		$payload['remote_copy'] = 'completed';
		$this->finish( $job, $payload );
	}

	/** Time for one remote-copy request, inside PHP's own limit. */
	private static function remote_deadline(): float {
		$max = (int) ini_get( 'max_execution_time' );

		return microtime( true ) + ( ( $max > 0 && $max < 30 ) ? max( 4, $max - 10 ) : 15 );
	}

	/**
	 * Complete the job, or hand the backup to an add-on's cloud destination
	 * first (phase 'upload_cloud').
	 */
	private function finish( BackupJob $job, array $payload ): void {
		$destination = $payload['destination'] ?? 'local';

		if ( 'local' === $destination || ! is_numeric( $destination ) ) {
			$result = array(
				'backup_id'   => (int) $payload['backup_id'],
				'backup_type' => $payload['backup_type'] ?? 'full',
			);

			foreach ( array( 'verified', 'remote_copy' ) as $key ) {
				if ( isset( $payload[ $key ] ) ) {
					$result[ $key ] = $payload[ $key ];
				}
			}

			$result = array_merge( $result, self::unreadable_result( $payload ) );

			$job->set_payload( $payload );
			$job->mark_completed( $result );
			Logger::success( 'backup_completed: ' . self::log_type( (string) ( $payload['backup_type'] ?? 'full' ) ) . ' backup made: ' . BackupsRepository::describe( (int) $payload['backup_id'] ) . '.', array(), $job->id() );
			return;
		}

		$payload['phase'] = 'upload_cloud';
		$job->set_payload( $payload );
		$job->update_progress( 98, __( 'Uploading to cloud storage…', 'wrensafe' ) );
	}

	/**
	 * Phase 'upload_cloud': hand the finished backup to a remote destination
	 * registered by an add-on. The free plugin has no
	 * remote destinations, so without a handler the backup simply completes
	 * locally.
	 */
	private function step_upload_cloud( BackupJob $job, array $payload ): void {
		$backup = BackupsRepository::find( (int) $payload['backup_id'] );

		if ( null === $backup ) {
			$job->mark_failed( __( 'Backup record not found for upload.', 'wrensafe' ) );
			return;
		}

		/**
		 * Upload a finished backup to a remote destination.
		 *
		 * A large upload can continue over several backup steps, so every
		 * request stays short: return done => false with the upload's state
		 * (and optionally percent and message for the progress), and the
		 * filter runs again on the next step with that state.
		 *
		 * @since 1.2.1 The $state parameter, and done/state/percent/message in the result.
		 *
		 * @param array|null $result      null when no handler took it, else array{success:bool,message?:string,done?:bool,state?:array,percent?:int}.
		 * @param array      $backup      Backup record.
		 * @param string     $destination Destination id chosen for the job.
		 * @param BackupJob  $job
		 * @param array      $state       What the previous step returned as state ([] on the first step).
		 */
		$result = apply_filters( 'wpbp_backup_remote_upload', null, $backup, (string) $payload['destination'], $job, (array) ( $payload['upload_state'] ?? array() ) );

		if ( is_array( $result ) && ! empty( $result['success'] ) && array_key_exists( 'done', $result ) && ! $result['done'] ) {
			$payload['upload_state'] = is_array( $result['state'] ?? null ) ? $result['state'] : array();
			$job->set_payload( $payload );
			$percent = max( 0, min( 100, (int) ( $result['percent'] ?? 0 ) ) );
			$job->update_progress( 98 + (int) floor( $percent / 100 ), is_string( $result['message'] ?? null ) && '' !== $result['message'] ? $result['message'] : __( 'Uploading to cloud storage…', 'wrensafe' ) );
			return;
		}

		$status = null === $result ? null : ( empty( $result['success'] ) ? 'failed' : 'completed' );

		if ( 'failed' === $status ) {
			Logger::error( 'Remote upload failed for ' . $backup['file_name'] . ': ' . ( $result['message'] ?? '' ), array(), $job->id() );
		} elseif ( 'completed' === $status ) {
			BackupsRepository::update( (int) $backup['id'], array( 'destination' => 'cloud:' . $payload['destination'] ) );
			Logger::info( 'Backup job #' . $job->id() . ' uploaded to remote storage.', array(), $job->id() );
		}

		$completed = array(
			'backup_id'   => $payload['backup_id'],
			'backup_type' => $payload['backup_type'] ?? 'full',
		);

		if ( null !== $status ) {
			$completed['cloud_upload'] = $status;
		}

		$job->mark_completed( array_merge( $completed, self::unreadable_result( $payload ) ) );
	}

	/**
	 * For the finished job's result: how many files the server didn't let this site read (left out of the
	 * backup) and the first three, so the screen that made the backup can say so (since 1.3.2). Empty when none.
	 *
	 * @return array<string,mixed>
	 */
	private static function unreadable_result( array $payload ): array {
		$count = (int) ( $payload['unreadable_files'] ?? 0 );

		if ( $count <= 0 ) {
			return array();
		}

		return array(
			'unreadable_files' => $count,
			'unreadable_names' => array_values( array_slice( array_map( 'strval', (array) ( $payload['unreadable_names'] ?? array() ) ), 0, 3 ) ),
		);
	}

	/** A backup step (its phase) as Activity Logs says it: "while exporting the database". */
	public static function log_step( string $phase ): string {
		$words = array(
			'init'          => 'getting ready',
			'scan_files'    => 'scanning files',
			'export_db'     => 'exporting the database',
			'archive'       => 'building the archive',
			'archive_db'    => 'building the archive',
			'archive_files' => 'building the archive',
			'archive_meta'  => 'building the archive',
			'encrypt'       => 'encrypting',
			'checksum'      => 'calculating the checksum',
			'record'        => 'saving the backup record',
			'verify_backup' => 'checking the backup',
			'remote_copy'   => 'copying it off-site',
			'upload_cloud'  => 'copying it off-site',
		);

		return $words[ $phase ] ?? $phase;
	}

	/** A backup type as Activity Logs names it (written in English, like every log line). */
	public static function log_type( string $type ): string {
		$names = array(
			'full'     => 'Full website',
			'database' => 'Database',
			'files'    => 'Files',
			'uploads'  => 'Media',
			'media'    => 'Media',
			'themes'   => 'Themes',
			'plugins'  => 'Plugins',
		);

		return $names[ $type ] ?? ucfirst( $type );
	}
}

// phpcs:enable WordPress.WP.AlternativeFunctions
