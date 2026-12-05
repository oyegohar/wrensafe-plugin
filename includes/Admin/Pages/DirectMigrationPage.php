<?php
/**
 * Direct Migration page.
 *
 * Two roles, both on this same page: the destination site generates a
 * one-time key (see WPBP\Migration\MigrationKey), and the source site uses
 * that key plus a local backup to push a transfer (see
 * WPBP\Migration\TransferClient / TransferServer).
 *
 * @package WPBP\Admin\Pages
 */

namespace WPBP\Admin\Pages;

use WPBP\Core\Database\BackupsRepository;
use WPBP\Core\LimitsManager;
use WPBP\Migration\MigrationKey;
use WPBP\Security\CapabilityManager;

defined( 'ABSPATH' ) || exit;

class DirectMigrationPage extends AbstractPage {

	public function get_title(): string {
		return __( 'Direct Migration', 'wrensafe' );
	}

	protected function get_subtitle(): string {
		return __( 'Move this site straight to another WordPress site using a one-time migration key, without downloading or uploading files.', 'wrensafe' );
	}

	protected function required_capability(): string {
		return CapabilityManager::MANAGE_DIRECT_MIGRATION;
	}

	protected function render_content(): void {
		$backups = BackupsRepository::list_all();
		?>
		<div class="wpbp-card">
			<h2><?php esc_html_e( '1. Moving a site here? Generate a key', 'wrensafe' ); ?><?php echo wp_kses( \WPBP\Admin\NewFeatures::badge( 'migration' ), \WPBP\Admin\Kses::allowed() ); ?></h2>
			<p><?php esc_html_e( 'Do this on the site that will receive the backup. Enter the key and this site’s address on the other site before the key expires. When the backup arrives, it is listed under Import / Restore → Local backup, ready to review and restore.', 'wrensafe' ); ?></p>
			<table class="form-table" role="presentation">
				<tr>
					<th scope="row"><label for="wpbp-mig-expiry"><?php esc_html_e( 'Key expires after', 'wrensafe' ); ?></label></th>
					<td>
						<select id="wpbp-mig-expiry">
							<option value="15"><?php esc_html_e( '15 minutes', 'wrensafe' ); ?></option>
							<option value="30" selected><?php esc_html_e( '30 minutes', 'wrensafe' ); ?></option>
							<option value="60"><?php esc_html_e( '60 minutes', 'wrensafe' ); ?></option>
						</select>
					</td>
				</tr>
				<tr>
					<th scope="row"><?php esc_html_e( 'IP restriction', 'wrensafe' ); ?></th>
					<td><label><input type="checkbox" id="wpbp-mig-restrict-ip" /> <?php esc_html_e( 'Only accept this key from the IP address that uses it first', 'wrensafe' ); ?></label></td>
				</tr>
			</table>
			<button type="button" id="wpbp-mig-generate" class="button button-primary"><?php esc_html_e( 'Generate migration key', 'wrensafe' ); ?></button>

			<?php self::render_keys( MigrationKey::recent() ); ?>
		</div>

		<div class="wpbp-card">
			<h2><?php esc_html_e( '2. Moving this site away? Send a backup', 'wrensafe' ); ?><?php echo wp_kses( \WPBP\Admin\NewFeatures::badge( 'migration' ), \WPBP\Admin\Kses::allowed() ); ?></h2>
			<p><?php esc_html_e( 'Do this on the site you are moving, with the key generated on the receiving site.', 'wrensafe' ); ?></p>

			<?php
			// The backup can be made here, then sent: no trip to Create Backup with the key in hand.
			$can_backup = CapabilityManager::current_user_can( CapabilityManager::CREATE_BACKUPS );
			?>
			<?php if ( empty( $backups ) && ! $can_backup ) : ?>
				<p><em><?php esc_html_e( 'Create a backup first from the Create Backup page.', 'wrensafe' ); ?></em></p>
			<?php else : ?>
				<table class="form-table" role="presentation">
					<tr>
						<th scope="row"><label for="wpbp-mig-backup"><?php esc_html_e( 'Backup to send', 'wrensafe' ); ?></label></th>
						<td>
							<select id="wpbp-mig-backup">
								<?php if ( $can_backup ) : ?>
									<option value="new"<?php selected( empty( $backups ) ); ?>><?php esc_html_e( 'A new full backup, made now', 'wrensafe' ); ?></option>
								<?php endif; ?>
								<?php foreach ( $backups as $backup ) : ?>
									<option value="<?php echo esc_attr( $backup['id'] ); ?>">
										<?php echo esc_html( $backup['file_name'] . ' (' . size_format( (int) $backup['size'] ) . ')' ); ?>
									</option>
								<?php endforeach; ?>
							</select>
							<?php if ( $can_backup ) : ?>
								<p class="description"><?php esc_html_e( '“A new full backup, made now” backs up the whole site as it is now and sends it. The address and key are checked first, so nothing is made for a key that doesn’t work.', 'wrensafe' ); ?></p>
							<?php endif; ?>
						</td>
					</tr>
					<tr>
						<th scope="row"><label for="wpbp-mig-dest-url"><?php esc_html_e( 'Destination site address', 'wrensafe' ); ?></label></th>
						<td>
							<input type="url" id="wpbp-mig-dest-url" class="regular-text" placeholder="https://destination-site.com" />
							<p class="description"><?php esc_html_e( 'As shown on the receiving site next to its key. Wrensafe checks the address and the key before it sends anything.', 'wrensafe' ); ?></p>
						</td>
					</tr>
					<tr>
						<th scope="row"><label for="wpbp-mig-token"><?php esc_html_e( 'Migration key', 'wrensafe' ); ?></label></th>
						<td><input type="text" id="wpbp-mig-token" class="regular-text" /></td>
					</tr>
				</table>
				<button type="button" id="wpbp-mig-send" class="button button-primary"><?php esc_html_e( 'Start transfer', 'wrensafe' ); ?></button>

				<div class="wpbp-inline-notice is-error" id="wpbp-mig-error" role="alert" hidden></div>

				<div class="wpbp-card wpbp-backup-progress" id="wpbp-mig-progress" hidden>
					<div class="wpbp-progress-bar"><div class="wpbp-progress-bar-fill" style="width:0%"></div></div>
					<p role="status" aria-live="polite" class="wpbp-progress-status"></p>
				</div>
			<?php endif; ?>
		</div>
		<?php
	}

	/**
	 * The key section as HTML: what the page shows, and what generating or revoking a key sends back.
	 *
	 * @param array<int,string> $fresh A key just made (id => key): shown even where keys aren't kept (MigrationKey::can_keep()).
	 */
	public static function keys_html( array $fresh = array() ): string {
		$keys = MigrationKey::recent();

		foreach ( $keys as $i => $key ) {
			if ( 'active' === $key['status'] && '' === $key['token'] && isset( $fresh[ $key['id'] ] ) ) {
				$keys[ $i ]['token'] = (string) $fresh[ $key['id'] ];
			}
		}

		ob_start();
		self::render_keys( $keys );

		return (string) ob_get_clean();
	}

	/**
	 * The newest key that can still be used (address, key, a countdown, Revoke), then the recent keys with their
	 * status: a used, expired or revoked key stays listed (by its first and last characters) but can't be used.
	 *
	 * @param array<int,array<string,mixed>> $keys MigrationKey::recent().
	 */
	private static function render_keys( array $keys ): void {
		$active = array_values(
			array_filter(
				$keys,
				static function ( array $key ): bool {
					return 'active' === $key['status'] && '' !== $key['token'];
				}
			)
		);
		$newest = $active[0] ?? null;
		$kept   = MigrationKey::can_keep();
		$labels = array(
			'active'  => __( 'Active', 'wrensafe' ),
			'used'    => __( 'Used', 'wrensafe' ),
			'expired' => __( 'Expired', 'wrensafe' ),
			'revoked' => __( 'Revoked', 'wrensafe' ),
		);
		$tones  = array(
			'active'  => 'is-success',
			'used'    => 'is-info',
			'expired' => 'is-muted',
			'revoked' => 'is-danger',
		);
		?>
		<div id="wpbp-mig-keys" data-now="<?php echo esc_attr( (string) time() ); ?>">
			<?php if ( null !== $newest ) : ?>
				<div class="wpbp-card wpbp-mig-key" id="wpbp-mig-key-result" data-key-id="<?php echo esc_attr( (string) $newest['id'] ); ?>">
					<p>
						<strong><?php esc_html_e( 'Destination site address', 'wrensafe' ); ?>:</strong>
						<code id="wpbp-mig-key-url"><?php echo esc_html( home_url() ); ?></code>
						<button type="button" class="button button-small wpbp-copy" data-copy-target="wpbp-mig-key-url"><?php esc_html_e( 'Copy', 'wrensafe' ); ?></button>
					</p>
					<p>
						<strong><?php esc_html_e( 'Migration key', 'wrensafe' ); ?>:</strong>
						<code id="wpbp-mig-key-token" class="wpbp-mig-token"><?php echo esc_html( (string) $newest['token'] ); ?></code>
						<button type="button" class="button button-small wpbp-copy" data-copy-target="wpbp-mig-key-token"><?php esc_html_e( 'Copy', 'wrensafe' ); ?></button>
					</p>
					<p class="wpbp-limit-note wpbp-mig-key-live" id="wpbp-mig-key-expiry-note">
						<span class="dashicons dashicons-clock" aria-hidden="true"></span>
						<span>
							<strong class="wpbp-mig-countdown" data-expires="<?php echo esc_attr( (string) $newest['expires'] ); ?>"><?php echo esc_html( self::expires_in( (int) $newest['expires'] ) ); ?></strong>
							· <?php esc_html_e( 'It can be used once.', 'wrensafe' ); ?>
							<?php if ( $newest['first_sender'] ) : ?>
								<?php esc_html_e( 'Only the server that uses it first can send with it.', 'wrensafe' ); ?>
							<?php endif; ?>
						</span>
					</p>
					<?php if ( ! $kept ) : ?>
						<p class="wpbp-limit-note">
							<span class="dashicons dashicons-info" aria-hidden="true"></span>
							<span><?php esc_html_e( 'Copy this key now: this site keeps its security keys in the database rather than in wp-config.php, so the key isn’t saved to be shown again. It still works until it expires.', 'wrensafe' ); ?></span>
						</p>
					<?php endif; ?>
					<p class="wpbp-limit-note wpbp-mig-key-gone" hidden>
						<span class="dashicons dashicons-dismiss" aria-hidden="true"></span>
						<span><?php esc_html_e( 'This key has expired and can’t be used any more. Generate a new one.', 'wrensafe' ); ?></span>
					</p>
					<p class="wpbp-limit-note">
						<span class="dashicons dashicons-warning" style="color:#dba617;vertical-align:text-bottom;"></span>
						<?php esc_html_e( 'Treat this key like a password. It lets one backup be sent to this site, expires on its own, and should only be shared over a secure channel.', 'wrensafe' ); ?>
					</p>
					<p><button type="button" class="button wpbp-mig-revoke" data-key-id="<?php echo esc_attr( (string) $newest['id'] ); ?>"><?php esc_html_e( 'Revoke this key', 'wrensafe' ); ?></button></p>
				</div>
			<?php endif; ?>

			<?php if ( ! empty( $keys ) ) : ?>
				<h3 class="wpbp-mig-keys-title"><?php esc_html_e( 'Recent keys', 'wrensafe' ); ?></h3>
				<table class="widefat striped wpbp-table-stack wpbp-mig-keys-table">
					<thead>
						<tr>
							<th scope="col"><?php esc_html_e( 'Key', 'wrensafe' ); ?></th>
							<th scope="col"><?php esc_html_e( 'Generated', 'wrensafe' ); ?></th>
							<th scope="col"><?php esc_html_e( 'Status', 'wrensafe' ); ?></th>
							<th scope="col"><span class="screen-reader-text"><?php esc_html_e( 'Actions', 'wrensafe' ); ?></span></th>
						</tr>
					</thead>
					<tbody>
						<?php foreach ( $keys as $key ) : ?>
							<?php $usable = 'active' === $key['status'] && '' !== $key['token']; ?>
							<tr class="wpbp-mig-key-row is-<?php echo esc_attr( $key['status'] ); ?>" data-key-id="<?php echo esc_attr( (string) $key['id'] ); ?>">
								<td data-label="<?php esc_attr_e( 'Key', 'wrensafe' ); ?>"><code><?php echo esc_html( '' !== $key['hint'] ? $key['hint'] : '#' . $key['id'] ); ?></code></td>
								<td data-label="<?php esc_attr_e( 'Generated', 'wrensafe' ); ?>"><?php echo esc_html( wp_date( get_option( 'date_format' ) . ' ' . get_option( 'time_format' ), (int) $key['created'] ) ); ?></td>
								<td data-label="<?php esc_attr_e( 'Status', 'wrensafe' ); ?>">
									<span class="wpbp-pill <?php echo esc_attr( $tones[ $key['status'] ] ); ?> wpbp-mig-key-status"><?php echo esc_html( $labels[ $key['status'] ] ); ?></span>
									<?php if ( 'active' === $key['status'] ) : ?>
										<span class="wpbp-mig-countdown" data-expires="<?php echo esc_attr( (string) $key['expires'] ); ?>"><?php echo esc_html( self::expires_in( (int) $key['expires'] ) ); ?></span>
									<?php elseif ( 'expired' === $key['status'] ) : ?>
										<span class="wpbp-mig-key-when">
											<?php
											/* translators: %s: date and time the key expired */
											echo esc_html( sprintf( __( 'on %s', 'wrensafe' ), wp_date( get_option( 'date_format' ) . ' ' . get_option( 'time_format' ), (int) $key['expires'] ) ) );
											?>
										</span>
									<?php endif; ?>
								</td>
								<td class="wpbp-mig-key-actions">
									<?php if ( $usable ) : ?>
										<code class="wpbp-mig-key-full" id="wpbp-mig-key-<?php echo esc_attr( (string) $key['id'] ); ?>" hidden><?php echo esc_html( (string) $key['token'] ); ?></code>
										<button type="button" class="button button-small wpbp-copy" data-copy-target="wpbp-mig-key-<?php echo esc_attr( (string) $key['id'] ); ?>"><?php esc_html_e( 'Copy key', 'wrensafe' ); ?></button>
									<?php endif; ?>
									<?php if ( 'active' === $key['status'] ) : ?>
										<button type="button" class="button button-small wpbp-mig-revoke" data-key-id="<?php echo esc_attr( (string) $key['id'] ); ?>"><?php esc_html_e( 'Revoke', 'wrensafe' ); ?></button>
									<?php endif; ?>
								</td>
							</tr>
						<?php endforeach; ?>
					</tbody>
				</table>
			<?php endif; ?>
		</div>
		<?php
	}

	/** "Expires in 29:41" (the page counts it down). */
	private static function expires_in( int $expires ): string {
		$left = max( 0, $expires - time() );

		if ( 0 === $left ) {
			return __( 'Expired', 'wrensafe' );
		}

		$time = $left >= HOUR_IN_SECONDS
			? sprintf( '%d:%02d:%02d', intdiv( $left, HOUR_IN_SECONDS ), intdiv( $left % HOUR_IN_SECONDS, 60 ), $left % 60 )
			: sprintf( '%d:%02d', intdiv( $left, 60 ), $left % 60 );

		/* translators: %s: time left, such as 29:41 (minutes and seconds) or 1:05:00 */
		return sprintf( __( 'Expires in %s', 'wrensafe' ), $time );
	}
}
