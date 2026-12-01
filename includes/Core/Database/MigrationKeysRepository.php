<?php
/**
 * Low-level CRUD access to the wp_wpbp_migration_keys table.
 *
 * @package WPBP\Core\Database
 */

namespace WPBP\Core\Database;

defined( 'ABSPATH' ) || exit;

// Database access in this file is direct by design: Wrensafe's own tables (or,
// in the backup/restore engine, the site's tables being exported, imported or
// swapped) have no WordPress API, and the data must be read fresh, so it is not
// object-cached. Every query goes through $wpdb->prepare(), with the table
// name as an identifier placeholder (%i).
// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching

class MigrationKeysRepository {

	private static function table(): string {
		global $wpdb;

		return $wpdb->prefix . 'wpbp_migration_keys';
	}

	public static function create( array $data ): int {
		global $wpdb;

		$data['created_at'] = $data['created_at'] ?? current_time( 'mysql' );

		$wpdb->insert( self::table(), $data );

		return (int) $wpdb->insert_id;
	}

	public static function find_by_token_hash( string $token_hash ): ?array {
		global $wpdb;

		$row = $wpdb->get_row(
			$wpdb->prepare( 'SELECT * FROM %i WHERE token_hash = %s', self::table(), $token_hash ),
			ARRAY_A
		);

		return $row ? $row : null;
	}

	/** This site's keys for receiving a backup, newest first. */
	public static function recent( int $limit ): array {
		global $wpdb;

		return (array) $wpdb->get_results(
			$wpdb->prepare( 'SELECT id, token_hash, expires_at, ip_restriction, used, created_at FROM %i WHERE direction = %s ORDER BY id DESC LIMIT %d', self::table(), 'incoming', $limit ),
			ARRAY_A
		);
	}

	/** Makes a key unusable (used = 2: revoked), only while it hasn't been used. Whether it was changed. */
	public static function revoke( int $id ): bool {
		global $wpdb;

		return 1 === (int) $wpdb->query(
			$wpdb->prepare( 'UPDATE %i SET used = 2 WHERE id = %d AND used = 0', self::table(), $id )
		);
	}

	/**
	 * Uses an unused key, in one statement: a key revoked a moment before (or used by another request) can't be used
	 * again. Whether this request used it.
	 */
	public static function claim( int $id ): bool {
		global $wpdb;

		return 1 === (int) $wpdb->query(
			$wpdb->prepare( 'UPDATE %i SET used = 1 WHERE id = %d AND used = 0', self::table(), $id )
		);
	}

	/** Undoes claim() when the backup couldn't be saved after all, so the key can be tried again. */
	public static function unclaim( int $id ): void {
		global $wpdb;

		$wpdb->query( $wpdb->prepare( 'UPDATE %i SET used = 0 WHERE id = %d AND used = 1', self::table(), $id ) );
	}

	public static function mark_used( int $id ): void {
		global $wpdb;

		$wpdb->update( self::table(), array( 'used' => 1 ), array( 'id' => $id ) );
	}

	public static function delete_expired(): void {
		global $wpdb;

		// expires_at is written in UTC (MigrationKey::generate() uses gmdate()),
		// so it is compared with the current UTC time, not the site's time.
		$wpdb->query(
			$wpdb->prepare( 'DELETE FROM %i WHERE expires_at < %s', self::table(), current_time( 'mysql', true ) )
		);
	}
}
