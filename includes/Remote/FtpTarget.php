<?php
/**
 * FTP and FTPS (explicit TLS) storage, with PHP's ftp functions.
 *
 * The backup is appended in pieces (8 MB, smaller after a restart) to an
 * unfinished file with a name of its own, "<name>.<random>.part" (FTP APPE),
 * so an upload continues on the next request, then is renamed to its final
 * name. The size there is checked when a request starts and after every
 * piece. After a failed upload or a request that was cut off, nothing is added
 * to that file again: the copy starts again in a new one (see send()). Every
 * unfinished file a copy starts is recorded in the database first, so it is
 * deleted when the copy goes on, fails with an error or is cancelled, even
 * when a request was cut off before its progress was saved. A copy whose job
 * is stopped for not responding (BackupManager::fail_stale_job()) can leave
 * one; no later copy trusts it.
 *
 * @package WPBP\Remote
 */

namespace WPBP\Remote;

use WPBP\Utils\FileSystem;
use WPBP\Utils\Str;

defined( 'ABSPATH' ) || exit;

// Backup archives are read in bounded pieces with native file handles
// (fopen/fread/fwrite): WP_Filesystem has no streaming API. The local paths are
// backups in Wrensafe's storage folder and a temporary piece in its tmp folder.
// phpcs:disable WordPress.WP.AlternativeFunctions

final class FtpTarget implements RemoteTarget {

	private const PIECE = 8388608; // 8 MB.

	/** @var array<string,mixed> */
	private array $config;

	/** @var resource|\FTP\Connection|null */
	private $conn = null;

	/** The folder the account logs in to ('' for the root). */
	private string $home = '';

	/** Uploads that worked on this connection. */
	private int $uploads = 0;

	/**
	 * @param array<string,mixed> $config host, port, username, password, folder, ftps, passive.
	 */
	public function __construct( array $config ) {
		$this->config = $config;
	}

	public function __destruct() {
		if ( $this->conn ) {
			@ftp_close( $this->conn ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- closing a connection the server may already have dropped.
		}
	}

	public static function unavailable_reason(): string {
		return function_exists( 'ftp_connect' ) ? '' : __( 'This server’s PHP has no FTP support (the ftp extension). Ask your host to turn it on, or use S3-compatible storage.', 'wrensafe' );
	}

	/** @return resource|\FTP\Connection */
	private function connection() {
		if ( $this->conn ) {
			return $this->conn;
		}

		$host = (string) ( $this->config['host'] ?? '' );
		$port = (int) ( $this->config['port'] ?? 21 );
		$tls  = ! empty( $this->config['ftps'] );

		if ( $tls && ! function_exists( 'ftp_ssl_connect' ) ) {
			throw new \RuntimeException( esc_html__( 'This server’s PHP can’t make FTPS (TLS) connections. Turn off "Use TLS" or ask your host about OpenSSL support for FTP.', 'wrensafe' ) );
		}

		// phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- a failed connection is reported below.
		$conn = $tls ? @ftp_ssl_connect( $host, $port, 20 ) : @ftp_connect( $host, $port, 20 );

		if ( ! $conn ) {
			/* translators: %s: host and port */
			throw new \RuntimeException( esc_html( sprintf( __( 'Couldn’t connect to %s. Check the host name and port.', 'wrensafe' ), $host . ':' . $port ) ) );
		}

		if ( ! @ftp_login( $conn, (string) ( $this->config['username'] ?? '' ), (string) ( $this->config['password'] ?? '' ) ) ) { // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
			@ftp_close( $conn ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
			throw new \RuntimeException( esc_html__( 'The FTP server didn’t accept the username or password.', 'wrensafe' ) );
		}

		ftp_pasv( $conn, ! array_key_exists( 'passive', $this->config ) || ! empty( $this->config['passive'] ) );
		$this->conn = $conn;
		$this->home = rtrim( (string) @ftp_pwd( $conn ), '/' ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- '' (the root) when the server doesn't say.

		return $conn;
	}

	/**
	 * A new connection for the next upload or list. Some servers (vsftpd by default) only take one that reuses the
	 * connection's TLS session, which PHP 7.4 may manage just once per connection: they refuse the next. The old
	 * connection is dropped without a goodbye: after a refusal its answers are out of step, and waiting for one could
	 * take the whole timeout.
	 */
	private function reconnect(): void {
		$this->conn    = null;
		$this->uploads = 0;
		$this->connection();
	}

	/**
	 * The folder as a full path ('' for the root). A folder without a
	 * leading slash is inside the folder the account logs in to.
	 */
	private function folder(): string {
		$folder = trim( str_replace( '\\', '/', (string) ( $this->config['folder'] ?? '' ) ) );

		if ( '' !== $folder && '/' === $folder[0] ) {
			$folder = trim( $folder, '/' );

			return '' === $folder ? '' : '/' . $folder;
		}

		$this->connection();
		$folder = trim( $folder, '/' );

		return $this->home . ( '' === $folder ? '' : '/' . $folder );
	}

	private function path( string $name ): string {
		return $this->folder() . '/' . $name;
	}

	private function ensure_folder(): void {
		$conn = $this->connection();
		$path = '';

		foreach ( array_filter( explode( '/', $this->folder() ) ) as $part ) {
			$path .= '/' . $part;

			if ( ! @ftp_chdir( $conn, $path ) ) { // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- a missing folder is created next.
				@ftp_mkdir( $conn, $path ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- checked by the upload that follows.
			}
		}

		@ftp_chdir( $conn, '/' ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
	}

	public function test(): array {
		try {
			$this->ensure_folder();
			$name  = '.wrensafe-test-' . wp_generate_password( 8, false ) . '.txt';
			$local = $this->temp_file( 'Wrensafe connection test' );
			$ok    = @ftp_put( $this->connection(), $this->path( $name ), $local, FTP_BINARY ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
			wp_delete_file( $local );

			if ( ! $ok ) {
				return array(
					'ok'      => false,
					/* translators: %s: folder */
					'message' => sprintf( __( 'Connected, but couldn’t write to %s. Check the folder and its permissions.', 'wrensafe' ), $this->folder() ? $this->folder() : '/' ),
				);
			}

			@ftp_delete( $this->connection(), $this->path( $name ) ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged

			return array(
				'ok'      => true,
				'message' => __( 'Connected. A test file was written to the folder and removed.', 'wrensafe' ),
			);
		} catch ( \RuntimeException $e ) {
			return array(
				'ok'      => false,
				'message' => RemoteStorage::error_text( $e ),
			);
		}
	}

	public function begin( string $remote_name, int $size ): array {
		$this->ensure_folder();
		self::sweep_marks(); // Here too: on sites where WP-Cron doesn't run.

		$known = $this->record( $remote_name );
		$state = array(
			'name'      => $remote_name,
			'size'      => $size,
			'offset'    => 0,
			'part'      => '',
			'old_parts' => $known['parts'],
			'restarts'  => $known['restarts'],
		);

		// A copy of this backup was started before and cut off before its progress was saved: that counts as a restart.
		if ( array() !== $known['parts'] ) {
			$this->start_again( $state, __( 'The upload to the FTP server was cut off too many times. Ask your host about its time limits, or use S3-compatible storage.', 'wrensafe' ) );
			return $state;
		}

		$state['part'] = self::part_name( $remote_name );
		$this->remember( $state );

		return $state;
	}

	public function send( string $local_path, array &$state, float $deadline ): bool {
		$size = (int) $state['size'];

		clearstatcache( true, $local_path );

		if ( ! is_file( $local_path ) || (int) filesize( $local_path ) !== $size ) {
			throw new \RuntimeException( esc_html__( 'The backup file changed while it was being copied.', 'wrensafe' ) );
		}

		$stage = self::stage( $state );

		// Everything was sent and checked before a request that was cut off while finishing, maybe after renaming it.
		if ( 'finishing' === $stage ) {
			$there            = $this->remote_size( $this->path( $state['part'] ), $size );
			$state['renamed'] = $there < 0 && $this->remote_size( $this->path( $state['name'] ), $size ) === $size;

			if ( $state['renamed'] || $there === $size ) {
				$state['offset'] = $size;
				return true;
			}
		}

		// Nothing may be added to a file the server can still be writing to: after a failed upload, or when a request
		// was cut off, what was sent can arrive later. Its size can't tell: a piece written twice and another left out
		// add up to the right size. So the copy starts again in a new file, which nothing else knows the name of. The
		// same when the file isn't what was sent and checked, and for a copy started by an older version (no 'part').
		if ( '' !== $stage || empty( $state['part'] ) || ( $state['offset'] > 0 && $this->remote_size( $this->path( $state['part'] ), (int) $state['offset'] ) !== (int) $state['offset'] ) ) {
			$this->start_again( $state, __( 'The upload to the FTP server was cut off too many times. Ask your host about its time limits, or use S3-compatible storage.', 'wrensafe' ) );
		}

		// Before anything is sent, so the next request knows when this one was cut off. Kept after an error too.
		self::mark( $state, 'sending' );

		$in = fopen( $local_path, 'rb' );

		if ( false === $in ) {
			throw new \RuntimeException( esc_html__( 'The backup file couldn’t be read.', 'wrensafe' ) );
		}

		fseek( $in, (int) $state['offset'] );

		while ( $state['offset'] < $size ) {
			// This server refused a second upload on one connection before: each piece gets its own.
			if ( ! empty( $state['reconnect'] ) && $this->uploads > 0 ) {
				$this->reconnect();
			}

			$piece = (string) fread( $in, self::piece_size( $state ) );

			if ( '' === $piece ) {
				fclose( $in );
				throw new \RuntimeException( esc_html__( 'The backup file changed while it was being copied.', 'wrensafe' ) );
			}

			$tmp = $this->temp_file( $piece );
			$ok  = @ftp_append( $this->connection(), $this->path( $state['part'] ), $tmp, FTP_BINARY ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- reported below.
			wp_delete_file( $tmp );

			if ( ! $ok ) {
				// Refused after an upload on this connection worked (see reconnect()): start again, once, with a
				// connection for each piece. Anything else is a real problem.
				if ( 0 === $this->uploads || ! empty( $state['reconnect'] ) ) {
					fclose( $in );
					throw new \RuntimeException( esc_html__( 'The FTP server stopped accepting the upload. Check the free space and the folder’s permissions.', 'wrensafe' ) );
				}

				$this->reconnect();
				$this->new_part( $state );
				self::mark( $state, 'sending' );
				$state['reconnect'] = true;
			} else {
				++$this->uploads;
				$state['offset'] += strlen( $piece );

				$remote = $this->remote_size( $this->path( $state['part'] ), (int) $state['offset'] );

				if ( $remote < 0 ) {
					fclose( $in );
					throw new \RuntimeException( esc_html__( 'The FTP server doesn’t say how large the uploaded file is, so the copy can’t be checked. Ask your host to allow the SIZE command, or use S3-compatible storage.', 'wrensafe' ) );
				}

				if ( $remote !== $state['offset'] ) {
					$this->start_again( $state, __( 'The copy on the FTP server kept getting a different size from what was sent, so it can’t be trusted.', 'wrensafe' ) );
					self::mark( $state, 'sending' );
				}
			}

			fseek( $in, (int) $state['offset'] );

			if ( microtime( true ) >= $deadline ) {
				break;
			}
		}

		fclose( $in );
		self::mark( $state, '' );

		return $state['offset'] >= $size;
	}

	public function finish( array &$state ): void {
		$size  = (int) $state['size'];
		$part  = $this->path( (string) ( $state['part'] ?? '' ) );
		$final = $this->path( $state['name'] );

		if ( ! empty( $state['renamed'] ) ) {
			$this->done( $state );
			return;
		}

		if ( $this->remote_size( $part, $size ) !== $size ) {
			throw new \RuntimeException( esc_html__( 'The copy on the FTP server doesn’t have the same size as the backup.', 'wrensafe' ) );
		}

		// Stays after this: a request can still be cut off before the caller records that the copy is done.
		self::mark( $state, 'finishing' );

		@ftp_delete( $this->connection(), $final ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- usually doesn't exist.

		if ( ! @ftp_rename( $this->connection(), $part, $final ) ) { // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
			throw new \RuntimeException( esc_html__( 'The uploaded copy couldn’t be renamed on the FTP server.', 'wrensafe' ) );
		}

		$this->done( $state );
	}

	/**
	 * The copy is complete under its final name: the files left from earlier tries go, and so does the record. A file
	 * this account may not delete stays on the server, but it is no part of any later copy.
	 *
	 * @param array<string,mixed> $state
	 */
	private function done( array &$state ): void {
		$state['part'] = ''; // It is the final file now.
		$this->delete_old_parts( $state );
		delete_option( $this->record_key( (string) $state['name'] ) );
	}

	public function abort( array $state ): void {
		try {
			$state['old_parts'] = array_merge( (array) ( $state['old_parts'] ?? array() ), $this->record( (string) $state['name'] )['parts'], array( $state['name'] . '.part' ) ); // The last one: from before 1.3.1.

			if ( ! empty( $state['part'] ) ) {
				$state['old_parts'][] = $state['part'];
				$state['part']        = '';
			}

			// This copy is over: a file the server won't let go stays recorded, but no restarts are carried over to a
			// later copy of the same backup (which would then give up at once).
			$state['restarts'] = 0;
			$this->delete_old_parts( $state );
			$this->remember( $state, false );
		} catch ( \RuntimeException $e ) {
			unset( $e ); // Best effort.
		}
	}

	/** Restarts after a cut-off or a wrong size, at most. A server refusing a second upload isn't counted. */
	private const RESTARTS = 5;

	/** An unfinished copy's name. Never used twice, so a late write to an older one can't reach it. */
	private static function part_name( string $name ): string {
		return $name . '.' . strtolower( wp_generate_password( 8, false ) ) . '.part';
	}

	/** Smaller after each restart: where requests are cut off, less is lost, and more of them get to the end. */
	private static function piece_size( array $state ): int {
		return max( 524288, (int) ( self::PIECE / ( 4 ** (int) ( $state['restarts'] ?? 0 ) ) ) );
	}

	/**
	 * The copy from the beginning, in a new file.
	 *
	 * @param array<string,mixed> $state
	 */
	private function new_part( array &$state ): void {
		// The old file keeps its note until it is gone (delete_old_parts()): if this request is cut off before its new
		// state is saved, the next one must not trust it. The ones other cut-off requests started go too.
		$state['old_parts']   = array_merge( (array) ( $state['old_parts'] ?? array() ), $this->record( (string) $state['name'] )['parts'] );
		$state['old_parts'][] = empty( $state['part'] ) ? $state['name'] . '.part' : $state['part'];
		$state['part']        = self::part_name( $state['name'] );
		$state['offset']      = 0;

		$this->remember( $state ); // Before anything goes into it. Its note comes with the first piece (send()).
		$this->delete_old_parts( $state );
	}

	/** The option for an unfinished copy's stage. */
	private static function marker( array $state ): string {
		return 'wpbp_ftp_' . md5( (string) ( $state['part'] ?? '' ) );
	}

	/**
	 * The option recording the unfinished files of a copy of one backup to this server and folder. Copies of the same
	 * backup to other storage (a Pro account, another folder) have records of their own.
	 */
	private function record_key( string $name ): string {
		return 'wpbp_ftpcopy_' . md5( strtolower( (string) ( $this->config['host'] ?? '' ) ) . '|' . (int) ( $this->config['port'] ?? 21 ) . '|' . (string) ( $this->config['username'] ?? '' ) . '|' . trim( (string) ( $this->config['folder'] ?? '' ), '/' ) . '|' . $name );
	}

	/**
	 * The unfinished files a copy of this backup started, and its restarts so far.
	 *
	 * @return array{parts:string[],restarts:int}
	 */
	private function record( string $name ): array {
		$saved = get_option( $this->record_key( $name ), array() );
		$saved = is_array( $saved ) ? $saved : array();

		return array(
			'parts'    => array_values( array_filter( array_map( 'strval', (array) ( $saved['parts'] ?? array() ) ) ) ),
			'restarts' => (int) ( $saved['restarts'] ?? 0 ),
		);
	}

	/**
	 * Record the unfinished files of this copy that are still on the server (its current one too, while $current).
	 *
	 * @param array<string,mixed> $state
	 */
	private function remember( array $state, bool $current = true ): void {
		$parts = array_values( array_unique( array_filter( array_merge( (array) ( $state['old_parts'] ?? array() ), $current ? array( (string) ( $state['part'] ?? '' ) ) : array() ) ) ) );

		if ( array() === $parts ) {
			delete_option( $this->record_key( (string) $state['name'] ) );
			return;
		}

		update_option(
			$this->record_key( (string) $state['name'] ),
			array(
				'parts'    => $parts,
				'restarts' => (int) ( $state['restarts'] ?? 0 ),
				'time'     => time(),
			),
			false
		);
	}

	/**
	 * What the last request was doing with this unfinished copy when it was cut off or failed ('sending' or
	 * 'finishing'), or '' when it ended normally. In the database, not in the state: the state is only saved when a
	 * request ends, and this class is also used by add-ons with a state of their own.
	 */
	private static function stage( array $state ): string {
		return empty( $state['part'] ) ? '' : (string) strtok( (string) get_option( self::marker( $state ), '' ), '|' );
	}

	private static function mark( array $state, string $stage ): void {
		if ( '' === $stage ) {
			delete_option( self::marker( $state ) );
		} else {
			update_option( self::marker( $state ), $stage . '|' . time(), false );
		}
	}

	/** Delete the notes and records of copies from more than two days ago. */
	public static function sweep_marks(): void {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- options by the start of their name; rarely any.
		$rows = (array) $wpdb->get_results( $wpdb->prepare( 'SELECT option_name, option_value FROM %i WHERE option_name LIKE %s', $wpdb->options, $wpdb->esc_like( 'wpbp_ftp' ) . '%' ), ARRAY_A );

		foreach ( $rows as $row ) {
			$value = maybe_unserialize( (string) $row['option_value'] );
			$time  = is_array( $value ) ? (int) ( $value['time'] ?? 0 ) : (int) substr( (string) strrchr( (string) $value, '|' ), 1 );

			if ( $time < time() - 2 * DAY_IN_SECONDS ) {
				delete_option( (string) $row['option_name'] );
			}
		}
	}

	/**
	 * new_part(), a limited number of times.
	 *
	 * @param array<string,mixed> $state
	 * @throws \RuntimeException With $problem, after too many.
	 */
	private function start_again( array &$state, string $problem ): void {
		$state['restarts'] = max( (int) ( $state['restarts'] ?? 0 ), $this->record( (string) $state['name'] )['restarts'] ) + 1;

		if ( $state['restarts'] > self::RESTARTS ) {
			// The copy ends here: what it started goes now, as nothing will continue it (its state may not be saved).
			$state['old_parts']   = array_merge( (array) ( $state['old_parts'] ?? array() ), $this->record( (string) $state['name'] )['parts'] );
			$state['old_parts'][] = (string) ( $state['part'] ?? '' );
			$state['part']        = '';
			$this->delete_old_parts( $state );
			delete_option( $this->record_key( (string) $state['name'] ) );

			throw new \RuntimeException( esc_html( $problem ) );
		}

		$this->new_part( $state );
	}

	/**
	 * Delete the unfinished copies left behind. One that can't be deleted (a server that is still writing to it, on
	 * Windows, or an account that may not delete) stays in the list and keeps its note, so it is never trusted again.
	 *
	 * @param array<string,mixed> $state
	 */
	private function delete_old_parts( array &$state ): void {
		$left = array();

		foreach ( array_unique( array_filter( (array) ( $state['old_parts'] ?? array() ) ) ) as $name ) {
			if ( ( $state['part'] ?? '' ) === $name ) {
				continue;
			}

			$path = $this->path( (string) $name );

			if ( ! @ftp_delete( $this->connection(), $path ) && (int) @ftp_size( $this->connection(), $path ) >= 0 ) { // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- may not exist.
				$left[] = $name;
			} else {
				self::mark( array( 'part' => $name ), '' );
			}
		}

		$state['old_parts'] = $left;
		$this->remember( $state, ! empty( $state['part'] ) );
	}

	/** A file's size on the server (-1 when it doesn't say), asked for again for a few seconds while below $expected. */
	private function remote_size( string $path, int $expected ): int {
		for ( $try = 0; ; $try++ ) {
			$size = (int) @ftp_size( $this->connection(), $path ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged

			if ( $size < 0 || $size >= $expected || $try >= 3 ) {
				return $size;
			}

			sleep( 1 );
		}
	}

	public function list_backups(): array {
		$names = @ftp_nlist( $this->connection(), '' !== $this->folder() ? $this->folder() : '/' ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- tried again below.

		// Refused after an upload on this connection (see reconnect()), not an empty folder.
		if ( ! is_array( $names ) && $this->uploads > 0 ) {
			$this->reconnect();
			$names = @ftp_nlist( $this->connection(), '' !== $this->folder() ? $this->folder() : '/' ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
		}

		$conn  = $this->connection();
		$items = array();

		foreach ( is_array( $names ) ? $names : array() as $name ) {
			$base = basename( (string) $name );

			if ( ! Str::ends_with( $base, '.wbp' ) ) {
				continue;
			}

			$items[] = array(
				'name' => $base,
				'time' => (int) @ftp_mdtm( $conn, $this->path( $base ) ), // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
				'size' => (int) @ftp_size( $conn, $this->path( $base ) ), // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
			);
		}

		return RemoteStorage::newest_first( $items );
	}

	public function delete( string $name ): bool {
		return (bool) @ftp_delete( $this->connection(), $this->path( $name ) ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
	}

	private function temp_file( string $contents ): string {
		$dir = FileSystem::storage_dir() . 'tmp/';
		wp_mkdir_p( $dir );
		$path = $dir . 'remote-piece-' . wp_generate_password( 12, false ) . '.tmp';
		file_put_contents( $path, $contents );

		return $path;
	}
}

// phpcs:enable WordPress.WP.AlternativeFunctions
