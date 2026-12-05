<?php
/**
 * A file the server doesn't let PHP open, although it said it could be read.
 *
 * WP Engine's wp-content/mysql.sql (its own copy of the database) is one: is_readable() says yes, fopen() is refused
 * ("Permission denied"). A backup leaves such a file out with a warning instead of failing (since 1.3.2).
 *
 * @package WPBP\Backup
 */

namespace WPBP\Backup;

defined( 'ABSPATH' ) || exit;

class UnreadableFileException extends \RuntimeException {

	/** @var string Why the file couldn't be opened, as the server said it ("Permission denied"), or ''. */
	private $reason;

	public function __construct( string $message, string $reason = '' ) {
		parent::__construct( $message );
		$this->reason = $reason;
	}

	public function reason(): string {
		return $this->reason;
	}

	/**
	 * Why the last fopen() failed, without the server path: "fopen(/path): Failed to open stream: Permission
	 * denied" → "Permission denied". '' when PHP gave no reason.
	 */
	public static function last_reason(): string {
		$error = error_get_last();

		return is_array( $error ) ? trim( (string) substr( (string) strrchr( (string) $error['message'], ':' ), 1 ) ) : '';
	}
}
