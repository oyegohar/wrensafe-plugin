<?php
/**
 * Shared state-machine behaviour for BackupJob, RestoreJob and the other jobs,
 * including the lock that lets one step of a job run at a time.
 *
 * @package WPBP\Core
 */

namespace WPBP\Core;

use WPBP\Core\Database\JobsRepository;
use WPBP\Utils\FileSystem;

defined( 'ABSPATH' ) || exit;

abstract class AbstractJob {

	const STATUS_PENDING   = 'pending';
	const STATUS_RUNNING   = 'running';
	const STATUS_PAUSED    = 'paused';
	const STATUS_COMPLETED = 'completed';
	const STATUS_FAILED    = 'failed';
	const STATUS_CANCELLED = 'cancelled';

	/** Lock files of jobs that never finished are removed after this long. */
	private const STALE_LOCK_AGE = 7 * DAY_IN_SECONDS;

	private array $row;

	/** @var resource|null The step lock this request holds (see lock_step()). */
	private $step_lock = null;

	/** Where the held step lock's file is (the storage folder can change during a restore). */
	private string $step_lock_path = '';

	/** Whether the last lock_step() found another request running this job's step. */
	private bool $busy = false;

	private function __construct( array $row ) {
		$this->row = $row;
	}

	/**
	 * The job_type value stored in wp_wpbp_jobs for this job class.
	 */
	abstract protected static function job_type(): string;

	public static function create( array $payload = array() ): self {
		// Where this job's step lock lives for its whole life (see lock_step()), fixed before a restore can swap settings.
		$payload['step_lock_dir'] = $payload['step_lock_dir'] ?? FileSystem::storage_dir() . 'tmp/';

		$id  = JobsRepository::create( static::job_type(), $payload );
		$row = JobsRepository::find( $id );

		return new static( $row );
	}

	public static function get( int $id ): ?self {
		$row = JobsRepository::find( $id );

		if ( null === $row || static::job_type() !== $row['job_type'] ) {
			return null;
		}

		return new static( $row );
	}

	private function refresh(): void {
		$row = JobsRepository::find( $this->id() );

		if ( null !== $row ) {
			$this->row = $row;
		}
	}

	public function id(): int {
		return (int) $this->row['id'];
	}

	public function status(): string {
		return (string) $this->row['status'];
	}

	public function progress(): int {
		return (int) $this->row['progress'];
	}

	public function current_step(): string {
		return (string) $this->row['current_step'];
	}

	public function payload(): array {
		$decoded = json_decode( (string) $this->row['payload'], true );

		return is_array( $decoded ) ? $decoded : array();
	}

	/**
	 * Replace the job's stored payload, e.g. to persist state-machine cursors.
	 */
	public function set_payload( array $payload ): void {
		JobsRepository::update( $this->id(), array( 'payload' => wp_json_encode( $payload ) ) );
		$this->refresh();
	}

	public function result(): array {
		$decoded = json_decode( (string) ( $this->row['result'] ?? '' ), true );

		return is_array( $decoded ) ? $decoded : array();
	}

	public function error_message(): string {
		return (string) ( $this->row['error_message'] ?? '' );
	}

	public function mark_running(): void {
		JobsRepository::update(
			$this->id(),
			array(
				'status'     => self::STATUS_RUNNING,
				'started_at' => current_time( 'mysql' ),
			)
		);
		$this->refresh();
	}

	public function update_progress( int $percent, string $step = '' ): void {
		$data = array( 'progress' => max( 0, min( 100, $percent ) ) );

		if ( '' !== $step ) {
			$data['current_step'] = $step;
		}

		JobsRepository::update( $this->id(), $data );
		$this->refresh();
	}

	/** Job type: 'backup', 'restore', … */
	public function type(): string {
		return static::job_type();
	}

	/** Seconds since the job last changed (updated_at, site time as JobsRepository writes it). */
	public function seconds_idle(): int {
		$updated = (string) ( $this->row['updated_at'] ?? '' );

		if ( '' === $updated ) {
			return 0;
		}

		// In UTC: site time jumps an hour twice a year.
		$utc = strtotime( get_gmt_from_date( $updated ) . ' UTC' );

		return false === $utc ? 0 : max( 0, time() - $utc );
	}

	/** When the job last changed (site time, as JobsRepository writes it). */
	public function updated_at(): string {
		return (string) ( $this->row['updated_at'] ?? '' );
	}

	/** Completed, failed or cancelled: no step runs any more. */
	public function is_finished(): bool {
		return in_array( $this->status(), array( self::STATUS_COMPLETED, self::STATUS_FAILED, self::STATUS_CANCELLED ), true );
	}

	/**
	 * One step of a job runs at a time. When a proxy gives up on a slow step (a 504 after
	 * 60–100 s) the step is still running on the server, and the browser sends it again; a
	 * second WP-Cron run or a second tab can do the same. That request waits up to $wait
	 * seconds for the running step, then returns false ("busy") instead of running the same
	 * step beside it, which could write the same rows or files twice. flock() is released by
	 * PHP when the request ends, even if it dies. Where no lock can be taken (the folder isn't
	 * writable, a file system without locks), the step runs as it always did.
	 * The lock file stays in the folder recorded when the job was made: a restore swaps in the
	 * backup's settings (and with them, possibly another backup folder) for a moment before
	 * it puts this site's back. Once the lock is held the job is read again: the step before
	 * may just have saved it. Taking the lock never writes to the job.
	 */
	public function lock_step( int $wait = 2 ): bool {
		$this->busy = false;

		// Not on Windows (Laragon, XAMPP: mostly local, without a proxy in front): steps run as they always did there,
		// so nothing can wait on a lock that behaves differently on Windows.
		if ( null !== $this->step_lock || '\\' === DIRECTORY_SEPARATOR ) {
			return true;
		}

		// The folder recorded when the job was made; the storage folder's tmp/ for a job made before 1.3.1, or when
		// that folder has gone (the backup folder was moved in Settings).
		$dir = (string) ( $this->payload()['step_lock_dir'] ?? '' );

		if ( '' === $dir || ! is_dir( $dir ) ) {
			$dir = FileSystem::storage_dir() . 'tmp/';

			if ( ! is_dir( $dir ) && ! FileSystem::ensure_protected_directory( $dir ) ) {
				return true;
			}
		}

		$path     = $dir . 'step-' . static::job_type() . '-' . $this->id() . '.lock';
		$until    = microtime( true ) + max( 0, $wait );
		$replaced = 0;

		do {
			$handle = @fopen( $path, 'c' ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged, WordPress.WP.AlternativeFunctions.file_system_operations_fopen -- an empty lock file in protected storage; false is handled.

			if ( false === $handle ) {
				return true;
			}

			$would_block = 0;

			if ( flock( $handle, LOCK_EX | LOCK_NB, $would_block ) ) {
				// The file can have been removed (a finished job's clean-up) and made again between opening and
				// locking it: then this lock guards nothing, so lock the new file. Never a reason to stop a step:
				// after three tries it runs as before.
				if ( $replaced < 3 && self::replaced( $handle, $path ) ) {
					flock( $handle, LOCK_UN );
					fclose( $handle ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fclose
					++$replaced;
					$until = max( $until, microtime( true ) + 0.5 ); // Try the new file at once, whatever $wait is.
					continue;
				}

				$this->step_lock      = $handle;
				$this->step_lock_path = $path;
				$this->refresh();

				return true;
			}

			fclose( $handle ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fclose

			// "Would block" is the lock being held. Without it (PHP on Windows may not say so), a lock taken on a
			// new file tells whether this file system has locks at all: if not, run as before.
			if ( ! $would_block && ! self::locks_work( $dir ) ) {
				return true;
			}

			usleep( 250000 );
		} while ( microtime( true ) < $until );

		$this->busy = true;

		return false;
	}

	/**
	 * Whether the locked file is no longer the one at $path (removed, or removed and made again). Only where the
	 * file system gives inode numbers.
	 *
	 * @param resource $handle
	 */
	private static function replaced( $handle, string $path ): bool {
		clearstatcache( true, $path );

		if ( ! file_exists( $path ) ) {
			return true;
		}

		$held = fstat( $handle );
		$now  = stat( $path );

		if ( false === $held || false === $now || empty( $held['ino'] ) || empty( $now['ino'] ) ) {
			return false;
		}

		return $held['ino'] !== $now['ino'] || $held['dev'] !== $now['dev'];
	}

	/** Whether files in $dir can be locked (checked once per request, on a new file). */
	public static function locks_work( string $dir ): bool {
		static $works = array();

		if ( ! isset( $works[ $dir ] ) ) {
			$probe  = $dir . 'step-probe-' . wp_generate_password( 12, false ) . '.lock';
			$handle = @fopen( $probe, 'c' ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged, WordPress.WP.AlternativeFunctions.file_system_operations_fopen -- an empty probe file in protected storage; false is handled.

			$works[ $dir ] = false !== $handle && flock( $handle, LOCK_EX | LOCK_NB );

			if ( false !== $handle ) {
				fclose( $handle ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fclose
				wp_delete_file( $probe );
			}
		}

		return $works[ $dir ];
	}

	/** Releases the step lock; a finished job's lock file is removed (and any left by jobs that never finished). */
	public function unlock_step(): void {
		if ( null === $this->step_lock ) {
			return;
		}

		$finished = $this->is_finished();

		// A finished job's file goes while it is still locked: a request waiting for it then finds the name gone
		// (lock_step() notices the file was removed) instead of sharing a lock on a removed file.
		if ( $finished ) {
			wp_delete_file( $this->step_lock_path );
		}

		flock( $this->step_lock, LOCK_UN );
		fclose( $this->step_lock ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fclose
		$this->step_lock = null;

		if ( ! $finished ) {
			return;
		}

		$left = glob( dirname( $this->step_lock_path ) . '/step-*.lock' );

		foreach ( is_array( $left ) ? $left : array() as $old ) {
			if ( is_file( $old ) && filemtime( $old ) < time() - self::STALE_LOCK_AGE ) {
				self::remove_unused_lock( $old );
			}
		}
	}

	/**
	 * Removes a lock file left by a job that never finished, only while nothing holds it: a step still running keeps
	 * its file, and a paused job simply gets a new one at its next step (lock_step() notices a file made again).
	 */
	private static function remove_unused_lock( string $file ): void {
		$handle = @fopen( $file, 'c' ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged, WordPress.WP.AlternativeFunctions.file_system_operations_fopen -- an empty lock file in protected storage; false is handled.

		if ( false === $handle ) {
			return;
		}

		if ( flock( $handle, LOCK_EX | LOCK_NB ) ) {
			wp_delete_file( $file ); // While locked: see unlock_step().
			flock( $handle, LOCK_UN );
			fclose( $handle ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fclose

			return;
		}

		fclose( $handle ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fclose
	}

	/** Whether the last lock_step() found this job's step already running in another request. */
	public function was_busy(): bool {
		return $this->busy;
	}

	/**
	 * Fires wpbp_job_finished once, when a job first reaches a final status.
	 */
	private function announce_finished( string $previous_status ): void {
		if ( $previous_status === $this->status() ) {
			return;
		}

		/**
		 * Fires when a backup, restore or other job completes or fails —
		 * from the admin, from a schedule (cron) or from an add-on.
		 *
		 * @param AbstractJob $job
		 * @param string      $status 'completed' or 'failed'.
		 */
		do_action( 'wpbp_job_finished', $this, $this->status() );
	}

	public function mark_completed( array $result = array() ): void {
		$previous = $this->status();

		JobsRepository::update(
			$this->id(),
			array(
				'status'       => self::STATUS_COMPLETED,
				'progress'     => 100,
				'result'       => wp_json_encode( $result ),
				'completed_at' => current_time( 'mysql' ),
			)
		);
		$this->refresh();
		$this->announce_finished( $previous );
	}

	public function mark_failed( string $message ): void {
		$previous = $this->status();

		JobsRepository::update(
			$this->id(),
			array(
				'status'        => self::STATUS_FAILED,
				'error_message' => $message,
				'completed_at'  => current_time( 'mysql' ),
			)
		);
		$this->refresh();
		$this->announce_finished( $previous );
	}

	public function cancel(): void {
		JobsRepository::update(
			$this->id(),
			array(
				'status'       => self::STATUS_CANCELLED,
				'completed_at' => current_time( 'mysql' ),
			)
		);
		$this->refresh();
	}

	public function pause(): void {
		JobsRepository::update( $this->id(), array( 'status' => self::STATUS_PAUSED ) );
		$this->refresh();
	}

	public function resume(): void {
		JobsRepository::update( $this->id(), array( 'status' => self::STATUS_RUNNING ) );
		$this->refresh();
	}

	public function to_array(): array {
		$data = array(
			'id'            => $this->id(),
			'status'        => $this->status(),
			'progress'      => $this->progress(),
			'current_step'  => $this->current_step(),
			'error_message' => $this->error_message(),
			'result'        => $this->result(),
		);

		// The step was still running in another request; this one changed nothing.
		if ( $this->busy ) {
			$data['busy'] = true;
		}

		return $data;
	}
}
