<?php
/**
 * Generates and verifies one-time, expiring migration keys used to
 * authenticate a direct site-to-site transfer.
 *
 * @package WPBP\Migration
 */

namespace WPBP\Migration;

use WPBP\Core\Database\MigrationKeysRepository;
use WPBP\Utils\SecretBox;

defined( 'ABSPATH' ) || exit;

// The two updates below change one row of Wrensafe's own migration keys table
// (no WordPress API exists for it), through $wpdb->update() or a prepared
// query; the row must be read fresh, so nothing is object-cached.
// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching

class MigrationKey {

	/**
	 * Stored as the key's IP restriction until its first accepted request:
	 * "only accept this key from the IP address that uses it first".
	 */
	public const FIRST_SENDER = 'first-sender';

	public const MIN_EXPIRY_MINUTES = 5;
	public const MAX_EXPIRY_MINUTES = 10080; // 7 days.

	/** A key: 48 lower-case hex characters (24 random bytes). */
	public const PATTERN = '/^[a-f0-9]{48}$/';

	/** `used` of a key revoked on this site before it was used. */
	public const REVOKED = 2;

	/** How many of the newest keys the Direct Migration page lists. */
	public const SHOWN = 10;

	/**
	 * Option: for each shown key, a short hint (its first 8 and last 4 characters) and, while the key can be used, the
	 * key itself sealed with this site's salts (SecretBox), so the page can show it again after a reload. The sealed key
	 * goes as soon as the key is used, revoked or expired; the table keeps only the key's hash.
	 */
	private const SECRETS_OPTION = 'wpbp_migration_key_secrets';

	private const SECRET_PURPOSE = 'migration-key';

	/**
	 * Generate a new key on the destination site. Returns the plaintext
	 * token. The table stores only its hash; while the key can be used, it is
	 * also kept sealed with this site's salts so the page can show it again.
	 *
	 * @param string $ip_restriction '' (any address), FIRST_SENDER, or an IP address.
	 */
	public function generate( int $expiry_minutes = 30, string $ip_restriction = '' ): array {
		$expiry_minutes = min( self::MAX_EXPIRY_MINUTES, max( self::MIN_EXPIRY_MINUTES, $expiry_minutes ) );
		$token          = bin2hex( random_bytes( 24 ) );
		$token_hash     = hash( 'sha256', $token );
		$expires_at     = time() + $expiry_minutes * 60;

		$id = MigrationKeysRepository::create(
			array(
				'token_hash'     => $token_hash,
				'direction'      => 'incoming',
				'expires_at'     => gmdate( 'Y-m-d H:i:s', $expires_at ),
				'ip_restriction' => $ip_restriction,
				'used'           => 0,
			)
		);

		self::remember_key_id( $token, $expires_at );

		$secrets        = self::secrets();
		$secrets[ $id ] = array(
			'hint'  => substr( $token, 0, 8 ) . '…' . substr( $token, -4 ),
			'check' => substr( $token_hash, 0, 16 ), // Which key this entry belongs to (a restored options table can bring another site's).
		);

		if ( self::can_keep() ) {
			$secrets[ $id ]['sealed'] = SecretBox::seal( $token, self::SECRET_PURPOSE );
		}

		update_option( self::SECRETS_OPTION, $secrets, false );

		return array(
			'id'    => $id,
			'token' => $token,
		);
	}

	/**
	 * Whether a key can be kept to show again: only where this site's own security keys (SECURE_AUTH_KEY and
	 * SECURE_AUTH_SALT, which seal it) are in wp-config.php. Where WordPress keeps them in the database instead, a
	 * copy of the database alone would open the key, so it is shown once, when it is made, as before 1.3.1.
	 *
	 * WordPress also falls back to the database when a constant is its placeholder (in any language) or repeats
	 * another key, so the constants must be exactly what WordPress uses (wp_salt()).
	 */
	public static function can_keep(): bool {
		$values = array();

		foreach ( array( 'SECURE_AUTH_KEY', 'SECURE_AUTH_SALT' ) as $name ) {
			$value = defined( $name ) ? (string) constant( $name ) : '';

			if ( strlen( $value ) < 32 || 'put your unique phrase here' === $value ) {
				return false;
			}

			$values[] = $value;
		}

		return function_exists( 'wp_salt' ) && hash_equals( wp_salt( 'secure_auth' ), implode( '', $values ) );
	}

	/**
	 * This site's newest keys for receiving a backup, newest first: status ('active', 'used', 'expired' or
	 * 'revoked'), when it was made and when it expires (Unix time), a short hint, and the key itself while it can
	 * be used and was kept (only for users who may manage Direct Migration; '' otherwise).
	 *
	 * @return array<int,array{id:int,status:string,hint:string,token:string,created:int,expires:int,first_sender:bool}>
	 */
	public static function recent(): array {
		$secrets = self::secrets();
		$changed = false;
		$now     = time();
		$keys    = array();
		$may     = \WPBP\Security\CapabilityManager::current_user_can( \WPBP\Security\CapabilityManager::MANAGE_DIRECT_MIGRATION );

		foreach ( MigrationKeysRepository::recent( self::SHOWN ) as $row ) {
			$id      = (int) $row['id'];
			$used    = (int) $row['used'];
			$expires = (int) strtotime( $row['expires_at'] . ' UTC' );
			$status  = self::REVOKED === $used ? 'revoked' : ( $used ? 'used' : ( $expires < $now ? 'expired' : 'active' ) );
			$entry   = isset( $secrets[ $id ] ) && is_array( $secrets[ $id ] ) ? $secrets[ $id ] : array();
			$token   = '';

			// An entry for another key with the same number (from a restored options table) is ignored and dropped.
			if ( array() !== $entry && ( empty( $entry['check'] ) || ! hash_equals( substr( (string) $row['token_hash'], 0, 16 ), (string) $entry['check'] ) ) ) {
				unset( $secrets[ $id ] );
				$changed = true;
				$entry   = array();
			}

			if ( 'active' === $status && ! empty( $entry['sealed'] ) && $may ) {
				$token = SecretBox::open( (string) $entry['sealed'], self::SECRET_PURPOSE );
				$token = preg_match( self::PATTERN, $token ) && hash_equals( (string) $row['token_hash'], hash( 'sha256', $token ) ) ? $token : '';
			} elseif ( isset( $entry['sealed'] ) && 'active' !== $status ) {
				unset( $secrets[ $id ]['sealed'] ); // Can't be used any more: nothing to keep.
				$changed = true;
			}

			$keys[] = array(
				'id'           => $id,
				'status'       => $status,
				'hint'         => (string) ( $entry['hint'] ?? '' ),
				'token'        => $token,
				'created'      => (int) get_gmt_from_date( (string) $row['created_at'], 'U' ),
				'expires'      => $expires,
				'first_sender' => '' !== (string) $row['ip_restriction'],
			);
		}

		// Only the keys the page shows keep an entry.
		$shown = array_map( 'intval', wp_list_pluck( $keys, 'id' ) );

		foreach ( array_keys( $secrets ) as $id ) {
			if ( ! in_array( (int) $id, $shown, true ) ) {
				unset( $secrets[ $id ] );
				$changed = true;
			}
		}

		if ( $changed ) {
			update_option( self::SECRETS_OPTION, $secrets, false );
		}

		return $keys;
	}

	/** Makes an unused key unusable at once. Whether it was. */
	public static function revoke( int $id ): bool {
		if ( ! MigrationKeysRepository::revoke( $id ) ) {
			return false;
		}

		self::forget( $id );

		return true;
	}

	/** The key can't be used any more (used or revoked): its sealed copy goes, its hint stays. */
	public static function forget( int $id ): void {
		$secrets = self::secrets();

		if ( isset( $secrets[ $id ]['sealed'] ) ) {
			unset( $secrets[ $id ]['sealed'] );
			update_option( self::SECRETS_OPTION, $secrets, false );
		}
	}

	/** @return array<int,array<string,string>> */
	private static function secrets(): array {
		$secrets = get_option( self::SECRETS_OPTION, array() );

		return is_array( $secrets ) ? $secrets : array();
	}

	/**
	 * Verify a presented token. Returns the key row on success, or null.
	 *
	 * A key generated with FIRST_SENDER is locked to $remote_ip here, on its
	 * first accepted request; later requests must come from that address.
	 */
	public function verify( string $token, string $remote_ip = '' ): ?array {
		if ( ! preg_match( self::PATTERN, $token ) ) {
			return null;
		}

		$row = MigrationKeysRepository::find_by_token_hash( hash( 'sha256', $token ) );

		if ( null === $row ) {
			return null;
		}

		if ( ! empty( $row['used'] ) ) {
			return null;
		}

		if ( strtotime( $row['expires_at'] . ' UTC' ) < time() ) {
			return null;
		}

		$restriction = (string) $row['ip_restriction'];

		if ( self::FIRST_SENDER === $restriction ) {
			if ( '' === $remote_ip ) {
				return null;
			}

			// Only one address can claim the key, even with requests that
			// arrive at the same moment: the update matches the marker.
			global $wpdb;

			$claimed = $wpdb->update(
				$wpdb->prefix . 'wpbp_migration_keys',
				array( 'ip_restriction' => $remote_ip ),
				array(
					'id'             => (int) $row['id'],
					'ip_restriction' => self::FIRST_SENDER,
				),
				array( '%s' ),
				array( '%d', '%s' )
			);

			if ( 1 === $claimed ) {
				\WPBP\Utils\Logger::info( 'Direct migration key #' . (int) $row['id'] . ' is now locked to the sending server ' . $remote_ip . '.' );
				$restriction = $remote_ip;
			} else {
				$fresh       = MigrationKeysRepository::find_by_token_hash( hash( 'sha256', $token ) );
				$restriction = null !== $fresh ? (string) $fresh['ip_restriction'] : self::FIRST_SENDER;
			}

			$row['ip_restriction'] = $restriction;
		}

		if ( '' !== $restriction && $restriction !== $remote_ip ) {
			return null;
		}

		return $row;
	}

	/**
	 * Keep a key valid while the transfer it started is running: a large
	 * backup can take longer than the key's own lifetime (it only limits
	 * when the transfer must start). Never shortens it.
	 */
	public function extend( array $row, string $token, int $until ): void {
		if ( strtotime( $row['expires_at'] . ' UTC' ) >= $until - 300 ) {
			return; // Still valid for long enough; spares a write per chunk.
		}

		global $wpdb;

		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET expires_at = %s WHERE id = %d AND expires_at < %s',
				$wpdb->prefix . 'wpbp_migration_keys',
				gmdate( 'Y-m-d H:i:s', $until ),
				(int) $row['id'],
				gmdate( 'Y-m-d H:i:s', $until )
			)
		);

		self::remember_key_id( $token, $until );
	}

	/**
	 * Sign a migration chunk using the token as the shared HMAC secret.
	 */
	public function sign_chunk( string $token, int $chunk_index, string $chunk_body ): string {
		return hash_hmac( 'sha256', $chunk_index . ':' . hash( 'sha256', $chunk_body ), $token );
	}

	// -- Key ids ---------------------------------------------------------------
	//
	// The first 8 characters of a key are its id. The receiving site keeps a
	// hash of the ids of its unexpired keys, so its throttling can tell a
	// request that names one of its keys from a guess (TransferServer): wrong
	// guesses from a shared address (a proxy, a NAT) then don't lock out the
	// sender that has the key. 8 characters reveal 32 of the key's 192 bits.

	private const KEY_IDS_OPTION = 'wpbp_migration_key_ids';

	/** The id of a key ('' for a value that isn't a key). */
	public static function key_id( string $token ): string {
		return preg_match( self::PATTERN, $token ) ? substr( $token, 0, 8 ) : '';
	}

	/** Whether $token starts with the id of one of this site's unexpired keys. */
	public static function is_known_key_id( string $token ): bool {
		$id  = self::key_id( $token );
		$ids = get_option( self::KEY_IDS_OPTION, array() );

		if ( '' === $id || ! is_array( $ids ) ) {
			return false;
		}

		$hash = self::key_id_hash( $id );

		return isset( $ids[ $hash ] ) && (int) $ids[ $hash ] >= time();
	}

	private static function remember_key_id( string $token, int $until ): void {
		$id = self::key_id( $token );

		if ( '' === $id ) {
			return;
		}

		$ids = get_option( self::KEY_IDS_OPTION, array() );
		$ids = is_array( $ids ) ? $ids : array();
		$now = time();

		$ids = array_filter(
			$ids,
			static function ( $expires ) use ( $now ) {
				return (int) $expires >= $now;
			}
		);

		$hash         = self::key_id_hash( $id );
		$ids[ $hash ] = max( (int) ( $ids[ $hash ] ?? 0 ), $until );

		update_option( self::KEY_IDS_OPTION, $ids, false );
	}

	private static function key_id_hash( string $id ): string {
		return hash_hmac( 'sha256', $id, wp_salt( 'nonce' ) );
	}
}

// phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
