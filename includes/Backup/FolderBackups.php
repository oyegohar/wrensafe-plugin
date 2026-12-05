<?php
/**
 * Backup files copied into this site's backups folder by hand (over FTP, with a file manager, or from another
 * site's folder) instead of being made, uploaded or received here. Wrensafe lists the backups it has a record of,
 * so such a file was invisible: now it is found when the Backup Browser or Import / Restore opens, or with "Scan
 * the folder", and one click checks it and adds it to the list, where it is verified and restored like any other.
 *
 * Only Wrensafe's own backups folder is looked at, and only .wbp files in it. A file is not offered while it may
 * still be written: a backup Wrensafe is making, or a file changed in the last minute (a copy still going on).
 * Adding never moves a file out of the folder (a name with spaces or other characters that break links is
 * cleaned up in place).
 *
 * @package WPBP\Backup
 */

namespace WPBP\Backup;

use WPBP\Admin\Icons;
use WPBP\Admin\Kses;
use WPBP\Admin\NewFeatures;
use WPBP\Core\Database\BackupsRepository;
use WPBP\Core\Database\JobsRepository;
use WPBP\Restore\ArchiveReader;
use WPBP\Security\CapabilityManager;
use WPBP\Security\PathValidator;
use WPBP\Utils\FileSystem;
use WPBP\Utils\Logger;
use WPBP\Utils\Paths;

defined( 'ABSPATH' ) || exit;

final class FolderBackups {

	/** A file changed in the last minute may still be being copied: not offered yet. */
	const SETTLE = 60;

	/** At most this many .wbp files are looked at, and this many offered (newest first). */
	const MAX_FILES = 200;
	const MAX_SHOWN = 20;

	/** Backup types a record can have (as a backup received by Direct Migration). */
	const TYPES = array( 'full', 'database', 'files', 'media', 'themes', 'plugins' );

	/**
	 * The .wbp files in the backups folder that aren't in the list, newest first.
	 *
	 * @return array<int,array{id:string,name:string,size:int,modified:int}>
	 */
	public static function find(): array {
		$dir   = FileSystem::backups_dir();
		$names = is_dir( $dir ) ? scandir( $dir ) : false;

		if ( ! is_array( $names ) ) {
			return array();
		}

		$known = array_flip( BackupsRepository::file_names() );
		$busy  = array_flip( self::being_written() );
		$found = array();
		$seen  = 0;

		foreach ( $names as $name ) {
			$name = (string) $name;

			if ( '' === $name || '.' === $name[0] || 1 !== preg_match( '/\.wbp$/i', $name ) || isset( $known[ $name ] ) || isset( $busy[ $name ] ) ) {
				continue;
			}

			if ( ++$seen > self::MAX_FILES ) {
				break;
			}

			$path = $dir . $name;

			if ( is_link( $path ) || ! is_file( $path ) || ! is_readable( $path ) ) {
				continue;
			}

			$size     = (int) filesize( $path );
			$modified = (int) filemtime( $path );

			if ( $size <= 0 || abs( time() - $modified ) < self::SETTLE ) {
				continue;
			}

			$found[] = array(
				'id'       => md5( $name ),
				'name'     => $name,
				'size'     => $size,
				'modified' => $modified,
			);
		}

		usort(
			$found,
			static function ( array $a, array $b ): int {
				return $b['modified'] <=> $a['modified'];
			}
		);

		return array_slice( $found, 0, self::MAX_SHOWN );
	}

	/**
	 * Check one file find() offered (by its id) and add it to the list.
	 *
	 * @return array{ok:bool,message:string,backup_id?:int}
	 */
	public static function add( string $id ): array {
		if ( 1 !== preg_match( '/^[a-f0-9]{32}$/', $id ) || null === self::found( $id ) ) {
			return self::gone();
		}

		// One request at a time for a file (two tabs, a double click): see take().
		$lock  = 'wpbp_folder_add_' . $id;
		$value = self::take( $lock );

		if ( '' === $value ) {
			return array(
				'ok'      => false,
				'message' => __( 'This file is being added already. Wait a moment, then scan the folder again.', 'wrensafe' ),
			);
		}

		try {
			$file = self::found( $id ); // Again, now that this request holds the file: another may have added it.

			return null === $file ? self::gone() : self::check_and_add( $file );
		} finally {
			self::release( $lock, $value );
		}
	}

	// Wrensafe's own short-lived row in the options table, written and read directly so that taking it is one
	// statement (add_option() checks, then inserts: two requests can both "add" it). Every query is prepared.
	// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching

	/**
	 * Takes the lock $name for this request: the value it holds it with, or '' when another request holds it. The row
	 * is made with one INSERT IGNORE; one left by a request that died (after five minutes) is taken over with an
	 * UPDATE that changes it only while it still has the old value, so only one request can take it.
	 */
	private static function take( string $name ): string {
		global $wpdb;

		$value = wp_generate_password( 12, false ) . '|' . ( time() + 300 );

		if ( 1 === (int) $wpdb->query( $wpdb->prepare( 'INSERT IGNORE INTO %i (option_name, option_value, autoload) VALUES (%s, %s, %s)', $wpdb->options, $name, $value, 'no' ) ) ) {
			return $value;
		}

		$held  = (string) $wpdb->get_var( $wpdb->prepare( 'SELECT option_value FROM %i WHERE option_name = %s', $wpdb->options, $name ) );
		$until = (int) ( explode( '|', $held )[1] ?? 0 );

		if ( $until > time() ) {
			return '';
		}

		return 1 === (int) $wpdb->query( $wpdb->prepare( 'UPDATE %i SET option_value = %s WHERE option_name = %s AND option_value = %s', $wpdb->options, $value, $name, $held ) ) ? $value : '';
	}

	/** Gives the lock back, only while this request still holds it. */
	private static function release( string $name, string $value ): void {
		global $wpdb;

		$wpdb->query( $wpdb->prepare( 'DELETE FROM %i WHERE option_name = %s AND option_value = %s', $wpdb->options, $name, $value ) );
	}

	// phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching

	/**
	 * The folder section: a line that says where to copy backups, with Scan the folder, and the files found. For users
	 * who may make backups (adding one makes a record).
	 *
	 * @param string $context 'browser' (Backup Browser) or 'import' (Import / Restore → Local backup).
	 */
	public static function render( string $context ): void {
		if ( ! CapabilityManager::current_user_can( CapabilityManager::CREATE_BACKUPS ) ) {
			return;
		}

		$found = self::find();
		$count = count( $found );
		?>
		<div class="wpbp-folder-backups" data-context="<?php echo esc_attr( 'import' === $context ? 'import' : 'browser' ); ?>">
			<div class="wpbp-folder-scan">
				<span class="wpbp-folder-scan-icon" aria-hidden="true"><?php Icons::render( 'folder', 18 ); ?></span>
				<p class="wpbp-folder-scan-text">
					<span><?php esc_html_e( 'Copied a .wbp backup into the backups folder yourself? Wrensafe looks for it each time this page opens.', 'wrensafe' ); ?></span>
					<code class="wpbp-found-folder"><?php echo esc_html( Paths::display( FileSystem::backups_dir() ) ); ?></code>
				</p>
				<button type="button" class="button wpbp-folder-scan-button" data-busy="<?php esc_attr_e( 'Scanning…', 'wrensafe' ); ?>"><?php Icons::render( 'refresh', 16 ); ?><span class="wpbp-folder-label"><?php esc_html_e( 'Scan the folder', 'wrensafe' ); ?></span></button><?php echo 'browser' === $context ? wp_kses( NewFeatures::badge( 'folder' ), Kses::allowed() ) : ''; ?>
			</div>
			<?php if ( $count > 0 ) : ?>
				<div class="wpbp-found-box wpbp-folder-found">
					<h3>
						<?php
						echo esc_html(
							sprintf(
								/* translators: %s: number of backup files */
								_n( 'Found %s backup file that isn’t in the list', 'Found %s backup files that aren’t in the list', $count, 'wrensafe' ),
								number_format_i18n( $count )
							)
						);
						?>
					</h3>
					<p class="description"><?php esc_html_e( 'Copied into the folder, not made or uploaded here. Add one: Wrensafe checks it first, and the file stays where it is. Only add a file you put there yourself: restoring a backup brings its files, code and users onto this site.', 'wrensafe' ); ?></p>
					<ul class="wpbp-found-list">
						<?php foreach ( $found as $file ) : ?>
							<li class="wpbp-found-item">
								<span class="wpbp-foreign-logo" aria-hidden="true"><?php Icons::render( 'archive', 20 ); ?></span>
								<span class="wpbp-found-text">
									<strong id="<?php echo esc_attr( 'wpbp-found-name-' . $file['id'] ); ?>"><?php echo esc_html( $file['name'] ); ?></strong>
									<span class="wpbp-found-meta">
										<?php
										// In the viewer's time, as the backups listed below it (Time::local_time_markup()).
										echo wp_kses(
											esc_html( size_format( $file['size'] ) ) . ' · ' . sprintf(
												/* translators: %s: date and time the file last changed */
												esc_html__( 'last changed %s', 'wrensafe' ),
												\WPBP\Utils\Time::local_time_markup( wp_date( 'Y-m-d H:i:s', (int) $file['modified'] ) )
											),
											\WPBP\Admin\Kses::allowed()
										);
										?>
									</span>
								</span>
								<button type="button" class="button button-primary wpbp-folder-add" data-file="<?php echo esc_attr( $file['id'] ); ?>" data-busy="<?php esc_attr_e( 'Checking…', 'wrensafe' ); ?>" aria-describedby="<?php echo esc_attr( 'wpbp-found-name-' . $file['id'] ); ?>"><?php esc_html_e( 'Add to backups', 'wrensafe' ); ?></button>
							</li>
						<?php endforeach; ?>
					</ul>
				</div>
			<?php endif; ?>
		</div>
		<?php
	}

	/** render(), as a string (the Scan the folder answer). */
	public static function html( string $context ): string {
		ob_start();
		self::render( $context );

		return (string) ob_get_clean();
	}

	/** The file find() offers with this id, or null (what the browser sends is never a path). */
	private static function found( string $id ): ?array {
		foreach ( self::find() as $file ) {
			if ( $file['id'] === $id ) {
				return $file;
			}
		}

		return null;
	}

	private static function gone(): array {
		return array(
			'ok'      => false,
			'message' => __( 'This file is no longer waiting in the backups folder: it was moved or renamed, it is in the list already, or it is still being written. Scan the folder again.', 'wrensafe' ),
		);
	}

	/**
	 * The names of the archives backups still running are writing (in the backups folder before their record exists).
	 *
	 * @return string[]
	 */
	private static function being_written(): array {
		$names = array();

		foreach ( JobsRepository::list_by_type( 'backup', 50 ) as $job ) {
			if ( ! in_array( (string) ( $job['status'] ?? '' ), array( 'pending', 'running', 'paused' ), true ) ) {
				continue;
			}

			$payload = json_decode( (string) ( $job['payload'] ?? '' ), true );
			$dest    = is_array( $payload ) ? (string) ( $payload['aw_dest'] ?? '' ) : '';

			if ( '' !== $dest ) {
				$names[] = basename( $dest );
			}
		}

		return $names;
	}

	/**
	 * @param array{id:string,name:string,size:int,modified:int} $file
	 * @return array{ok:bool,message:string,backup_id?:int}
	 */
	private static function check_and_add( array $file ): array {
		$dir  = FileSystem::backups_dir();
		$name = $file['name'];
		$path = $dir . $name;

		if ( ! PathValidator::assert_within( $path, $dir ) ) {
			return self::gone();
		}

		$encrypted = ( new BackupEncryption() )->is_encrypted( $path );
		$manifest  = array();
		$metadata  = array();

		// An encrypted backup can't be opened without its password: it is checked when it is restored or verified.
		if ( ! $encrypted ) {
			try {
				$reader = new ArchiveReader( $path );
				$result = $reader->validate();
				$chain  = $result['valid'] ? (array) ( $reader->read_json( 'backup-chain.json' ) ?? array() ) : array();
				$reader->close(); // Windows can't rename a file that is still open.
			} catch ( \Throwable $e ) {
				$result = array(
					'valid'   => false,
					'message' => __( 'It can’t be read as a backup archive.', 'wrensafe' ),
				);
				$chain  = array();
			}

			if ( empty( $result['valid'] ) ) {
				Logger::warning( 'backup_folder_add_failed: ' . $name . ' — ' . (string) ( $result['message'] ?? '' ) );

				return array(
					'ok'      => false,
					'message' => sprintf(
						/* translators: 1: backup file name, 2: why it can't be used */
						__( '%1$s isn’t a usable backup: %2$s If it is still being copied into the folder, wait until the copy has finished, then try again.', 'wrensafe' ),
						$name,
						(string) ( $result['message'] ?? '' )
					),
				);
			}

			// A link of an incremental or differential chain holds only what changed since the backups before it.
			if ( in_array( (string) ( $chain['type'] ?? 'full' ), array( 'incremental', 'differential' ), true ) ) {
				return array(
					'ok'      => false,
					'message' => sprintf(
						/* translators: %s: backup file name */
						__( '%s is an incremental backup: it holds only what changed since the backups before it, so it can’t be added on its own.', 'wrensafe' ),
						$name
					),
				);
			}

			$manifest = (array) ( $result['manifest'] ?? array() );
			$metadata = (array) ( $result['metadata'] ?? array() );
		}

		// Links and downloads need a plain file name: one with spaces or other characters is cleaned up in place.
		$clean = (string) preg_replace( '/\.wbp$/i', '.wbp', sanitize_file_name( $name ) );

		if ( $clean !== $name ) {
			$taken = array_flip( BackupsRepository::file_names() );
			$base  = substr( $clean, 0, -4 );
			$base  = '' === $base ? 'backup' : $base;
			$clean = $base . '.wbp';
			$n     = 1;

			while ( file_exists( $dir . $clean ) || isset( $taken[ $clean ] ) ) {
				$clean = $base . '-' . ( ++$n ) . '.wbp';
			}

			if ( 1 !== preg_match( '/^[A-Za-z0-9][A-Za-z0-9._-]*\.wbp$/', $clean ) || ! FileSystem::move( $path, $dir . $clean ) ) {
				return array(
					'ok'      => false,
					'message' => sprintf(
						/* translators: %s: backup file name */
						__( '%s couldn’t be renamed to a name that works in links. Rename it to letters, numbers and dashes, then scan the folder again.', 'wrensafe' ),
						$name
					),
				);
			}

			Logger::info( 'backup_folder_renamed: ' . $name . ' was renamed to ' . $clean . ' so it works in links and downloads.' );
			$path = $dir . $clean;
		}

		$source = esc_url_raw( (string) ( $metadata['site_url'] ?? '' ) );
		$source = strlen( $source ) <= 255 ? $source : '';
		$type   = (string) ( $manifest['backup_type'] ?? 'full' );
		$made   = strtotime( (string) ( $manifest['created_at'] ?? '' ) );
		$made   = false !== $made && $made > 0 ? min( $made, time() ) : min( $file['modified'], time() );

		if ( $encrypted ) {
			$note = __( 'Added from the backups folder. Encrypted: what it holds shows when you enter its password.', 'wrensafe' );
		} elseif ( '' !== $source ) {
			/* translators: %s: address of the site the backup was made on */
			$note = sprintf( __( 'Added from the backups folder. Made on %s.', 'wrensafe' ), $source );
		} else {
			$note = __( 'Added from the backups folder.', 'wrensafe' );
		}

		$backup_id = BackupsRepository::create(
			array(
				'file_name'    => basename( $path ),
				'file_path'    => $path,
				'backup_type'  => in_array( $type, self::TYPES, true ) ? $type : 'full',
				'size'         => (int) filesize( $path ),
				'status'       => 'completed',
				'source_url'   => $source,
				'wp_version'   => substr( sanitize_text_field( (string) ( $metadata['wp_version'] ?? '' ) ), 0, 20 ),
				'php_version'  => substr( sanitize_text_field( (string) ( $metadata['php_version'] ?? '' ) ), 0, 20 ),
				'note'         => $note,
				'destination'  => 'local',
				'is_encrypted' => $encrypted ? 1 : 0,
				// When the backup was made, not when it was found: the list and the site's backup status show its age.
				'created_at'   => get_date_from_gmt( gmdate( 'Y-m-d H:i:s', $made ) ),
			)
		);

		if ( $backup_id <= 0 ) {
			return array(
				'ok'      => false,
				'message' => __( 'The backup checked out, but its record couldn’t be saved. Try again; if it keeps failing, check the Activity Log.', 'wrensafe' ),
			);
		}

		Logger::success( 'backup_folder_added: ' . basename( $path ) . ' (' . size_format( (int) filesize( $path ) ) . ( $encrypted ? ', encrypted' : '' ) . ( '' !== $source ? ', made on ' . $source : '' ) . ') was found in the backups folder and added.' );

		return array(
			'ok'        => true,
			'backup_id' => $backup_id,
			'message'   => sprintf(
				/* translators: %s: backup file name */
				__( '%s is now in your backups. Verify it, download it or restore it like any other backup.', 'wrensafe' ),
				basename( $path )
			),
		);
	}
}
