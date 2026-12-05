/* Wrensafe — Admin UI scripts */
( function ( $ ) {
	'use strict';

	$( function () {
		// Wizard selectable cards (backup type, import source, etc).
		$( '.wpbp-selectable-grid' ).on( 'click', '.wpbp-selectable-card', function () {
			var $grid = $( this ).closest( '.wpbp-selectable-grid' );

			$grid.find( '.wpbp-selectable-card' )
				.removeClass( 'is-selected' )
				.attr( 'aria-checked', 'false' );

			$( this )
				.addClass( 'is-selected' )
				.attr( 'aria-checked', 'true' );
		} );

		initBackupWizard();
		initBackupBrowser();
		initImportRestorePage();
		initRollbackPage();
		initSchedulePage();
		initSearchReplacePage();
		initDirectMigrationPage();
		initFolderBackups();
		initStagingPage();
		initMalwareScan();
		initSettingsTools();
		initMigrationAssistant();
		initLocalTimes();
		initLocalTimeline();
		initOtherNotices();
		initOnboarding();
		initSettingsActions();
		initMenus();

		// Activity Logs → Clear Logs needs an explicit confirmation (Issue 09).
		$( document ).on( 'click', '.wpbp-clear-logs', function ( e ) {
			if ( ! wpbpConfirmed( this, { title: wpbpAdmin.i18n.clearLogsTitle, message: $( this ).data( 'confirm' ) || wpbpAdmin.i18n.clearLogsMessage, confirmLabel: wpbpAdmin.i18n.clearLogs, danger: true } ) ) {
				e.preventDefault();
			}
		} );

		// Show/hide password toggle (Create Backup encryption, etc.). Delegated
		// so it works for dynamically-rendered fields too. The password is never
		// logged or stored — this only flips the input's type attribute.
		$( document ).on( 'click', '.wpbp-password-toggle', function () {
			var $btn = $( this );
			var $input = $( '#' + $btn.data( 'target' ) );
			if ( ! $input.length ) {
				$input = $btn.closest( '.wpbp-password-input' ).find( 'input' );
			}
			var willShow = 'password' === $input.attr( 'type' );
			$input.attr( 'type', willShow ? 'text' : 'password' );
			$btn.attr( 'aria-pressed', willShow ? 'true' : 'false' );
			$btn.attr( 'aria-label', willShow ? wpbpT( 'Hide password' ) : wpbpT( 'Show password' ) );
			$btn.find( '.dashicons' ).attr( 'class', 'dashicons ' + ( willShow ? 'dashicons-hidden' : 'dashicons-visibility' ) );
		} );

		// Copy-to-clipboard buttons (e.g. Direct Migration key). Uses the async
		// Clipboard API where available (secure contexts) and falls back to a
		// hidden textarea + execCommand on plain-HTTP local sites.
		$( document ).on( 'click', '.wpbp-copy', function () {
			var $btn = $( this );
			var text = $( '#' + $btn.data( 'copy-target' ) ).text();
			var original = $btn.text();

			function done() {
				$btn.text( wpbpT( 'Copied!' ) );
				window.setTimeout( function () { $btn.text( original ); }, 1500 );
			}

			if ( window.navigator && window.navigator.clipboard && window.navigator.clipboard.writeText ) {
				window.navigator.clipboard.writeText( text ).then( done, fallback );
			} else {
				fallback();
			}

			function fallback() {
				var $ta = $( '<textarea>' ).val( text ).css( { position: 'fixed', opacity: 0 } ).appendTo( 'body' );
				$ta[ 0 ].select();
				try { document.execCommand( 'copy' ); done(); } catch ( e ) { window.prompt( 'Copy:', text ); } // eslint-disable-line no-unused-vars
				$ta.remove();
			}
		} );
	} );

	/**
	 * Wrensafe Cloud Connector: one-click connect (redirect to the
	 * connector), save settings, and test reachability.
	 */
	/**
	 * Overflow menus built on <details class="wpbp-menu">: only one open at a
	 * time, closed by an outside click, Escape (focus returns to the toggle)
	 * or after choosing an item.
	 */
	function initMenus() {
		function closeAll( except ) {
			$( '.wpbp-menu[open]' ).not( except || [] ).removeAttr( 'open' );
		}

		$( document ).on( 'toggle', '.wpbp-menu', function () {
			if ( this.open ) {
				closeAll( this );
			}
		} );

		// The native "toggle" event does not bubble in every browser.
		$( document ).on( 'click', '.wpbp-menu > summary', function () {
			closeAll( $( this ).parent()[ 0 ] );
		} );

		$( document ).on( 'click', function ( e ) {
			if ( ! $( e.target ).closest( '.wpbp-menu' ).length ) {
				closeAll();
			}
		} );

		$( document ).on( 'keydown', function ( e ) {
			if ( 27 === e.keyCode ) {
				var $open = $( '.wpbp-menu[open]' );
				if ( $open.length ) {
					$open.removeAttr( 'open' ).find( '> summary' ).trigger( 'focus' );
				}
			}
		} );

		$( document ).on( 'click', '.wpbp-menu-item', function () {
			$( this ).closest( '.wpbp-menu' ).removeAttr( 'open' );
		} );
	}

	/**
	 * First-run guide: the welcome tour (first visit, or "Show the welcome
	 * tour") and the Dashboard's Get started checklist buttons.
	 */
	function initOnboarding() {
		var template = document.getElementById( 'wpbp-welcome-template' );

		function saveState( what ) {
			return $.post( wpbpAdmin.ajaxUrl, { action: 'wpbp_onboarding', _wpbp_nonce: wpbpAdmin.nonce, do: what } );
		}

		// The next page decides whether the tour opens, so it loads after the save
		// has landed (or after 3 seconds, so a stuck request can't trap anyone here).
		function goAfterSave( request, url ) {
			var gone = false;

			function go() {
				if ( ! gone ) {
					gone = true;
					window.location.href = url;
				}
			}

			$.when( request ).always( go );
			window.setTimeout( go, 3000 );
		}

		function openTour() {
			if ( ! template ) {
				return;
			}

			var data = template.dataset;
			var modal = wpbpModal( { title: '' } );
			var $tour = $( template.content.cloneNode( true ) ).children().first();
			var $slides = $tour.find( '.wpbp-welcome-slide' );
			var $dots = $tour.find( '.wpbp-welcome-dots span' );
			var index = 0;
			var saving = null;

			modal.$modal.addClass( 'wpbp-welcome-modal' );
			modal.$body.append( $tour );

			var $counter = $( '<span class="wpbp-welcome-counter"></span>' );
			var $skip = $( '<button type="button" class="button wpbp-button-ghost wpbp-welcome-skip"></button>' ).text( data.skip );
			var $around = $( '<button type="button" class="button wpbp-button-ghost wpbp-welcome-around" hidden></button>' ).text( data.around || '' );
			var $back = $( '<button type="button" class="button"></button>' ).text( data.back );
			var $next = $( '<button type="button" class="button button-primary"></button>' );
			modal.$footer.append( $skip, $around, $counter, $back, $next );

			function show( i ) {
				index = i;
				$slides.prop( 'hidden', true ).eq( i ).prop( 'hidden', false );
				$dots.removeClass( 'is-active' ).eq( i ).addClass( 'is-active' );
				modal.$modal.find( '.wpbp-modal-title' ).text( $slides.eq( i ).data( 'title' ) );
				$counter.text( wpbpFormat( data.counter, i + 1, $slides.length ) );
				$back.prop( 'hidden', 0 === i );
				$next.text( i === $slides.length - 1 ? data.finish : data.next );
				// "Show me around" starts the full guided tour from any slide; the last slide has no "Skip tour".
				$skip.prop( 'hidden', i === $slides.length - 1 );
				$around.prop( 'hidden', ! data.around );
			}

			$back.on( 'click', function () {
				show( Math.max( 0, index - 1 ) );
			} );

			$next.on( 'click', function () {
				if ( index < $slides.length - 1 ) {
					show( index + 1 );
					return;
				}
				modal.close();
				if ( $( '#wpbp-onboarding' ).length ) {
					document.getElementById( 'wpbp-onboarding' ).scrollIntoView( { behavior: 'smooth', block: 'start' } );
				} else {
					goAfterSave( saving, data.finishUrl );
				}
			} );

			$skip.on( 'click', modal.close );
			$around.on( 'click', function () {
				modal.close();
				$( document ).trigger( 'wpbp:tour-start', [ 'everything' ] );
			} );

			// However it closes (Skip, ×, Esc, Get started), it isn't shown again.
			modal.onClose( function () {
				if ( wpbpAdmin.showWelcome ) {
					wpbpAdmin.showWelcome = false;
					saving = saveState( 'welcome_seen' );
				}
			} );

			show( 0 );
			$next.trigger( 'focus' );
		}

		$( document ).on( 'click', '[data-wpbp-welcome-open]', openTour );

		$( '#wpbp-onboarding-dismiss' ).on( 'click', function () {
			var $card = $( '#wpbp-onboarding' );
			saveState( 'dismiss' ).done( function () {
				$card.slideUp( 150, function () {
					$card.remove();
				} );
				wpbpToast( wpbpT( 'Guide hidden. You can bring it back in Settings → General.' ), 'info' );
			} ).fail( function ( xhr ) {
				wpbpToast( wpbpXhrMessage( xhr ), 'error' );
			} );
		} );

		$( '#wpbp-onboarding-restart' ).on( 'click', function () {
			var url = $( this ).data( 'url' );
			saveState( 'restart' ).done( function () {
				window.location.href = url;
			} ).fail( function ( xhr ) {
				wpbpToast( wpbpXhrMessage( xhr ), 'error' );
			} );
		} );

		// A guided tour arriving on this page has already passed the welcome.
		if ( wpbpAdmin.showWelcome && template && ! /[?&]wpbp_tour=/.test( window.location.search ) ) {
			openTour();
		}
	}

	/**
	 * WordPress puts every plugin's admin notices under the page header, where
	 * another plugin's message breaks Wrensafe's layout. Notices from other
	 * plugins are gathered into one collapsed bar instead; nothing is hidden
	 * (the bar shows how many there are and opens on click).
	 *
	 * Wrensafe's own notices (class wpbp-notice) and WordPress's own notices
	 * stay where WordPress puts them: update and maintenance messages, the
	 * default-password reminder, recovery mode, plugins or themes that failed
	 * to load or were turned off by an update, and the privacy-policy notice.
	 */
	function isWordPressNotice( notice ) {
		var $notice = $( notice );

		return $notice.is( '.update-nag, .default-password-nag, .policy-text-updated' ) ||
			$notice.find( 'a[href*="action=exit_recovery_mode"], a[href*="plugin_status=paused"], a[href*="plugin_status=inactive"], a[href$="/wp-admin/themes.php"]' ).length > 0;
	}

	function initOtherNotices() {
		var $end = $( '.wpbp-wrap .wp-header-end' ).first();

		if ( ! $end.length ) {
			return;
		}

		var $others = $( '#wpbody-content' ).find( 'div.notice, div.updated, div.error' )
			.not( '.wpbp-notice, .inline, .hidden, .wpbp-other-notices *, .wpbp-modal-overlay *' )
			.filter( function () {
				return ! $( this ).closest( '.wpbp-card, .wpbp-settings-content' ).length && ! isWordPressNotice( this );
			} );

		if ( ! $others.length ) {
			return;
		}

		var $box = $( '<details class="wpbp-other-notices"></details>' );
		var $summary = $( '<summary></summary>' ).appendTo( $box );
		var $list = $( '<div class="wpbp-other-notices-list"></div>' ).appendTo( $box );

		function count() {
			var n = $list.children().filter( function () {
				return 'none' !== this.style.display;
			} ).length;

			if ( ! n ) {
				$box.remove();
				return;
			}
			$summary.text( wpbpFormat( wpbpT( 'Notices from other plugins (%d)' ), n ) );
		}

		$others.appendTo( $list );
		$box.insertAfter( $end );
		count();

		// Dismissing one updates the count (core fades it out first).
		$list.on( 'click', '.notice-dismiss', function () {
			window.setTimeout( count, 400 );
		} );
	}

	/**
	 * Buttons on the Settings tabs that save over AJAX (moved here from
	 * inline <script> blocks). Every request sends the nonce under the
	 * _wpbp_nonce key the handlers verify — several of the old inline scripts
	 * sent it as "nonce", so those saves were always rejected with a 403.
	 */
	function initSettingsActions() {
		var i18n = wpbpAdmin.i18n;

		// The result of a Save Changes (see SettingsPage::render_content()).
		$( '.wpbp-flash' ).each( function () {
			wpbpToast( $( this ).text(), $( this ).data( 'type' ) );
		} );

		if ( /[?&]settings-updated=/.test( window.location.search ) && window.history && window.history.replaceState ) {
			window.history.replaceState( null, '', window.location.href.replace( /([?&])settings-updated=[^&#]*&?/, '$1' ).replace( /[?&](#|$)/, '$1' ) );
		}

		function save( $button, $msg, data, onSuccess ) {
			wpbpBusy( $button, true );

			return $.post( wpbpAdmin.ajaxUrl, $.extend( { _wpbp_nonce: wpbpAdmin.nonce }, data ) )
				.done( function ( res ) {
					var ok = !! ( res && res.success );
					var message = res && res.data && res.data.message;
					wpbpToast( message || ( ok ? i18n.saved : i18n.errorSaving ), ok ? 'success' : 'error' );

					if ( ok && onSuccess ) {
						onSuccess( res );
					}
				} )
				.fail( function ( xhr ) {
					var message = xhr && xhr.responseJSON && xhr.responseJSON.data && xhr.responseJSON.data.message;
					wpbpToast( message || ( xhr && 'string' === typeof xhr.responseText && xhr.responseText.length < 200 ? xhr.responseText : i18n.errorSaving ), 'error' );
				} )
				.always( function () {
					wpbpBusy( $button, false );
				} );
		}

		// Settings → Backup: backup folder quick choices and "Check folder".
		var $dir = $( '#wpbp-backup-dir' );
		var $dirStatus = $( '#wpbp-backup-dir-status' );

		function checkDir() {
			var $check = $( '#wpbp-backup-dir-check' );

			wpbpBusy( $check, true );
			$dirStatus.removeClass( 'is-ok is-error' ).text( wpbpT( 'Checking…' ) );

			$.post( wpbpAdmin.ajaxUrl, { action: 'wpbp_check_backup_dir', _wpbp_nonce: wpbpAdmin.nonce, path: $dir.val() } )
				.done( function ( res ) {
					var data = ( res && res.data ) || {};
					$dirStatus.addClass( data.ok ? 'is-ok' : 'is-error' ).text( data.message || wpbpAdmin.i18n.genericError );
				} )
				.fail( function ( xhr ) {
					$dirStatus.addClass( 'is-error' ).text( wpbpXhrMessage( xhr ) );
				} )
				.always( function () {
					wpbpBusy( $check, false );
				} );
		}

		$( '#wpbp-backup-dir-check' ).on( 'click', checkDir );

		// Settings → Remote storage: show the fields of the chosen storage
		// (rows marked data-wpbp-remote="{type}", for any registered type, or
		// "any" for every type), and test the connection with what's in the form.
		var $remoteType = $( '#wpbp-remote-type' );

		function showRemoteFields() {
			var type = String( $remoteType.val() || '' );

			$( '#wpbp-remote-form [data-wpbp-remote]' ).each( function () {
				// The attribute as written: .data() would turn a key like "123" into a number.
				var kind = String( $( this ).attr( 'data-wpbp-remote' ) );
				$( this ).prop( 'hidden', 'any' === kind ? ! type : kind !== type );
			} );
		}

		if ( $remoteType.length ) {
			$remoteType.on( 'change', showRemoteFields );
			showRemoteFields();
		}

		$( '#wpbp-remote-test' ).on( 'click', function () {
			var $button = $( this );
			var $result = $( '#wpbp-remote-test-result' );
			var data = $( '#wpbp-remote-form' ).find( '[name^="wpbp_settings[remote]"]' ).serializeArray();

			data.push( { name: 'action', value: 'wpbp_remote_test' }, { name: '_wpbp_nonce', value: wpbpAdmin.nonce } );
			wpbpBusy( $button, true );
			$result.removeClass( 'is-success is-error' ).text( wpbpT( 'Connecting…' ) );

			$.post( wpbpAdmin.ajaxUrl, $.param( data ) )
				.done( function ( res ) {
					var ok = !! ( res && res.success );
					$result.addClass( ok ? 'is-success' : 'is-error' ).text( ( res && res.data && res.data.message ) || wpbpAdmin.i18n.genericError );
				} )
				.fail( function ( xhr ) {
					$result.addClass( 'is-error' ).text( wpbpXhrMessage( xhr ) );
				} )
				.always( function () {
					wpbpBusy( $button, false );
				} );
		} );

		$( '[data-wpbp-dir]' ).on( 'click', function () {
			$dir.val( $( this ).data( 'wpbp-dir' ) ).trigger( 'focus' );
			checkDir();
		} );

		$( '#wpbp-clear-restore-lock' ).on( 'click', function () {
			save( $( this ), $( '#wpbp-clear-restore-lock-msg' ), { action: 'wpbp_restore_clear_locks' } );
		} );

		$( '#wpbp-report-settings-save' ).on( 'click', function ( e ) {
			e.preventDefault();
			save( $( this ), $( '#wpbp-report-settings-msg' ), {
				action: 'wpbp_reports_save_settings',
				email_on_complete: $( '#wpbp-report-email-on-complete' ).is( ':checked' ) ? 1 : '',
				email_address: $( '#wpbp-report-email-address' ).val(),
				email_subject: $( '#wpbp-report-email-subject' ).val()
			} );
		} );
	}

	/**
	 * Migration Assistant: runs the (single-request) site scan but presents it
	 * as a live checklist with a progress bar, then shows the readiness score,
	 * recommended method, reason, warnings, and next steps. Previously the page
	 * sent the nonce under the wrong POST key, so the scan 403'd and the
	 * spinner span forever — this uses the standard _wpbp_nonce.
	 */
	function initMigrationAssistant() {
		var $choose = $( '#wpbp-ma-step-choose' );

		if ( ! $choose.length ) {
			return;
		}

		var $progress = $( '#wpbp-ma-progress' );
		var $results = $( '#wpbp-ma-results' );
		var $templates = $( '#wpbp-ma-templates' );
		var $chosen = $( '#wpbp-ma-template-chosen' );
		var $current = $progress.find( '.wpbp-ma-current-step' );
		var $checklist = $progress.find( '.wpbp-ma-checklist' );

		var SCAN_STEPS = [
			wpbpT( 'Checking WordPress & PHP versions' ),
			wpbpT( 'Checking server limits' ),
			wpbpT( 'Checking upload & execution limits' ),
			wpbpT( 'Checking database information' ),
			wpbpT( 'Calculating database size' ),
			wpbpT( 'Scanning uploads folder size' ),
			wpbpT( 'Checking plugins & themes' ),
			wpbpT( 'Checking WooCommerce & Multisite' ),
			wpbpT( 'Checking file permissions' ),
			wpbpT( 'Evaluating migration methods' ),
			wpbpT( 'Generating recommendation' )
		];

		// Same step list as the backup and restore windows (icons drawn by CSS).
		function resetChecklist() {
			$checklist.empty();
			SCAN_STEPS.forEach( function ( label, i ) {
				var $li = $( '<li class="wpbp-verify-check-pending"></li>' ).attr( 'data-i', i );
				$( '<span class="wpbp-verify-check-icon" aria-hidden="true"></span>' ).appendTo( $li );
				$( '<span class="wpbp-verify-check-label"></span>' ).text( label ).appendTo( $li );
				$checklist.append( $li );
			} );
		}

		function markStep( i, status ) {
			$checklist.find( 'li[data-i="' + i + '"]' ).attr( 'class', 'done' === status ? 'wpbp-verify-check-passed' : 'wpbp-verify-check-running' );
		}

		var scanResult = null;
		var revealDone = false;

		function maybeRenderResults() {
			if ( revealDone && scanResult ) {
				renderResults( scanResult );
			}
		}

		function renderResults( data ) {
			var rec = data.recommend || {};
			$progress.prop( 'hidden', true );

			var score = 'undefined' === typeof rec.score ? 0 : parseInt( rec.score, 10 );
			$( '#wpbp-ma-score-value' ).text( score );

			// Colour-coded readiness ring + label.
			var ringColor = score >= 85 ? '#00a32a' : ( score >= 60 ? '#dba617' : '#d63638' );
			var readiness = score >= 85 ? wpbpT( 'Excellent' ) : ( score >= 60 ? wpbpT( 'Good' ) : ( score >= 40 ? wpbpT( 'Fair' ) : wpbpT( 'Needs attention' ) ) );
			$( '#wpbp-ma-score-ring' ).css( 'background', 'conic-gradient(' + ringColor + ' ' + ( score * 3.6 ) + 'deg, #e6e7e9 0deg)' );
			$( '#wpbp-ma-readiness-label' ).text( wpbpFormat( wpbpT( '%s migration readiness' ), readiness ) );

			$( '#wpbp-ma-method-label' ).text( rec.method_label || '' );
			$( '#wpbp-ma-reason' ).text( rec.reason || '' );
			setLastScannedMA( data.scanned_at );

			// Key facts from the scan.
			var scan = data.scan || {};
			var $facts = $( '#wpbp-ma-facts' ).empty();
			[
				[ wpbpT( 'PHP' ), scan.php_version ],
				[ wpbpT( 'WordPress' ), scan.wp_version ],
				[ wpbpT( 'Database' ), scan.db_size_bytes ? formatBytes( scan.db_size_bytes ) : '' ],
				[ wpbpT( 'Uploads' ), scan.upload_size_bytes ? ( scan.uploads_partial ? wpbpFormat( wpbpT( 'at least %s' ), formatBytes( scan.upload_size_bytes ) ) : formatBytes( scan.upload_size_bytes ) ) : '' ],
				[ wpbpT( 'Free disk space' ), scan.disk_free_bytes ? formatBytes( scan.disk_free_bytes ) : '' ],
				[ wpbpT( 'HTTPS' ), 'undefined' === typeof scan.ssl_enabled ? '' : ( scan.ssl_enabled ? wpbpT( 'On' ) : wpbpT( 'Off' ) ) ]
			].forEach( function ( fact ) {
				if ( fact[ 1 ] ) {
					$( '<div class="wpbp-ma-fact"></div>' )
						.append( $( '<dt></dt>' ).text( fact[ 0 ] ), $( '<dd></dd>' ).text( fact[ 1 ] ) )
						.appendTo( $facts );
				}
			} );
			$facts.prop( 'hidden', ! $facts.children().length );

			// Warnings, or a "nothing to fix" state so the two cards stay side by side.
			var $warnings = $( '#wpbp-ma-warnings' );
			var $wlist = $( '#wpbp-ma-warnings-list' ).empty();
			var hasWarnings = !! ( rec.warnings && rec.warnings.length );
			( rec.warnings || [] ).forEach( function ( w ) {
				$( '<li></li>' ).text( w ).appendTo( $wlist );
			} );
			$warnings.find( '.wpbp-ma-has-warnings' ).prop( 'hidden', ! hasWarnings );
			$warnings.find( '.wpbp-ma-no-warnings' ).prop( 'hidden', hasWarnings );
			$wlist.prop( 'hidden', ! hasWarnings );

			// Next steps: done, up next, still to do. Two columns read top to bottom.
			var steps = rec.steps || [];
			var nextIndex = -1;
			var doneCount = 0;
			var $steps = $( '#wpbp-ma-steps-list' ).empty();
			steps.forEach( function ( s, i ) {
				if ( s.done ) {
					doneCount++;
				} else if ( -1 === nextIndex ) {
					nextIndex = i;
				}
			} );
			$steps.css( '--wpbp-ma-step-rows', Math.ceil( steps.length / 2 ) );
			steps.forEach( function ( s, i ) {
				var $li = $( '<li></li>' ).toggleClass( 'is-done', !! s.done ).toggleClass( 'is-next', i === nextIndex );
				$( '<span class="wpbp-ma-step-num" aria-hidden="true"></span>' ).text( i + 1 ).appendTo( $li );
				$( '<span class="wpbp-ma-step-label"></span>' ).text( s.label ).appendTo( $li );
				if ( s.done ) {
					$( '<span class="screen-reader-text"></span>' ).text( wpbpT( '(done)' ) ).appendTo( $li );
				}
				if ( i === nextIndex ) {
					$( '<span class="wpbp-pill is-info wpbp-ma-step-next"></span>' ).text( wpbpT( 'Up next' ) ).appendTo( $li );
				}
				$steps.append( $li );
			} );
			$( '#wpbp-ma-steps-progress' ).text( wpbpFormat( wpbpT( '%1$d of %2$d done' ), doneCount, steps.length ) );

			$results.prop( 'hidden', false );
		}

		$( '#wpbp-ma-start-scan' ).on( 'click', function () {
			scanResult = null;
			revealDone = false;
			$choose.prop( 'hidden', true );
			$results.prop( 'hidden', true );
			$templates.prop( 'hidden', true );
			$progress.prop( 'hidden', false );
			wpbpSetProgress( $progress, 0 );
			resetChecklist();

			// Cosmetic staged reveal of the (real, already-running) checks.
			var i = 0;
			( function revealNext() {
				if ( i > 0 ) {
					markStep( i - 1, 'done' );
				}
				if ( i >= SCAN_STEPS.length ) {
					revealDone = true;
					wpbpSetProgress( $progress, 100 );
					$current.text( wpbpT( 'Finalizing…' ) );
					maybeRenderResults();
					return;
				}
				markStep( i, 'running' );
				$current.text( SCAN_STEPS[ i ] + '…' );
				wpbpSetProgress( $progress, Math.round( ( ( i + 1 ) / SCAN_STEPS.length ) * 95 ) );
				i++;
				window.setTimeout( revealNext, 220 );
			}() );

			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_migration_assistant_scan',
				_wpbp_nonce: wpbpAdmin.nonce
			} ).done( function ( response ) {
				if ( ! response.success ) {
					$progress.prop( 'hidden', true );
					$choose.prop( 'hidden', false );
					wpbpToast( ( response.data && response.data.message ) || wpbpAdmin.i18n.genericError, 'error' );
					return;
				}
				scanResult = response.data;
				maybeRenderResults();
			} ).fail( function ( xhr ) {
				$progress.prop( 'hidden', true );
				$choose.prop( 'hidden', false );
				wpbpToast( wpbpXhrMessage( xhr ), 'error' );
			} );
		} );

		function setLastScannedMA( ts ) {

			if ( ! ts ) { $( '#wpbp-ma-last-scanned' ).text( '' ); return; }

			$( '#wpbp-ma-last-scanned' ).text( wpbpFormat( wpbpT( 'Last scanned: %s' ), new Date( ts * 1000 ).toLocaleString( undefined, { dateStyle: 'medium', timeStyle: 'short' } ) ) );

		}


		if ( window.wpbpMaLatest && window.wpbpMaLatest.recommend ) {

			$choose.prop( 'hidden', true );

			renderResults( window.wpbpMaLatest );

		}


		$( '#wpbp-ma-rescan' ).on( 'click', function () {
			$( '#wpbp-ma-start-scan' ).trigger( 'click' );
		} );

		$( '#wpbp-ma-start-backup' ).on( 'click', function () {
			window.location.href = wpbpAdmin.createBackupUrl;
		} );

		// Templates open from the first screen or from the scan results;
		// Back returns to whichever one it came from.
		var $templatesFrom = $choose;

		$( '#wpbp-ma-choose-template, #wpbp-ma-results-templates' ).on( 'click', function () {
			$templatesFrom = $results.prop( 'hidden' ) ? $choose : $results;
			$templatesFrom.prop( 'hidden', true );
			$templates.prop( 'hidden', false );
		} );

		$( '#wpbp-ma-back-from-templates' ).on( 'click', function () {
			$templates.prop( 'hidden', true );
			$templatesFrom.prop( 'hidden', false );
		} );

		$templates.on( 'click', '.wpbp-template-card', function () {
			var $card = $( this );

			// One backup per click: ignore clicks while one is starting.
			if ( $templates.find( '.wpbp-template-card.is-selected' ).length ) {
				return;
			}

			$card.addClass( 'is-selected' );

			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_backup_start',
				_wpbp_nonce: wpbpAdmin.nonce,
				backup_type: $card.data( 'type' ),
				note: $card.data( 'note' )
			} ).done( function ( response ) {
				if ( ! response.success ) {
					$card.removeClass( 'is-selected' );
					wpbpToast( ( response.data && response.data.message ) || wpbpAdmin.i18n.genericError, 'error' );
					return;
				}
				$templates.prop( 'hidden', true );
				$chosen.prop( 'hidden', false );
				window.setTimeout( function () {
					window.location.href = wpbpAdmin.createBackupUrl + '&wpbp_job=' + encodeURIComponent( response.data.id ) + '&wpbp_type=' + encodeURIComponent( $card.data( 'type' ) );
				}, 1000 );
			} ).fail( function ( xhr ) {
				$card.removeClass( 'is-selected' );
				wpbpToast( wpbpXhrMessage( xhr ), 'error' );
			} );
		} );
	}

	/**
	 * Update the Backup Browser count badges (admin submenu + page header)
	 * without a reload. Pass the fresh completed-backup count from a server
	 * response, or a delta ('+1') after a backup completes client-side.
	 */
	function wpbpUpdateBackupCount( value ) {
		var $menuBadge = $( '#adminmenu .wpbp-menu-badge' );
		var $pageBadge = $( '#wpbp-backup-count-badge' );
		var count;

		if ( '+1' === value ) {
			count = ( parseInt( $menuBadge.first().text(), 10 ) || parseInt( $pageBadge.text(), 10 ) || 0 ) + 1;
		} else {
			count = parseInt( value, 10 );
		}

		if ( isNaN( count ) || count < 0 ) {
			return;
		}

		// If the page loaded with zero backups, the menu badge span doesn't
		// exist yet — create it (same structure AdminMenu renders) on the
		// Backup Browser submenu link.
		if ( ! $menuBadge.length && count > 0 ) {
			var $link = $( '#adminmenu a[href$="page=wrensafe-browser"]' );
			if ( $link.length ) {
				$menuBadge = $( '<span class="wpbp-menu-badge"></span>' );
				$link.append( ' ' ).append( $menuBadge );
			}
		}

		$menuBadge.text( count ).toggleClass( 'wpbp-is-hidden', 0 === count );
		$pageBadge.text( count );
	}

	/**
	 * Fill %s / %1$s placeholders in a translated string.
	 */
	/**
	 * Translated interface text (wpbpAdmin.i18n.js, keyed by the English
	 * text — see Admin\\Assets). Falls back to the English text.
	 */
	function wpbpT( text ) {
		var map = ( window.wpbpAdmin && wpbpAdmin.i18n && wpbpAdmin.i18n.js ) || {};

		return map[ text ] || text;
	}

	/**
	 * Jobs this page runs step by step (a backup, a restore, a transfer…) stop when the page is left or reloaded:
	 * while one runs, the browser asks first. Browsers show their own wording.
	 */
	var wpbpRunningJobs = {};

	function wpbpKeepPageOpen( key, running ) {
		if ( running ) {
			wpbpRunningJobs[ key ] = true;
		} else {
			delete wpbpRunningJobs[ key ];
		}
	}

	$( window ).on( 'beforeunload.wpbprunning', function ( e ) {
		if ( Object.keys( wpbpRunningJobs ).length ) {
			e.preventDefault();
			e.returnValue = wpbpT( 'Wrensafe is still working. If you leave this page, it stops.' );
			return e.returnValue;
		}
	} );

	/**
	 * The reason a failed request gives (wp_send_json_error() with a 4xx/5xx
	 * status still carries { data: { message } }), else the generic error.
	 */
	/** wpbpT() for text placed inside an HTML string. */
	function wpbpTHtml( text ) {
		return $( '<div>' ).text( wpbpT( text ) ).html();
	}

	function wpbpXhrMessage( xhr ) {
		var data = xhr && xhr.responseJSON && xhr.responseJSON.data;
		var status = xhr ? parseInt( xhr.status, 10 ) || 0 : -1;

		if ( data && data.message ) {
			return data.message;
		}

		// No reason from Wrensafe: say what kind of answer it was, and what to do.
		if ( 0 === status ) {
			return wpbpT( 'The connection to the server was lost. Check your internet connection and try again.' );
		}
		if ( 403 === status ) {
			return wpbpT( 'The server refused the request (403). A security plugin or the host’s firewall may have blocked it: try again, and if it happens again, check its log.' );
		}
		if ( 413 === status ) {
			return wpbpT( 'The request was too large for the server (413). Ask your host to raise the upload size limit.' );
		}
		if ( status >= 500 && status < 600 && 501 !== status ) {
			return ( 500 === status ? wpbpT( 'The server hit an error (500). Try again; if it happens again, Activity Logs or the server’s error log has the reason.' ) : wpbpFormat( wpbpT( 'The server didn’t answer in time (%s). Try again in a moment.' ), status ) );
		}

		return wpbpAdmin.i18n.genericError;
	}

	function wpbpFormat( template ) {
		var args = Array.prototype.slice.call( arguments, 1 );
		var next = 0;

		return String( template || '' ).replace( /%(?:(\d+)\$)?[sd]/g, function ( match, position ) {
			var value = position ? args[ parseInt( position, 10 ) - 1 ] : args[ next++ ];
			return undefined === value ? '' : String( value );
		} );
	}

	/**
	 * A finished backup that left out files the server doesn't let the site read (job.result.unreadable_files,
	 * since 1.3.2): a warning callout naming them, or null when there were none.
	 */
	function wpbpBackupSkippedCallout( result ) {
		var count = parseInt( result && result.unreadable_files, 10 ) || 0;

		if ( count <= 0 ) {
			return null;
		}

		var names = ( ( result && result.unreadable_names ) || [] ).slice( 0, 3 );
		var list = names.join( ', ' ) + ( count > names.length ? ' ' + wpbpFormat( wpbpT( 'and %s more' ), wpbpNumber( count - names.length ) ) : '' );
		var $callout = $( '<div class="wpbp-callout is-warning wpbp-backup-skipped" role="status"></div>' );
		var $body = $( '<div class="wpbp-callout-body"></div>' );

		$callout.append( '<span class="dashicons dashicons-warning" aria-hidden="true"></span>', $body );
		$( '<p class="wpbp-callout-title"></p>' )
			.text( 1 === count ? wpbpT( 'One file isn’t in this backup' ) : wpbpFormat( wpbpT( '%s files aren’t in this backup' ), wpbpNumber( count ) ) )
			.appendTo( $body );
		$( '<p></p>' )
			.text( wpbpFormat( 1 === count
				? wpbpT( 'The server doesn’t let this site open %s. Everything else is in the backup. If you need this file, ask your host to make it readable.' )
				: wpbpT( 'The server doesn’t let this site open %s. Everything else is in the backup. If you need these files, ask your host to make them readable.' ), list ) )
			.appendTo( $body );
		$( '<p></p>' ).append( $( '<a></a>' ).attr( 'href', wpbpAdmin.logsUrl || '#' ).text( wpbpT( 'See the details in Activity Logs' ) ) ).appendTo( $body );

		return $callout;
	}

	function wpbpNumber( value ) {
		var number = parseInt( value, 10 ) || 0;
		try {
			return number.toLocaleString();
		} catch ( e ) { // eslint-disable-line no-unused-vars
			return String( number );
		}
	}

	function wpbpTypeLabel( type ) {
		var labels = ( wpbpAdmin.i18n && wpbpAdmin.i18n.typeLabels ) || {};
		return labels[ type ] || ( type ? type.charAt( 0 ).toUpperCase() + type.slice( 1 ) : '' );
	}

	function wpbpDateTime( iso ) {
		var date = iso ? new Date( iso ) : null;
		if ( ! date || isNaN( date.getTime() ) ) {
			return '';
		}
		try {
			return date.toLocaleString( undefined, { dateStyle: 'medium', timeStyle: 'short' } );
		} catch ( e ) { // eslint-disable-line no-unused-vars
			return date.toLocaleString();
		}
	}

	function wpbpRelativeTime( iso ) {
		var date = iso ? new Date( iso ) : null;
		if ( ! date || isNaN( date.getTime() ) || ! window.Intl || ! Intl.RelativeTimeFormat ) {
			return '';
		}
		var seconds = ( date.getTime() - Date.now() ) / 1000;
		var units = [ [ 'year', 31536000 ], [ 'month', 2592000 ], [ 'week', 604800 ], [ 'day', 86400 ], [ 'hour', 3600 ], [ 'minute', 60 ] ];
		var formatter = new Intl.RelativeTimeFormat( undefined, { numeric: 'auto' } );
		for ( var i = 0; i < units.length; i++ ) {
			if ( Math.abs( seconds ) >= units[ i ][ 1 ] ) {
				return formatter.format( Math.round( seconds / units[ i ][ 1 ] ), units[ i ][ 0 ] );
			}
		}
		return formatter.format( 0, 'minute' );
	}

	/** "about 3 min left" style estimate. */
	function wpbpDuration( seconds ) {
		var i18n = wpbpAdmin.i18n || {};
		seconds = Math.max( 0, Math.round( seconds ) );
		if ( seconds < 60 ) {
			return wpbpFormat( i18n.secondsLeft, Math.max( 1, seconds ) );
		}
		if ( seconds < 3600 ) {
			return wpbpFormat( i18n.minutesLeft, Math.round( seconds / 60 ) );
		}
		return wpbpFormat( i18n.hoursLeft, ( seconds / 3600 ).toFixed( 1 ) );
	}

	function wpbpEnvLine( wp, php, prefix ) {
		var i18n = wpbpAdmin.i18n || {};
		return [
			wp ? wpbpFormat( i18n.envWp, wp ) : '',
			php ? wpbpFormat( i18n.envPhp, String( php ).split( '-' )[ 0 ] ) : '',
			prefix ? wpbpFormat( i18n.envPrefix, prefix ) : ''
		].filter( Boolean ).join( ' · ' );
	}

	/**
	 * Whether version a is newer than b, comparing the first `parts`
	 * numeric segments (default: all).
	 */
	function wpbpVersionNewer( a, b, parts ) {
		if ( ! a || ! b ) {
			return false;
		}
		var x = String( a ).split( /[.-]/ ).map( function ( n ) { return parseInt( n, 10 ) || 0; } );
		var y = String( b ).split( /[.-]/ ).map( function ( n ) { return parseInt( n, 10 ) || 0; } );
		var length = parts || Math.max( x.length, y.length );
		for ( var i = 0; i < length; i++ ) {
			if ( ( x[ i ] || 0 ) !== ( y[ i ] || 0 ) ) {
				return ( x[ i ] || 0 ) > ( y[ i ] || 0 );
			}
		}
		return false;
	}

	function formatBytes( bytes ) {
		var units = [ 'B', 'KB', 'MB', 'GB', 'TB' ];
		var size = parseInt( bytes, 10 ) || 0;
		var unitIndex = 0;

		while ( size >= 1024 && unitIndex < units.length - 1 ) {
			size /= 1024;
			unitIndex++;
		}

		return size.toFixed( unitIndex === 0 ? 0 : 1 ) + ' ' + units[ unitIndex ];
	}

	// =====================================================================
	// Shared modal + verify runner (used by Backup Browser and
	// Import / Restore so verify behaves identically in both places).
	// =====================================================================

	var WPBP_VERIFY_ICONS = {
		passed: '✅', failed: '❌', warning: '⚠', running: '↻', pending: '⏳', skipped: '➖'
	};

	function wpbpVerifyIcon( status ) {
		return WPBP_VERIFY_ICONS[ status ] || WPBP_VERIFY_ICONS.pending;
	}

	/**
	 * Build a Wrensafe modal. options:
	 *   title, dismissable (default true).
	 *
	 * Dismissability is dynamic: while a progress modal is actively running it
	 * is locked (the × is hidden and ESC / outside-click do nothing), and once
	 * the job reaches a terminal state the caller calls setDismissable(true) so
	 * the user can close it (Part E). Returns
	 * { $overlay, $modal, $body, $footer, close, setDismissable, isDismissable }.
	 */
	/* ------------------------------------------------------------------
	 * UX kit: toasts, styled confirmations and busy buttons (replaces the
	 * browser's alert()/confirm() boxes everywhere in the plugin).
	 * ------------------------------------------------------------------ */

	var wpbpIcons = ( window.wpbpAdmin && wpbpAdmin.icons ) || {};

	// Shared with add-ons so every screen gives the
	// same feedback.
	window.wpbpToast = function ( message, type ) {
		return wpbpToast( message, type );
	};
	window.wpbpConfirm = function ( opts ) {
		return wpbpConfirm( opts );
	};

	// Helpers shared with add-ons, so their screens behave like the rest.
	window.wpbpUI = {
		toast: function () {
			return wpbpToast.apply( null, arguments );
		},
		toastResponse: function () {
			return wpbpToastResponse.apply( null, arguments );
		},
		confirm: function () {
			return wpbpConfirm.apply( null, arguments );
		},
		confirmed: function () {
			return wpbpConfirmed.apply( null, arguments );
		},
		busy: function () {
			return wpbpBusy.apply( null, arguments );
		},
		modal: function () {
			return wpbpModal.apply( null, arguments );
		},
		formatBytes: function () {
			return formatBytes.apply( null, arguments );
		},
		importResponse: null // Set by the Import / Restore page.
	};

	function wpbpIcon( name ) {
		return wpbpIcons[ name ] || '';
	}

	/**
	 * Non-blocking notification in the corner of the screen. Errors stay
	 * until dismissed; everything else fades out on its own.
	 *
	 * @param {string} message Plain text (never HTML).
	 * @param {string} type    success | error | warning | info.
	 */
	function wpbpToast( message, type ) {
		type = type || 'info';

		if ( ! message ) {
			return;
		}

		var $region = $( '#wpbp-toasts' );
		if ( ! $region.length ) {
			$region = $( '<div id="wpbp-toasts" class="wpbp-toasts" aria-live="polite" aria-atomic="false"></div>' ).appendTo( 'body' );
		}

		var icon = { success: 'check-circle', error: 'alert', warning: 'alert', info: 'info' }[ type ] || 'info';
		var $toast = $( '<div class="wpbp-toast" role="status"></div>' ).addClass( 'is-' + type );
		if ( 'error' === type ) {
			$toast.attr( 'role', 'alert' );
		}
		$toast.append( $( '<span class="wpbp-toast-icon"></span>' ).html( wpbpIcon( icon ) ) );
		$toast.append( $( '<p class="wpbp-toast-text"></p>' ).text( String( message ) ) );
		var $close = $( '<button type="button" class="wpbp-toast-close"></button>' )
			.attr( 'aria-label', ( wpbpAdmin.i18n && wpbpAdmin.i18n.dismiss ) || 'Dismiss' )
			.html( wpbpIcon( 'x' ) );
		$toast.append( $close );
		$region.append( $toast );

		function dismiss() {
			$toast.addClass( 'is-leaving' );
			window.setTimeout( function () {
				$toast.remove();
			}, 200 );
		}

		$close.on( 'click', dismiss );

		if ( 'error' !== type ) {
			window.setTimeout( dismiss, 'warning' === type ? 7000 : 4500 );
		}

		return dismiss;
	}

	/**
	 * Show the outcome of an AJAX call as a toast: the server's message when
	 * there is one, otherwise a generic success/error line.
	 */
	function wpbpToastResponse( response, successFallback ) {
		var ok = !! ( response && response.success );
		var message = response && response.data && response.data.message;

		wpbpToast( message || ( ok ? ( successFallback || wpbpAdmin.i18n.saved ) : wpbpAdmin.i18n.genericError ), ok ? 'success' : 'error' );
	}

	/**
	 * Styled confirmation dialog. Resolves when the user confirms; rejects
	 * on cancel, Esc or a click outside.
	 *
	 * @param {Object} opts { title, message, confirmLabel, cancelLabel, danger }
	 */
	function wpbpConfirm( opts ) {
		opts = 'string' === typeof opts ? { message: opts } : ( opts || {} );
		var deferred = $.Deferred();
		var i18n = wpbpAdmin.i18n || {};
		var modal = wpbpModal( { title: opts.title || i18n.confirmTitle || 'Are you sure?', dismissable: true } );

		modal.$modal.addClass( 'wpbp-confirm-modal' + ( opts.danger ? ' is-danger' : '' ) );
		modal.$body.append(
			$( '<div class="wpbp-confirm-body"></div>' )
				.append( $( '<span class="wpbp-confirm-icon"></span>' ).html( wpbpIcon( opts.danger ? 'alert' : 'info' ) ) )
				.append( $( '<p></p>' ).text( opts.message || '' ) )
		);

		var $cancel = $( '<button type="button" class="button"></button>' ).text( opts.cancelLabel || i18n.cancel || 'Cancel' );
		var $ok = $( '<button type="button" class="button button-primary"></button>' )
			.toggleClass( 'is-danger', !! opts.danger )
			.text( opts.confirmLabel || i18n.confirm || 'Confirm' );
		modal.$footer.append( $cancel, $ok );

		var settled = false;
		modal.onClose( function () {
			// Esc, ×, a click outside, or Cancel.
			if ( ! settled ) {
				settled = true;
				deferred.reject();
			}
		} );

		$cancel.on( 'click', function () {
			modal.close();
		} );
		$ok.on( 'click', function () {
			settled = true;
			modal.close();
			deferred.resolve();
		} );

		window.setTimeout( function () {
			( opts.danger ? $cancel : $ok ).trigger( 'focus' );
		}, 30 );

		return deferred.promise();
	}

	/**
	 * Drop-in for `if ( ! window.confirm( msg ) ) return;` inside an event
	 * handler: the first call opens the styled dialog and returns false;
	 * after the user confirms, the original element is clicked (or the form
	 * submitted) again and this returns true so the handler continues.
	 */
	function wpbpConfirmed( el, opts ) {
		var $el = $( el );

		if ( $el.data( 'wpbpConfirmed' ) ) {
			$el.removeData( 'wpbpConfirmed' );
			return true;
		}

		wpbpConfirm( opts ).then( function () {
			$el.data( 'wpbpConfirmed', true );

			if ( 'FORM' === el.tagName ) {
				if ( 'function' === typeof el.requestSubmit ) {
					el.requestSubmit();
				} else {
					$el.trigger( 'submit' );
				}
			} else {
				el.click();
			}
		} );

		return false;
	}

	/**
	 * Busy state for a button while its request runs: disabled, spinner,
	 * aria-busy; restores the original label afterwards.
	 */
	function wpbpBusy( $button, busy, label ) {
		$button = $( $button );

		if ( ! $button.length ) {
			return;
		}

		if ( busy ) {
			if ( ! $button.data( 'wpbpLabel' ) ) {
				$button.data( 'wpbpLabel', $button.html() );
			}
			$button.prop( 'disabled', true ).attr( 'aria-busy', 'true' ).addClass( 'is-busy' );
			if ( label ) {
				$button.empty().append( '<span class="wpbp-spinner" aria-hidden="true"></span>' ).append( document.createTextNode( label ) );
			} else {
				$button.prepend( '<span class="wpbp-spinner" aria-hidden="true"></span>' );
			}
			return;
		}

		if ( $button.data( 'wpbpLabel' ) ) {
			$button.html( $button.data( 'wpbpLabel' ) ).removeData( 'wpbpLabel' );
		}
		$button.prop( 'disabled', false ).removeAttr( 'aria-busy' ).removeClass( 'is-busy' );
	}

	/**
	 * Retry a step request after a transient failure (dropped connection,
	 * proxy timeout, 5xx) with exponential back-off. The server keeps the
	 * job's state, so re-sending the same step is safe; after a few attempts
	 * giveUp() reports the failure.
	 */
	function wpbpRetryLater( state, retry, giveUp, onWait ) {
		state.failures = ( state.failures || 0 ) + 1;

		if ( state.failures > 5 ) {
			state.failures = 0;
			return giveUp();
		}

		var delay = Math.min( 20, Math.pow( 2, state.failures ) );

		if ( onWait ) {
			onWait( delay, state.failures );
		}

		window.setTimeout( retry, delay * 1000 );
	}

	function wpbpModal( options ) {
		options = options || {};
		var dismissable = false !== options.dismissable;

		var $overlay = $( '<div class="wpbp-modal-overlay"></div>' );
		var $modal = $( '<div class="wpbp-modal" role="dialog" aria-modal="true"></div>' );
		var $header = $( '<div class="wpbp-modal-header"></div>' );
		var titleId = 'wpbp-modal-title-' + Math.random().toString( 36 ).slice( 2 );
		$( '<h2 class="wpbp-modal-title"></h2>' ).attr( 'id', titleId ).text( options.title || '' ).appendTo( $header );
		$modal.attr( { 'aria-labelledby': titleId, tabindex: '-1' } );
		var previousFocus = document.activeElement;

		// The × is always created so it can be revealed later, but it is hidden
		// (and inert) whenever the modal is locked.
		var $close = $( '<button type="button" class="wpbp-modal-close" aria-label="' + wpbpTHtml( 'Close' ) + '">&times;</button>' );
		$header.append( $close );

		var $body = $( '<div class="wpbp-modal-body"></div>' );
		var $footer = $( '<div class="wpbp-modal-footer"></div>' );
		$modal.append( $header, $body, $footer );
		$overlay.append( $modal );
		$( 'body' ).append( $overlay ).addClass( 'wpbp-modal-open' );

		var cid = '_' + Math.random().toString( 36 ).slice( 2 );
		var closeCallbacks = [];

		function close() {
			closeCallbacks.splice( 0 ).forEach( function ( callback ) {
				callback();
			} );
			$overlay.remove();
			// The page behind scrolls again once no Wrensafe window is open.
			if ( ! $( '.wpbp-modal-overlay' ).length ) {
				$( 'body' ).removeClass( 'wpbp-modal-open' );
			}
			$( document ).off( 'keydown.wpbpModal' + cid );
			if ( previousFocus && 'function' === typeof previousFocus.focus && document.body.contains( previousFocus ) ) {
				previousFocus.focus();
			}
		}

		function focusables() {
			return $modal.find( 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])' ).filter( ':visible' );
		}

		function applyDismissState() {
			$close.toggleClass( 'wpbp-is-hidden', ! dismissable );
		}

		function setDismissable( value ) {
			dismissable = !! value;
			applyDismissState();
		}

		applyDismissState();

		$close.on( 'click', function () {
			if ( dismissable ) {
				close();
			}
		} );
		$overlay.on( 'click', function ( e ) {
			if ( dismissable && e.target === $overlay[ 0 ] ) {
				close();
			}
		} );
		$( document ).on( 'keydown.wpbpModal' + cid, function ( e ) {
			// Only the window on top answers keys: Escape closes it alone, and Tab stays in it.
			if ( $overlay[ 0 ] !== $( '.wpbp-modal-overlay' ).last()[ 0 ] ) {
				return;
			}

			if ( dismissable && 27 === e.keyCode ) {
				close();
				return;
			}

			// Keep Tab / Shift+Tab inside the dialog.
			if ( 9 === e.keyCode ) {
				var $items = focusables();
				// Focus dropped out of the window (the button it was on was removed or disabled): back in first.
				if ( document.activeElement !== $modal[ 0 ] && ! $.contains( $modal[ 0 ], document.activeElement ) ) {
					e.preventDefault();
					( $items.length ? $items[ 0 ] : $modal[ 0 ] ).focus();
					return;
				}
				if ( ! $items.length ) {
					e.preventDefault();
					$modal.trigger( 'focus' );
					return;
				}
				var first = $items[ 0 ];
				var last = $items[ $items.length - 1 ];
				if ( e.shiftKey && ( document.activeElement === first || document.activeElement === $modal[ 0 ] ) ) {
					e.preventDefault();
					last.focus();
				} else if ( ! e.shiftKey && document.activeElement === last ) {
					e.preventDefault();
					first.focus();
				}
			}
		} );

		// Initial focus: the dialog itself (content is often added right after).
		window.setTimeout( function () {
			if ( ! $.contains( $modal[ 0 ], document.activeElement ) ) {
				$modal.trigger( 'focus' );
			}
		}, 0 );

		return {
			onClose: function ( callback ) {
				closeCallbacks.push( callback );
			},
			$overlay: $overlay,
			$modal: $modal,
			$body: $body,
			$footer: $footer,
			close: close,
			setDismissable: setDismissable,
			isDismissable: function () { return dismissable; },
			// After a button with the keyboard focus was removed or disabled: focus $to (or the window itself), so
			// the focus never ends up behind the window.
			keepFocus: function ( $to ) {
				var active = document.activeElement;

				// On a control in the window that still works: it stays there.
				if ( active !== $modal[ 0 ] && $.contains( $modal[ 0 ], active ) && ! $( active ).is( ':disabled' ) ) {
					return;
				}

				if ( $to && $to.length ) {
					$to.trigger( 'focus' );
				} else if ( active !== $modal[ 0 ] ) {
					$modal.trigger( 'focus' );
				}
			}
		};
	}

	/**
	 * Markup for a progress bar that always shows a numeric percentage label
	 * (Part F). Pair with wpbpSetProgress() to update both the fill and label.
	 */
	function wpbpProgressMarkup() {
		return '<div class="wpbp-progress">' +
			'<div class="wpbp-progress-bar"><div class="wpbp-progress-bar-fill" style="width:0%"></div></div>' +
			'<span class="wpbp-progress-percent">0%</span>' +
			'</div>';
	}

	/**
	 * Update every progress bar inside $scope: clamp the percentage to 0–100,
	 * set the fill width, and write the numeric label so no bar is ever a blank
	 * grey track (Part F). If a .wpbp-progress-percent label is missing (older
	 * server-rendered markup) one is created next to the bar.
	 */
	function wpbpSetProgress( $scope, pct ) {
		pct = Math.max( 0, Math.min( 100, parseInt( pct, 10 ) || 0 ) );

		$scope.find( '.wpbp-progress-bar' ).each( function () {
			var $bar = $( this );
			$bar.attr( { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct } );
			// A name for screen readers: the window's title, or the status line beside the bar.
			if ( ! $bar.attr( 'aria-label' ) && ! $bar.attr( 'aria-labelledby' ) ) {
				var named = $bar.closest( '[role="dialog"]' ).attr( 'aria-labelledby' );
				var $status = $bar.closest( '.wpbp-card, .wpbp-backup-progress' ).find( '.wpbp-progress-status' ).first();
				if ( ! named && $status.length ) {
					named = $status.attr( 'id' ) || 'wpbp-progress-name-' + Math.random().toString( 36 ).slice( 2, 10 );
					$status.attr( 'id', named );
				}
				if ( named ) {
					$bar.attr( 'aria-labelledby', named );
				}
			}
			$bar.find( '.wpbp-progress-bar-fill' ).css( 'width', pct + '%' );

			var $label = $bar.parent().find( '.wpbp-progress-percent' );
			if ( ! $label.length ) {
				$label = $( '<span class="wpbp-progress-percent"></span>' );
				$bar.after( $label );
			}
			$label.text( pct + '%' );
		} );
	}

	function wpbpRenderVerifyChecklist( $scope, state ) {
		var $list = $scope.find( '.wpbp-verify-checklist' ).empty();
		var checks = state.checks || {};
		Object.keys( checks ).forEach( function ( key ) {
			var check = checks[ key ];
			var $li = $( '<li></li>' ).addClass( 'wpbp-verify-check-' + check.status );
			$( '<span class="wpbp-verify-check-icon"></span>' ).text( wpbpVerifyIcon( check.status ) ).appendTo( $li );
			$( '<span class="wpbp-verify-check-label"></span>' ).text( check.label ).appendTo( $li );
			$( '<span class="wpbp-verify-check-message"></span>' ).text( check.message || '' ).appendTo( $li );
			$list.append( $li );
		} );
	}

	function wpbpRenderVerifySummary( $scope, state ) {
		var $summary = $scope.find( '.wpbp-verify-summary' );
		var s = state.summary || {};
		var result = state.result || state.status;
		var cls = 'failed' === result ? 'is-failed' : ( 'warning' === result ? 'is-warning' : 'is-passed' );
		var state3 = 'failed' === result ? 'failed' : ( 'warning' === result ? 'warning' : 'passed' );
		var heading = 'failed' === result
			? wpbpT( 'Backup verification failed' )
			: ( 'warning' === result ? wpbpT( 'Backup verification completed with warnings' ) : wpbpT( 'Backup verification passed' ) );

		var $box = $summary.removeClass( 'is-passed is-failed is-warning wpbp-is-hidden' ).addClass( cls ).empty();
		// Same status icon as the step list (drawn by CSS, not an emoji).
		$( '<h4 class="wpbp-verify-summary-title"></h4>' )
			.addClass( 'wpbp-verify-check-' + state3 )
			.append( $( '<span class="wpbp-verify-check-icon" aria-hidden="true"></span>' ), $( '<span></span>' ).text( heading ) )
			.appendTo( $box );

		var $ul = $( '<ul></ul>' );
		[
			[ wpbpT( 'Total checks' ), s.total_checks ],
			[ wpbpT( 'Passed' ), s.passed_checks ],
			[ wpbpT( 'Failed' ), s.failed_checks ],
			[ wpbpT( 'Warnings' ), s.warning_checks ],
			[ wpbpT( 'Files checked' ), s.checked_files ],
			[ wpbpT( 'Database files checked' ), s.checked_database_files ]
		].forEach( function ( row ) {
			$( '<li></li>' ).text( wpbpFormat( wpbpT( '%1$s: %2$s' ), row[ 0 ], 'undefined' === typeof row[ 1 ] ? 0 : row[ 1 ] ) ).appendTo( $ul );
		} );
		$box.append( $ul );

		if ( state.errors && state.errors.length ) {
			$( '<div class="wpbp-verify-problem"></div>' ).text( wpbpFormat( wpbpT( 'Problem found: %s' ), state.errors[ 0 ] ) ).appendTo( $box );
		}
		$box.append( $( '<p></p>' ).text( state.message || '' ) );
	}

	/**
	 * Run a verify in a modal. opts: { backupId, encrypted, $row }.
	 * For encrypted backups, prompts for the password first (Part A).
	 */
	function wpbpRunVerify( opts ) {
		if ( opts.encrypted ) {
			wpbpVerifyPasswordPrompt( function ( password ) {
				wpbpStartVerify( opts, password );
			} );
		} else {
			wpbpStartVerify( opts, '' );
		}
	}

	function wpbpVerifyPasswordPrompt( onContinue ) {
		var modal = wpbpModal( { title: wpbpT( 'Encrypted backup' ), dismissable: true } );
		modal.$body.html(
			'<p>' + wpbpTHtml( 'This backup is encrypted. Enter the password used when creating the backup to verify its contents.' ) + '</p>' +
			'<p class="wpbp-password-field"><input type="password" class="regular-text wpbp-verify-pw" autocomplete="off" /></p>' +
			'<p class="wpbp-verify-pw-error wpbp-is-hidden"></p>'
		);
		var $cancel = $( '<button type="button" class="button"></button>' ).text( wpbpT( 'Cancel' ) );
		var $continue = $( '<button type="button" class="button button-primary"></button>' ).text( wpbpT( 'Continue verification' ) );
		modal.$footer.append( $cancel, $continue );

		$cancel.on( 'click', modal.close );
		$continue.on( 'click', function () {
			var pw = modal.$body.find( '.wpbp-verify-pw' ).val();
			if ( ! pw ) {
				modal.$body.find( '.wpbp-verify-pw-error' ).text( wpbpT( 'Please enter the backup password.' ) ).removeClass( 'wpbp-is-hidden' );
				return;
			}
			modal.close();
			onContinue( pw );
		} );
		modal.$body.find( '.wpbp-verify-pw' ).on( 'keydown', function ( e ) {
			if ( 13 === e.keyCode ) { $continue.trigger( 'click' ); }
		} ).trigger( 'focus' );
	}

	function wpbpStartVerify( opts, password ) {
		// Locked while verification runs — outside-click / ESC / × do nothing
		// until it reaches a terminal state (Part E).
		var modal = wpbpModal( { title: wpbpT( 'Verifying backup' ), dismissable: false } );
		modal.$body.html(
			'<p class="wpbp-modal-sub">' + wpbpTHtml( 'Verifying:' ) + ' <span class="wpbp-verify-filename"></span></p>' +
			wpbpProgressMarkup() +
			'<p role="status" aria-live="polite" class="wpbp-progress-status wpbp-verify-current-step"></p>' +
			'<ul class="wpbp-verify-checklist"></ul>' +
			'<div class="wpbp-verify-summary wpbp-is-hidden"></div>'
		);

		var $scope = modal.$body;

		function showCloseButton() {
			if ( modal.$footer.find( '.wpbp-modal-done' ).length ) {
				return;
			}
			var $closeBtn = $( '<button type="button" class="button button-primary wpbp-modal-done"></button>' ).text( wpbpT( 'Close' ) );
			modal.$footer.append( $closeBtn );
			$closeBtn.on( 'click', modal.close );
		}

		function update( state ) {
			$scope.find( '.wpbp-verify-filename' ).text( state.file_name || '' );
			wpbpSetProgress( $scope, state.progress || 0 );
			$scope.find( '.wpbp-verify-current-step' ).text( state.current_step || '' );
			wpbpRenderVerifyChecklist( $scope, state );
		}

		function terminal( state ) {
			return 'completed' === state.status || 'failed' === state.status;
		}

		function done( state ) {
			modal.setDismissable( true );
			showCloseButton();
			wpbpRenderVerifySummary( $scope, state );
			if ( opts.$row && opts.$row.length ) {
				var result = state.result || state.status;
				var isPasswordIssue = 'failed' === result && /password/i.test( state.message || '' );
				if ( ! isPasswordIssue ) {
					var rowStatus = 'failed' === result ? 'corrupted' : 'completed';
					opts.$row.find( '.wpbp-backup-status' )
						.attr( 'class', 'wpbp-backup-status wpbp-backup-status-' + rowStatus )
						.text( rowStatus.charAt( 0 ).toUpperCase() + rowStatus.slice( 1 ) );
				}
			}
		}

		// Unlock the modal and surface the exact error when verification can't
		// continue (AJAX failure / expired session) so it never stays stuck and
		// locked with a spinning step (Parts B & E).
		function failVerify( message ) {
			$scope.find( '.wpbp-verify-current-step' ).text( message || wpbpAdmin.i18n.genericError );
			modal.setDismissable( true );
			showCloseButton();
		}

		function poll( jobId, attempts ) {
			if ( attempts > 600 ) {
				failVerify( wpbpT( 'Verification timed out. Please try again.' ) );
				return;
			}
			window.setTimeout( function () {
				$.post( wpbpAdmin.ajaxUrl, {
					action: 'wpbp_backup_verify_step',
					_wpbp_nonce: wpbpAdmin.nonce,
					job_id: jobId
				} ).done( function ( response ) {
					if ( ! response.success ) {
						failVerify( ( response.data && response.data.message ) || wpbpAdmin.i18n.genericError );
						return;
					}
					update( response.data );
					if ( terminal( response.data ) ) {
						done( response.data );
					} else {
						poll( jobId, attempts + 1 );
					}
				} ).fail( function ( xhr ) {
					failVerify( wpbpXhrMessage( xhr ) );
				} );
			}, 600 );
		}

		$.post( wpbpAdmin.ajaxUrl, {
			action: 'wpbp_backup_verify_start',
			_wpbp_nonce: wpbpAdmin.nonce,
			backup_id: opts.backupId,
			encryption_password: password
		} ).done( function ( response ) {
			if ( ! response.success ) {
				failVerify( ( response.data && response.data.message ) || wpbpAdmin.i18n.genericError );
				return;
			}
			update( response.data );
			if ( terminal( response.data ) ) {
				done( response.data );
			} else {
				poll( response.data.job_id, 0 );
			}
		} ).fail( function ( xhr ) {
			failVerify( wpbpXhrMessage( xhr ) );
		} );
	}

	// =====================================================================
	// Restore progress modal + forced logout modal (Parts C & D).
	// =====================================================================

	/**
	 * A database restore replaces the user accounts, so WordPress's own
	 * "Your session has expired" login box would open on top of the restore
	 * screen. Wrensafe asks for a new login itself when the restore ends,
	 * so WordPress's session check is switched off on this page while a
	 * restore runs.
	 */
	function wpbpPauseSessionCheck() {
		$( document ).off( '.wp-auth-check' );
		$( window ).off( 'beforeunload.wp-auth-check' );
		$( '#wp-auth-check-frame' ).remove();
		$( '#wp-auth-check-wrap' ).addClass( 'hidden' ).css( 'display', '' );
		$( 'body' ).removeClass( 'modal-open' );
	}

	/**
	 * Non-dismissible success modal shown after a restore that logs the user
	 * out. The only action is "Log in again"; X / ESC / outside-click are all
	 * disabled so the user must acknowledge before being redirected.
	 */
	function wpbpForcedLogoutModal( message, redirectUrl, deactivated ) {
		var i18n = wpbpAdmin.i18n;

		wpbpPauseSessionCheck();
		var modal = wpbpModal( { title: i18n.restoreDoneTitle, dismissable: false } );

		modal.$body.append( $( '<p></p>' ).append( $( '<strong></strong>' ).text( i18n.restoreDoneLead ) ) );

		// Plugins switched off so the restored site keeps loading (needs a
		// newer PHP, files missing, crashed the site).
		if ( deactivated && deactivated.length ) {
			var $list = $( '<ul class="wpbp-modal-list"></ul>' );

			deactivated.forEach( function ( item ) {
				$( '<li></li>' ).text( wpbpFormat( i18n.restoreDeactivatedItem, item.name, item.reason ) ).appendTo( $list );
			} );

			modal.$body.append( $( '<p></p>' ).text( i18n.restoreDeactivatedLead ), $list );
		}

		modal.$body.append( $( '<p></p>' ).text( message || i18n.restoreLoginAgain ) );

		var $login = $( '<button type="button" class="button button-primary"></button>' ).text( i18n.restoreLoginButton );
		modal.$footer.append( $login );
		$login.on( 'click', function () {
			$login.prop( 'disabled', true );
			window.location.href = redirectUrl;
		} );
	}

	/**
	 * The component checklist for the restore modal. Each entry knows which
	 * restore modes include it; the rest are shown as "skipped".
	 */
	// Mirrors the backend phase order since Issue 10: preflight → rollback →
	// FILES (20–48) → database staging + swap (50–72) → search/replace
	// (72–95) → finalize. Files are restored BEFORE the database goes live so
	// a source-active plugin can never be loaded before its files exist.
	function wpbpRestoreComponents( mode ) {
		var hasDb = ( 'full' === mode || 'database' === mode || 'selected_tables' === mode );
		var allFiles = ( 'full' === mode || 'files' === mode );
		var defs = [
			{ key: 'prepare', label: wpbpT( 'Preparing restore' ), done: 5, included: true },
			{ key: 'rollback', label: wpbpT( 'Creating rollback point' ), done: 16, included: true },
			{ key: 'verify', label: wpbpT( 'Verifying archive' ), done: 18, included: true },
			{ key: 'plugins', label: wpbpT( 'Restoring plugins' ), done: 30, included: allFiles || 'plugins' === mode },
			{ key: 'themes', label: wpbpT( 'Restoring themes' ), done: 37, included: allFiles || 'themes' === mode },
			{ key: 'media', label: wpbpT( 'Restoring media / uploads' ), done: 43, included: allFiles || 'uploads' === mode },
			{ key: 'otherfiles', label: wpbpT( 'Restoring other files' ), done: 48, included: allFiles },
			{ key: 'database', label: wpbpT( 'Restoring database' ), done: 72, included: hasDb },
			{ key: 'searchreplace', label: wpbpT( 'Running search / replace' ), done: 95, included: hasDb },
			{ key: 'cleanup', label: wpbpT( 'Cleaning up' ), done: 99, included: true },
			{ key: 'finalize', label: wpbpT( 'Finalizing restore' ), done: 100, included: true }
		];
		return defs;
	}

	function wpbpRestoreModal( mode ) {
		var components = wpbpRestoreComponents( mode );
		var modal = wpbpModal( { title: wpbpT( 'Restoring backup' ), dismissable: false } );

		modal.$body.html(
			'<p class="wpbp-modal-sub">' + wpbpTHtml( 'Please keep this window open while Wrensafe restores your site.' ) + '</p>' +
			wpbpProgressMarkup() +
			'<p role="status" aria-live="polite" class="wpbp-progress-status wpbp-restore-current-step"></p>' +
			'<ul class="wpbp-verify-checklist wpbp-restore-checklist"></ul>'
		);

		var $cancel = $( '<button type="button" class="button wpbp-restore-cancel"></button>' ).text( wpbpT( 'Cancel restore' ) );
		modal.$footer.append( $cancel );

		var $list = modal.$body.find( '.wpbp-restore-checklist' );
		components.forEach( function ( c ) {
			var $li = $( '<li></li>' ).attr( 'data-key', c.key ).addClass( 'wpbp-verify-check-pending' );
			$( '<span class="wpbp-verify-check-icon"></span>' ).text( c.included ? '⏳' : '➖' ).appendTo( $li );
			$( '<span class="wpbp-verify-check-label"></span>' ).text( c.label ).appendTo( $li );
			$( '<span class="wpbp-verify-check-message"></span>' ).appendTo( $li );
			$list.append( $li );
		} );

		var cancelRequested = false;

		function setStatus( key, status, icon, message ) {
			var $li = $list.find( 'li[data-key="' + key + '"]' );
			$li.attr( 'class', 'wpbp-verify-check-' + status );
			$li.find( '.wpbp-verify-check-icon' ).text( icon );
			if ( message ) {
				$li.find( '.wpbp-verify-check-message' ).text( message );
			}
		}

		function update( job ) {
			var progress = parseInt( job.progress, 10 ) || 0;
			var failed = 'failed' === job.status;
			var completed = 'completed' === job.status;
			var cancelled = 'cancelled' === job.status;
			var prevDone = 0;
			var runningHit = false;

			wpbpSetProgress( modal.$body, progress );
			// The last step's text ("Checking that the restored site loads…") isn't left under "Restore completed".
			modal.$body.find( '.wpbp-restore-current-step' ).text(
				cancelled ? wpbpT( 'The restore was cancelled before anything on this site changed.' ) : ( completed ? wpbpT( 'The restore finished.' ) : ( job.current_step || job.status || '' ) )
			);

			if ( cancelled ) {
				modal.$modal.addClass( 'wpbp-modal-cancelled' ).find( '.wpbp-modal-title' ).text( wpbpT( 'Restore cancelled' ) );
			} else if ( completed ) {
				modal.$modal.addClass( 'wpbp-modal-success' ).find( '.wpbp-modal-title' ).text( wpbpAdmin.i18n.restoreDoneTitle || wpbpT( 'Restore completed' ) );
			} else if ( failed ) {
				modal.$modal.addClass( 'wpbp-modal-failed' ).find( '.wpbp-modal-title' ).text( wpbpT( 'Restore failed' ) );
			}

			components.forEach( function ( c ) {
				if ( ! c.included ) {
					setStatus( c.key, 'skipped', '➖', wpbpT( 'Skipped' ) );
					prevDone = c.done;
					return;
				}
				if ( completed || progress >= c.done ) {
					setStatus( c.key, 'passed', '✅' );
				} else if ( cancelled ) {
					setStatus( c.key, 'skipped', '➖' );
				} else if ( progress >= prevDone && ! runningHit ) {
					runningHit = true;
					if ( failed ) {
						setStatus( c.key, 'failed', '❌', job.error_message || wpbpT( 'Failed' ) );
					} else if ( cancelRequested ) {
						setStatus( c.key, 'warning', '⚠', wpbpT( 'Cancel requested — stopping at the next safe point.' ) );
					} else {
						setStatus( c.key, 'running', '↻' );
					}
				} else {
					setStatus( c.key, 'pending', '⏳' );
				}
				prevDone = c.done;
			} );
		}

		$cancel.on( 'click', function () {
			if ( cancelRequested || 'function' !== typeof modal.onCancel ) {
				return;
			}
			cancelRequested = true;
			$cancel.prop( 'disabled', true ).text( wpbpT( 'Cancelling…' ) );
			modal.keepFocus();
			modal.$body.find( '.wpbp-restore-current-step' ).text( wpbpT( 'Cancel requested — the restore will stop at the next safe point.' ) );
			modal.onCancel();
		} );

		modal.update = update;
		modal.markCancelRequested = function () { cancelRequested = true; };
		modal.disableCancel = function () { $cancel.prop( 'disabled', true ); };
		// Swap the Cancel button for a Close button once the restore reaches a
		// terminal state that does NOT log the user out, and unlock the modal so
		// ESC / × also work again (Part E).
		modal.finish = function () {
			$cancel.remove();
			modal.$body.find( '.wpbp-modal-sub' ).remove();
			modal.setDismissable( true );
			if ( modal.$footer.find( '.wpbp-modal-done' ).length ) {
				return;
			}
			var $close = $( '<button type="button" class="button button-primary wpbp-modal-done"></button>' ).text( wpbpT( 'Close' ) );
			modal.$footer.append( $close );
			$close.on( 'click', modal.close );
			modal.keepFocus( $close );
		};
		return modal;
	}

	/**
	 * Drives the Create Backup page: starts a backup job, then repeatedly
	 * calls the "process" endpoint (one bounded unit of work per call) until
	 * the job reaches a terminal status.
	 */
	function initBackupWizard() {
		var $button = $( '#wpbp-start-backup' );

		if ( ! $button.length ) {
			return;
		}

		// Backup progress now runs inside a progress modal (Part G); these refs
		// point into the active modal's body and are (re)assigned on each run.
		var $status = $();
		var $spinner = $();
		var $checklist = $();
		var modal = null;
		var backupComps = [];
		var cancelRequested = false;
		// Last progress the backend reported — a failure keeps the bar and
		// checklist at the real failure point instead of resetting to 0%,
		// which wrongly marked "Preparing backup" as the failed step (Part C).
		var lastPct = 0;

		// The `done` thresholds mirror the backend phase progress map (Issue 09):
		// scan ≤35/82, db export →82, archive batches 84–91, metadata 93,
		// chunked checksum 93–96, record 96, check after backup 97, off-site
		// copy 98–99, complete 100. Checksum is listed BEFORE encryption because
		// that's the real execution order.
		function backupComponents( type, encrypt ) {
			var hasDb = ( 'full' === type || 'database' === type );
			var hasFiles = ( 'full' === type || 'files' === type );
			var extra = ( window.wpbpAdmin && wpbpAdmin.backupSteps ) || {};
			return [
				{ key: 'prepare', label: wpbpT( 'Preparing backup' ), done: 5, on: true },
				{ key: 'scan', label: wpbpT( 'Scanning files' ), done: 15, on: 'database' !== type },
				{ key: 'db', label: wpbpT( 'Exporting database' ), done: 40, on: hasDb },
				{ key: 'plugins', label: wpbpT( 'Exporting plugins' ), done: 55, on: hasFiles || 'plugins' === type },
				{ key: 'themes', label: wpbpT( 'Exporting themes' ), done: 65, on: hasFiles || 'themes' === type },
				{ key: 'media', label: wpbpT( 'Exporting uploads / media' ), done: 75, on: hasFiles || 'media' === type },
				{ key: 'other', label: wpbpT( 'Exporting other files' ), done: 82, on: hasFiles },
				{ key: 'archive', label: wpbpT( 'Building archive' ), done: 92, on: true },
				{ key: 'checksum', label: wpbpT( 'Calculating checksum' ), done: 96, on: true },
				{ key: 'encrypt', label: wpbpT( 'Encrypting backup' ), done: 98, on: !! encrypt },
				{ key: 'save', label: wpbpT( 'Saving backup record' ), done: 97, on: true },
				{ key: 'verify', label: wpbpT( 'Checking the backup' ), done: 98, on: !! extra.verify },
				{ key: 'remote', label: wpbpFormat( wpbpT( 'Copying to %s' ), extra.remoteName || '' ), done: 100, on: !! extra.remote },
				{ key: 'cleanup', label: wpbpT( 'Cleaning up' ), done: 100, on: true },
				{ key: 'done', label: wpbpT( 'Backup completed' ), done: 100, on: true }
			];
		}

		// Only the steps this backup goes through: no "Encrypting backup" or "Copying to" when they're off.
		function renderBackupChecklist( comps ) {
			$checklist.empty();
			comps.forEach( function ( c ) {
				if ( ! c.on ) {
					return;
				}
				var $li = $( '<li></li>' ).attr( 'data-key', c.key ).addClass( 'wpbp-verify-check-pending' );
				$( '<span class="wpbp-verify-check-icon"></span>' ).text( c.on ? '⏳' : '➖' ).appendTo( $li );
				$( '<span class="wpbp-verify-check-label"></span>' ).text( c.label ).appendTo( $li );
				$checklist.append( $li );
			} );
		}

		// Right after Cancel: say what is happening (the current step finishes first).
		function showBackupCancelling() {
			modal.$modal.find( '.wpbp-modal-title' ).contents().filter( function () {
				return 3 === this.nodeType;
			} ).remove();
			modal.$modal.find( '.wpbp-modal-title' ).append( document.createTextNode( wpbpT( 'Cancelling backup…' ) ) );
			$status.text( wpbpT( 'Stopping the backup. This can take up to a minute while the current step finishes.' ) );
		}

		function updateBackupChecklist( progress, status ) {
			var completed = 'completed' === status;
			var failed = 'failed' === status;
			var cancelled = 'cancelled' === status;
			var prevDone = 0;
			var runningHit = false;
			backupComps.forEach( function ( c ) {
				var $li = $checklist.find( 'li[data-key="' + c.key + '"]' );
				var $icon = $li.find( '.wpbp-verify-check-icon' );
				if ( ! c.on ) {
					return; // Not listed; the next listed step runs after the one before it.
				}
				if ( cancelled && progress < c.done ) {
					$li.attr( 'class', 'wpbp-verify-check-skipped' );
					$icon.text( '➖' );
				} else if ( completed || progress >= c.done ) {
					$li.attr( 'class', 'wpbp-verify-check-passed' );
					$icon.text( '✅' );
				} else if ( progress >= prevDone && ! runningHit ) {
					runningHit = true;
					$li.attr( 'class', failed ? 'wpbp-verify-check-failed' : 'wpbp-verify-check-running' );
					$icon.text( failed ? '❌' : '↻' );
				} else {
					$li.attr( 'class', 'wpbp-verify-check-pending' );
					$icon.text( '⏳' );
				}
				prevDone = c.done;
			} );
		}

		$( '#wpbp-backup-encrypt' ).on( 'change', function () {
			$( '#wpbp-backup-encrypt-fields' ).toggle( $( this ).is( ':checked' ) );
		} );

		// Opens the locked progress modal (Part G) and wires its Cancel button.
		function openBackupModal( jobId ) {
			cancelRequested = false;
			lastPct = 0;
			wpbpKeepPageOpen( 'backup', true );
			modal = wpbpModal( { title: wpbpT( 'Creating backup' ), dismissable: false } );
			modal.$body.html(
				'<p class="wpbp-modal-sub">' + wpbpTHtml( 'Please keep this window open while Wrensafe creates your backup.' ) + '</p>' +
				wpbpProgressMarkup() +
				'<p role="status" aria-live="polite" class="wpbp-progress-status wpbp-backup-current-step"></p>' +
				'<ul class="wpbp-verify-checklist wpbp-backup-checklist"></ul>'
			);
			$status = modal.$body.find( '.wpbp-backup-current-step' ).text( wpbpAdmin.i18n.starting || 'Starting…' );
			$checklist = modal.$body.find( '.wpbp-backup-checklist' );
			// Spinner in the title spins until the job reaches a terminal state.
			$spinner = $( '<span class="wpbp-spinner"></span>' );
			modal.$modal.find( '.wpbp-modal-title' ).prepend( $spinner );
			renderBackupChecklist( backupComps );
			wpbpSetProgress( modal.$body, 0 );

			var $cancel = $( '<button type="button" class="button wpbp-backup-cancel"></button>' ).text( wpbpT( 'Cancel backup' ) );
			modal.$footer.append( $cancel );
			$cancel.on( 'click', function () {
				if ( cancelRequested || ! jobId ) {
					return;
				}
				cancelRequested = true;
				$cancel.prop( 'disabled', true ).text( wpbpT( 'Cancelling…' ) );
				modal.keepFocus();
				showBackupCancelling();
				$.post( wpbpAdmin.ajaxUrl, {
					action: 'wpbp_backup_cancel',
					_wpbp_nonce: wpbpAdmin.nonce,
					job_id: jobId
				} );
			} );
		}

		// Replace the footer with terminal actions and unlock the modal (Part E).
		function backupTerminalActions( buttons ) {
			wpbpKeepPageOpen( 'backup', false );
			$spinner.remove();
			modal.$body.find( '.wpbp-modal-sub' ).remove(); // "Keep this window open" no longer applies.
			modal.$footer.empty();
			modal.setDismissable( true );
			buttons.forEach( function ( b ) {
				var $btn = b.href
					? $( '<a class="button"></a>' ).attr( 'href', b.href )
					: $( '<button type="button" class="button"></button>' );
				if ( b.primary ) {
					$btn.addClass( 'button-primary' );
				}
				$btn.text( b.label );
				if ( b.onClick ) {
					$btn.on( 'click', b.onClick );
				}
				modal.$footer.append( $btn );
			} );
			// The Cancel button that had the focus is gone: the main action gets it.
			modal.keepFocus( modal.$footer.find( '.button-primary' ).first() );
		}

		$button.on( 'click', function () {
			var backupType = $( '#wpbp-backup-type-grid .is-selected' ).data( 'value' ) || 'full';
			var encrypt = $( '#wpbp-backup-encrypt' ).is( ':checked' );
			var encryptionPassword = encrypt ? $( '#wpbp-backup-encrypt-password' ).val() : '';

			// Validate up front instead of failing at 96% when the archive is
			// already built (Issue 10, Create Backup audit).
			if ( encrypt && ! encryptionPassword ) {
				wpbpToast( wpbpAdmin.i18n.encryptionPasswordMissing, 'warning' );
				$( '#wpbp-backup-encrypt-password' ).trigger( 'focus' );
				return;
			}

			$button.prop( 'disabled', true );
			backupComps = backupComponents( backupType, encrypt );

			// Open the modal immediately (at 0% with a spinner) so the user gets
			// instant feedback even before the start request returns.
			openBackupModal( null );

			var startData = {
				action: 'wpbp_backup_start',
				_wpbp_nonce: wpbpAdmin.nonce,
				backup_type: backupType,
				note: $( '#wpbp-backup-note' ).val(),
				tag: $( '#wpbp-backup-tag' ).val(),
				encrypt: encrypt ? 1 : 0,
				browser_timezone: wpbpBrowserTimezone()
			};

			// Add-ons add their own options to the request.
			$( document ).trigger( 'wpbp:backup-start-data', [ startData ] );

			$.post( wpbpAdmin.ajaxUrl, startData ).done( function ( response ) {
				if ( ! response.success ) {
					return showError( response.data && response.data.message );
				}

				// Rebind the Cancel button now that we have the job id.
				var jobId = response.data.id;
				modal.$footer.find( '.wpbp-backup-cancel' ).off( 'click' ).on( 'click', function () {
					if ( cancelRequested ) {
						return;
					}
					cancelRequested = true;
					$( this ).prop( 'disabled', true ).text( wpbpT( 'Cancelling…' ) );
					showBackupCancelling();
					$.post( wpbpAdmin.ajaxUrl, {
						action: 'wpbp_backup_cancel',
						_wpbp_nonce: wpbpAdmin.nonce,
						job_id: jobId
					} );
				} );

				pollJob( jobId, encryptionPassword );
			} ).fail( function ( xhr ) {
				showError( wpbpXhrMessage( xhr ) );
			} );
		} );

		var pollRetry = {};

		function pollJob( jobId, encryptionPassword ) {
			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_backup_process',
				_wpbp_nonce: wpbpAdmin.nonce,
				job_id: jobId,
				encryption_password: encryptionPassword || ''
			} ).done( function ( response ) {
				if ( ! response.success ) {
					return showError( response.data && response.data.message );
				}

				var job = response.data;
				var pct = parseInt( job.progress, 10 ) || 0;
				lastPct = pct;
				wpbpSetProgress( modal.$body, pct );
				$status.text( job.current_step || job.status );
				updateBackupChecklist( pct, job.status );

				if ( 'completed' === job.status ) {
					$status.text( wpbpAdmin.i18n.backupComplete || 'Backup complete.' );
					modal.$modal.addClass( 'wpbp-modal-success' ).find( '.wpbp-modal-title' ).text( wpbpT( 'Backup completed' ) );
					$status.after( wpbpBackupSkippedCallout( job.result ) );
					$button.prop( 'disabled', false );
					wpbpUpdateBackupCount( '+1' );
					backupTerminalActions( [
						{ label: wpbpAdmin.i18n.viewLocalBackups, href: wpbpAdmin.backupBrowserUrl, primary: true },
						{ label: wpbpAdmin.i18n.createAnotherBackup, onClick: function () { window.location.reload(); } },
						{ label: wpbpT( 'Close' ), onClick: modal.close }
					] );
				} else if ( 'failed' === job.status ) {
					showError( job.error_message, pct, job.current_step );
				} else if ( 'cancelled' === job.status ) {
					modal.$modal.addClass( 'wpbp-modal-cancelled' ).find( '.wpbp-modal-title' ).text( wpbpT( 'Backup cancelled' ) );
					$status.text( wpbpT( 'The backup was cancelled. Nothing was saved, and its temporary files were removed.' ) );
					updateBackupChecklist( pct, 'cancelled' );
					$button.prop( 'disabled', false );
					backupTerminalActions( [
						{ label: wpbpT( 'Close' ), primary: true, onClick: modal.close },
						{ label: wpbpT( 'Start a new backup' ), onClick: function () { window.location.reload(); } }
					] );
				} else {
					pollJob( jobId, encryptionPassword );
				}
				pollRetry.failures = 0;
			} ).fail( function ( xhr ) {
				wpbpRetryLater( pollRetry, function () {
					pollJob( jobId, encryptionPassword );
				}, function () {
					showError( wpbpXhrMessage( xhr ) );
				}, function () {
					$status.text( wpbpAdmin.i18n.connectionRetrying );
				} );
			} );
		}

		/**
		 * Fail the modal at the REAL failure point (Part C): the checklist is
		 * updated with the last known progress so the step that actually died
		 * (e.g. "Calculating checksum") is the one marked failed, earlier
		 * steps stay completed, and the header names the failing step.
		 */
		function showError( message, pct, stepLabel ) {
			if ( ! modal ) {
				$button.prop( 'disabled', false );
				return;
			}

			var failPct = 'undefined' === typeof pct ? lastPct : ( parseInt( pct, 10 ) || 0 );
			var step = ( stepLabel || '' ).replace( /[……]+$/, '' );

			modal.$modal.find( '.wpbp-modal-title' ).text(
				step ? wpbpFormat( wpbpT( 'Backup failed during: %s' ), step ) : wpbpT( 'Backup failed' )
			);
			$status.text( message || wpbpAdmin.i18n.genericError || 'An error occurred.' );
			updateBackupChecklist( failPct, 'failed' );
			modal.$modal.addClass( 'wpbp-modal-failed' );
			$button.prop( 'disabled', false );
			backupTerminalActions( [
				{ label: wpbpT( 'View logs' ), href: wpbpAdmin.logsUrl || '#', primary: true },
				{ label: wpbpT( 'Try again' ), onClick: function () { window.location.reload(); } },
				{ label: wpbpT( 'Close' ), onClick: modal.close }
			] );
		}

		// A backup started on another screen (a Migration Assistant template)
		// opens here with ?wpbp_job=ID&wpbp_type=TYPE and runs to the end in
		// the same progress window.
		var resumeJob = /[?&]wpbp_job=(\d+)/.exec( window.location.search );

		if ( resumeJob ) {
			var resumeType = ( /[?&]wpbp_type=([a-z_]+)/.exec( window.location.search ) || [] )[ 1 ] || 'full';
			var resumeId = parseInt( resumeJob[ 1 ], 10 );

			if ( window.history && window.history.replaceState ) {
				window.history.replaceState( null, '', wpbpAdmin.createBackupUrl );
			}

			$button.prop( 'disabled', true );
			backupComps = backupComponents( resumeType, false );
			openBackupModal( resumeId );
			pollJob( resumeId, '' );
		}
	}

	/**
	 * The viewer's IANA timezone (e.g. "Europe/London"), used only to log the
	 * timezone a backup was started in for live-server debugging. Empty string
	 * when the browser doesn't expose it.
	 */
	function wpbpBrowserTimezone() {
		try {
			return ( window.Intl && Intl.DateTimeFormat ) ? ( Intl.DateTimeFormat().resolvedOptions().timeZone || '' ) : '';
		} catch ( e ) { // eslint-disable-line no-unused-vars
			return '';
		}
	}

	/**
	 * Wires the Delete / Verify / Lock / Save actions on the Backup Browser table.
	 */
	function initBackupBrowser() {
		var $table = $( '.wpbp-backups-table' );

		if ( ! $table.length ) {
			return;
		}

		function post( action, $row, extra ) {
			return $.post( wpbpAdmin.ajaxUrl, $.extend( {
				action: action,
				_wpbp_nonce: wpbpAdmin.nonce,
				backup_id: $row.data( 'backup-id' )
			}, extra || {} ) );
		}

		$table.on( 'click', '.wpbp-delete-backup', function () {
			var $row = $( this ).closest( 'tr' );

			if ( ! wpbpConfirmed( this, { title: wpbpAdmin.i18n.deleteBackupTitle, message: wpbpAdmin.i18n.deleteBackupMessage, confirmLabel: wpbpAdmin.i18n.delete, danger: true } ) ) {
				return;
			}

			$row.addClass( 'is-removing' );

			post( 'wpbp_backups_delete', $row ).done( function ( response ) {
				if ( response.success ) {
					$row.fadeOut( 200, function () {
						$row.remove();
						if ( ! $table.find( 'tbody tr' ).length ) {
							window.location.reload(); // Show the empty state.
						}
					} );
					wpbpToast( wpbpAdmin.i18n.backupDeleted, 'success' );
					if ( response.data && 'undefined' !== typeof response.data.total_completed ) {
						wpbpUpdateBackupCount( response.data.total_completed );
					}
				} else {
					$row.removeClass( 'is-removing' );
					wpbpToast( response.data && response.data.message || wpbpAdmin.i18n.genericError, 'error' );
				}
			} ).fail( function ( xhr ) {
				$row.removeClass( 'is-removing' );
				wpbpToast( wpbpXhrMessage( xhr ), 'error' );
			} );
		} );

		/**
		 * Shows a dismissable inline notice above the Backup Browser table.
		 * type: 'success' | 'error' | '' (info).
		 */
		function showBrowserNotice( message, type ) {
			var $notice = $( '.wpbp-backup-browser-notice' );

			if ( ! $notice.length || ! message ) {
				return;
			}

			$notice
				.removeClass( 'wpbp-is-hidden is-error is-success' )
				.addClass( 'error' === type ? 'is-error' : ( 'success' === type ? 'is-success' : '' ) )
				.text( message );
		}

		// Verify opens the shared modal-based runner (same UI everywhere), and
		// prompts for a password first when the backup is encrypted.
		$table.on( 'click', '.wpbp-verify-backup', function () {
			var $row = $( this ).closest( 'tr' );
			wpbpRunVerify( {
				backupId: $row.data( 'backup-id' ),
				encrypted: 1 === parseInt( $row.attr( 'data-encrypted' ), 10 ),
				$row: $row
			} );
		} );

		// --- Bulk select + delete -------------------------------------------
		function bulkSelectedIds() {
			return $table.find( '.wpbp-select-backup:checked' ).map( function () {
				return $( this ).val();
			} ).get();
		}

		function updateBulkDeleteButton() {
			$( '.wpbp-bulk-delete' ).prop( 'disabled', 0 === bulkSelectedIds().length );
		}

		$table.on( 'change', '.wpbp-select-all', function () {
			$table.find( '.wpbp-select-backup' ).prop( 'checked', $( this ).is( ':checked' ) );
			updateBulkDeleteButton();
		} );

		$table.on( 'change', '.wpbp-select-backup', function () {
			if ( ! $( this ).is( ':checked' ) ) {
				$table.find( '.wpbp-select-all' ).prop( 'checked', false );
			}
			updateBulkDeleteButton();
		} );

		$( '.wpbp-bulk-delete' ).on( 'click', function () {
			var ids = bulkSelectedIds();

			if ( ! ids.length ) {
				wpbpToast( wpbpAdmin.i18n.selectFirst, 'warning' );
				return;
			}
			if ( ! wpbpConfirmed( this, { title: wpbpAdmin.i18n.deleteBackupsTitle, message: wpbpAdmin.i18n.confirmBulkDelete, confirmLabel: wpbpAdmin.i18n.delete, danger: true } ) ) {
				return;
			}

			var $button = $( this );
			$button.prop( 'disabled', true );

			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_backups_bulk_delete',
				_wpbp_nonce: wpbpAdmin.nonce,
				backup_ids: ids
			} ).done( function ( response ) {
				if ( ! response.success ) {
					showBrowserNotice( ( response.data && response.data.message ) || wpbpAdmin.i18n.genericError, 'error' );
					$button.prop( 'disabled', false );
					return;
				}

				( response.data.deleted_ids || [] ).forEach( function ( id ) {
					$table.find( 'tr[data-backup-id="' + id + '"]' ).remove();
				} );

				if ( 'undefined' !== typeof response.data.total_completed ) {
					wpbpUpdateBackupCount( response.data.total_completed );
				}

				$table.find( '.wpbp-select-all' ).prop( 'checked', false );
				showBrowserNotice( response.data.message, response.data.deleted > 0 ? 'success' : 'error' );
				updateBulkDeleteButton();
			} ).fail( function ( xhr ) {
				showBrowserNotice( wpbpXhrMessage( xhr ), 'error' );
				$button.prop( 'disabled', false );
			} );
		} );

		// Delegated binding (rather than binding directly to each button) so
		// re-rendering a row never risks a duplicate handler being attached.
		$table.on( 'click', '.wpbp-toggle-lock', function () {
			var $row = $( this ).closest( 'tr' );

			post( 'wpbp_backups_toggle_lock', $row ).done( function ( response ) {
				if ( ! response.success ) {
					return wpbpToast( response.data && response.data.message || wpbpAdmin.i18n.genericError, 'error' );
				}

				setRowLocked( $row, response.data.is_locked );

				if ( response.data.message ) {
					wpbpToast( response.data.message, 'success' );
				}
			} ).fail( function ( xhr ) {
				wpbpToast( wpbpXhrMessage( xhr ), 'error' );
			} );
		} );

		/**
		 * Updates everything that depends on a row's locked state — the lock
		 * icon, the Lock/Unlock button label, and Download/Restore/Delete
		 * (Verify is read-only and stays enabled either way) — without a
		 * page reload. Mirrors the backend enforcement in RestoreAjax,
		 * BackupBrowserAjax::delete(), and DownloadHandler.
		 */
		function setRowLocked( $row, isLocked ) {
			$row.attr( 'data-locked', isLocked ? '1' : '0' );
			// Toggle a class with `display:none !important` rather than the
			// `hidden` attribute — WordPress's dashicons CSS overrides `[hidden]`,
			// so the lock icon would otherwise stay visible when unlocked.
			$row.find( '.wpbp-lock-icon' ).toggleClass( 'wpbp-is-hidden', ! isLocked );
			$row.find( '.wpbp-toggle-lock' ).text( isLocked ? wpbpT( 'Unlock' ) : wpbpT( 'Lock' ) );
			$row.find( '.wpbp-restore-backup-link' ).toggleClass( 'disabled', isLocked ).attr( 'aria-disabled', isLocked ? 'true' : 'false' );
			$row.find( '.wpbp-delete-backup' ).prop( 'disabled', isLocked );

			var allowLockedDownloads = 'undefined' !== typeof wpbpAdmin.allowLockedBackupDownloads && wpbpAdmin.allowLockedBackupDownloads;
			var downloadDisabled = isLocked && ! allowLockedDownloads;
			$row.find( '.wpbp-download-backup' ).toggleClass( 'disabled', downloadDisabled ).attr( 'aria-disabled', downloadDisabled ? 'true' : 'false' );
		}

		// <a class="disabled"> has no native disabled behaviour, so clicks
		// on a disabled Download/Restore link must be intercepted here.
		$table.on( 'click', 'a.disabled', function ( e ) {
			e.preventDefault();
		} );

		// --- Note / tag read-only display + inline editor (Part D) -----------
		$table.on( 'click', '.wpbp-meta-edit', function () {
			var $meta = $( this ).closest( '.wpbp-meta' );
			$meta.find( '.wpbp-meta-display' ).addClass( 'wpbp-is-hidden' );
			$meta.find( '.wpbp-meta-editor' ).removeClass( 'wpbp-is-hidden' )
				.find( '.wpbp-backup-note' ).trigger( 'focus' );
		} );

		$table.on( 'click', '.wpbp-cancel-meta', function () {
			var $meta = $( this ).closest( '.wpbp-meta' );
			// Restore the editor inputs to the last-saved values, then close it.
			$meta.find( '.wpbp-backup-note' ).val( $meta.attr( 'data-note' ) || '' );
			$meta.find( '.wpbp-backup-tags' ).val( $meta.attr( 'data-tags' ) || '' );
			$meta.find( '.wpbp-meta-editor' ).addClass( 'wpbp-is-hidden' );
			$meta.find( '.wpbp-meta-display' ).removeClass( 'wpbp-is-hidden' );
		} );

		function renderMetaDisplay( $meta, note, tagList ) {
			var $noteText = $meta.find( '.wpbp-meta-note-text' );
			$noteText.text( note || wpbpT( 'No note' ) ).toggleClass( 'is-empty', ! note );

			var $tags = $meta.find( '.wpbp-meta-tags' ).empty();
			if ( ! tagList || ! tagList.length ) {
				$( '<span class="wpbp-meta-tags-empty"><span class="dashicons dashicons-tag"></span></span>' ).append( document.createTextNode( wpbpT( 'No tags' ) ) ).appendTo( $tags );
			} else {
				tagList.forEach( function ( tag ) {
					var $pill = $( '<span class="wpbp-tag-pill"><span class="dashicons dashicons-tag"></span></span>' );
					$pill.append( document.createTextNode( tag ) );
					$tags.append( $pill );
				} );
			}
		}

		$table.on( 'click', '.wpbp-save-meta', function () {
			var $button = $( this );
			var $meta = $button.closest( '.wpbp-meta' );
			var $row = $button.closest( 'tr' );
			var note = $meta.find( '.wpbp-backup-note' ).val();
			var tags = $meta.find( '.wpbp-backup-tags' ).val();

			$button.prop( 'disabled', true );

			post( 'wpbp_backups_update_meta', $row, { note: note, tags: tags } ).done( function ( response ) {
				$button.prop( 'disabled', false );
				if ( ! response.success ) {
					wpbpToast( response.data && response.data.message || wpbpAdmin.i18n.genericError, 'error' );
					return;
				}

				$meta.attr( 'data-note', response.data.note || '' );
				$meta.attr( 'data-tags', ( response.data.tag_list || [] ).join( ', ' ) );
				renderMetaDisplay( $meta, response.data.note, response.data.tag_list || [] );
				$meta.find( '.wpbp-meta-editor' ).addClass( 'wpbp-is-hidden' );
				$meta.find( '.wpbp-meta-display' ).removeClass( 'wpbp-is-hidden' );
			} ).fail( function ( xhr ) {
				$button.prop( 'disabled', false );
				wpbpToast( wpbpXhrMessage( xhr ), 'error' );
			} );
		} );
	}

	/**
	 * Activity Logs in the viewer's own time, like the backup lists (1.3.2). Each entry's time is shown in the
	 * viewer's time zone and the entries are grouped again by the viewer's days ("Today", "Yesterday", then the date),
	 * so a site kept in UTC doesn't put yesterday evening under today. When a time can't be read, the server's days stay.
	 */
	function initLocalTimeline() {
		var $timeline = $( '#wpbp-timeline' );
		var $days = $timeline.find( '.wpbp-tl-day' );
		var items = [];
		var readable = true;
		var formats;

		if ( ! $days.length || ! window.Intl || ! Intl.DateTimeFormat ) {
			return;
		}

		$days.find( '.wpbp-tl-item' ).each( function () {
			var date = new Date( $( this ).find( '.wpbp-tl-time' ).first().attr( 'data-utc' ) || '' );

			if ( isNaN( date.getTime() ) ) {
				readable = false;
				return false;
			}

			items.push( { $el: $( this ), date: date } );
		} );

		if ( ! readable || ! items.length ) {
			return;
		}

		try {
			formats = {
				time: new Intl.DateTimeFormat( undefined, { hour: 'numeric', minute: '2-digit' } ),
				step: new Intl.DateTimeFormat( undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' } ),
				day: new Intl.DateTimeFormat( undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' } )
			};
		} catch ( e ) { // eslint-disable-line no-unused-vars
			return;
		}

		var dayKey = function ( date ) {
			return date.getFullYear() + '-' + date.getMonth() + '-' + date.getDate();
		};
		var now = new Date();
		var today = dayKey( now );
		var yesterday = dayKey( new Date( now.getFullYear(), now.getMonth(), now.getDate() - 1 ) );
		var $anchor = $days.first();
		var $section = null;
		var current = '';

		// Newest first, as the server listed them: a new day starts a new section.
		$.each( items, function ( i, item ) {
			var key = dayKey( item.date );

			item.$el.find( '.wpbp-tl-time' ).first().text( formats.time.format( item.date ) );

			if ( key !== current ) {
				current = key;
				$section = $( '<section class="wpbp-tl-day"></section>' ).append(
					$( '<h2 class="wpbp-tl-day-title"></h2>' ).text( today === key ? wpbpT( 'Today' ) : ( yesterday === key ? wpbpT( 'Yesterday' ) : formats.day.format( item.date ) ) ),
					$( '<ol class="wpbp-tl-list"></ol>' )
				);
				$section.insertBefore( $anchor );
			}

			$section.children( '.wpbp-tl-list' ).append( item.$el );
		} );

		$days.remove();

		// The steps inside each entry, to the second.
		$timeline.find( 'time[data-seconds][data-utc]' ).each( function () {
			var date = new Date( $( this ).attr( 'data-utc' ) );

			if ( ! isNaN( date.getTime() ) ) {
				$( this ).text( formats.step.format( date ) );
			}
		} );
	}

	/**
	 * Render every <span class="wpbp-local-time" data-utc="…"> in the viewer's
	 * own timezone using Intl (Part C). The server provides the canonical UTC
	 * value and a site-timezone fallback (already in the element) for when JS or
	 * Intl is unavailable.
	 */
	function initLocalTimes() {
		if ( ! window.Intl || ! Intl.DateTimeFormat ) {
			return;
		}

		$( '.wpbp-local-time' ).each( function () {
			var $el = $( this );
			var utc = $el.attr( 'data-utc' );
			if ( ! utc ) {
				return;
			}
			var date = new Date( utc );
			if ( isNaN( date.getTime() ) ) {
				return;
			}
			try {
				var opts = '1' === $el.attr( 'data-with-time' )
					? { dateStyle: 'medium', timeStyle: 'short' }
					: { dateStyle: 'medium' };

				// With the zone where a site-time setting sits beside it (Scheduled Backups: "7:00 AM GMT+5").
				if ( '1' === $el.attr( 'data-with-zone' ) ) {
					opts = { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' };
				}
				$el.text( new Intl.DateTimeFormat( undefined, opts ).format( date ) );
			} catch ( e ) { // eslint-disable-line no-unused-vars
				/* Keep the server-rendered fallback text. */
			}
		} );
	}

	/**
	 * Drives the Import / Restore page end to end: chunked .wbp upload (or
	 * picking a local backup), the Archive Summary + confirmation, and then
	 * running the actual restore via the chunked "process" endpoint.
	 */
	function initImportRestorePage() {
		var $dropzone = $( '#wpbp-dropzone' );
		var $localCard = $( '#wpbp-local-restore-card' );
		var $importSourceGrid = $( '#wpbp-import-source-grid' );
		var foreignImport = null;

		if ( ! $dropzone.length && ! $localCard.length && ! $importSourceGrid.length ) {
			return;
		}


		var $summary = $( '#wpbp-archive-summary' );
		var $confirm = $( '#wpbp-confirm-restore' );
		var $startRestore = $( '#wpbp-start-restore' );

		// Tracks how to start the restore once confirmed: either a job that
		// already exists (uploaded archive) or a backup_id to create one from.
		// encryptionPassword is only used by the server during the restore's
		// init step and is never stored.
		var restoreContext = { jobId: null, backupId: null, encryptionPassword: '' };

		// The active restore modal (Part D) for the current run.
		var restoreModal = null;
		var restoreJobId = null;

		$confirm.on( 'change', function () {
			$startRestore.prop( 'disabled', ! $confirm.is( ':checked' ) );
		} );

		$startRestore.on( 'click', function () {
			$startRestore.prop( 'disabled', true );

			var restoreMode = $( '#wpbp-restore-mode-grid .is-selected' ).data( 'value' ) || 'full';

			// Progress modal instead of a bottom-of-page bar.
			restoreModal = wpbpRestoreModal( restoreMode );
			restoreModal.onCancel = requestRestoreCancel;
			wpbpKeepPageOpen( 'restore', true );
			var $wooToggle = $( '#wpbp-woo-safe-mode' );
			var wooSafeMode = $wooToggle.length ? ( $wooToggle.is( ':checked' ) ? 1 : 0 ) : 1;

			if ( restoreContext.jobId ) {
				restoreJobId = restoreContext.jobId;
				return $.post( wpbpAdmin.ajaxUrl, {
					action: 'wpbp_restore_set_mode',
					_wpbp_nonce: wpbpAdmin.nonce,
					job_id: restoreContext.jobId,
					restore_mode: restoreMode,
					woo_safe_mode: wooSafeMode
				} ).done( function () {
					pollRestoreJob( restoreContext.jobId );
				} ).fail( function ( xhr ) {
					failRestore( wpbpXhrMessage( xhr ) );
				} );
			}

			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_restore_start',
				_wpbp_nonce: wpbpAdmin.nonce,
				source: 'local',
				backup_id: restoreContext.backupId,
				restore_mode: restoreMode,
				woo_safe_mode: wooSafeMode
			} ).done( function ( response ) {
				if ( ! response.success ) {
					return failRestore( response.data && response.data.message );
				}

				restoreJobId = response.data.id;
				pollRestoreJob( response.data.id );
			} ).fail( function ( xhr ) {
				failRestore( wpbpXhrMessage( xhr ) );
			} );
		} );

		var restoreRetry = {};

		function requestRestoreCancel() {
			if ( ! restoreJobId ) {
				return;
			}
			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_restore_cancel',
				_wpbp_nonce: wpbpAdmin.nonce,
				job_id: restoreJobId
			} );
		}

		function pollRestoreJob( jobId ) {
			wpbpPauseSessionCheck();

			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_restore_process',
				_wpbp_nonce: wpbpAdmin.nonce,
				job_id: jobId,
				// Lets this browser finish the job after a database restore
				// swaps in the backup's users table (which ends the login session).
				resume_key: restoreContext.resumeKey || '',
				encryption_password: restoreContext.encryptionPassword || ''
			} ).done( function ( response ) {
				if ( ! response || 'object' !== typeof response ) {
					// admin-ajax.php answers a bare 0/-1 when the request was not
					// authenticated at all.
					return failRestore( wpbpAdmin.i18n.restoreSessionLost );
				}

				if ( ! response.success ) {
					return failRestore( response.data && response.data.message );
				}

				if ( response.data && response.data.resume_key ) {
					restoreContext.resumeKey = response.data.resume_key;
				}

				var job = response.data;
				if ( restoreModal ) {
					restoreModal.update( job );
				}

				if ( 'completed' === job.status ) {
					wpbpKeepPageOpen( 'restore', false );
					if ( restoreModal ) {
						restoreModal.disableCancel();
					}
					// A successful database restore logs the user out (the users
					// table was replaced). Show a non-dismissible modal whose only
					// action redirects to the login screen for a clean re-auth.
					if ( job.force_logout && job.redirect_url ) {
						if ( restoreModal ) {
							restoreModal.close();
							restoreModal = null;
						}
						wpbpForcedLogoutModal( job.message, job.redirect_url, job.deactivated );
						return;
					}
					// Files-only restore (no logout): let the user close the modal.
					if ( restoreModal ) {
						restoreModal.finish();
					}
					$startRestore.prop( 'disabled', ! $confirm.is( ':checked' ) );
				} else if ( 'failed' === job.status ) {
					failRestore( job.error_message );
					if ( restoreModal ) {
						restoreModal.finish();
					}
				} else if ( 'cancelled' === job.status ) {
					wpbpKeepPageOpen( 'restore', false );
					if ( restoreModal ) {
						restoreModal.markCancelRequested();
						restoreModal.update( job );
						restoreModal.disableCancel();
						restoreModal.finish();
					}
					$startRestore.prop( 'disabled', ! $confirm.is( ':checked' ) );
				} else {
					pollRestoreJob( jobId );
				}
				restoreRetry.failures = 0;
			} ).fail( function ( xhr ) {
				wpbpRetryLater( restoreRetry, function () {
					pollRestoreJob( jobId );
				}, function () {
					// WordPress's own login check refused it (a bare -1 or 0, not a firewall's page): the restore's users replaced
					// this login (after the swap) and this page has no key to go on.
					failRestore( /^-?[01]$/.test( String( xhr.responseText || '' ).trim() ) ? wpbpAdmin.i18n.restoreSessionLost : wpbpXhrMessage( xhr ) );
				} );
			} );
		}

		function failRestore( message ) {
			wpbpKeepPageOpen( 'restore', false );
			if ( restoreModal ) {
				restoreModal.disableCancel();
				restoreModal.update( { status: 'failed', progress: 0, current_step: message || wpbpT( 'Restore failed.' ), error_message: message } );
			}
			$startRestore.prop( 'disabled', ! $confirm.is( ':checked' ) );
		}

		if ( $localCard.length ) {
			initLocalRestore();
		}

		if ( $dropzone.length ) {
			initUploadDropzone();
		}

		initUrlImport();
		initServerPathImport();
		foreignImport = initForeignImport();
		continueUnfinishedRestore();

		/**
		 * A restore stops when its page is left or reloaded (the browser runs its steps). Back on this page it
		 * continues where it stopped (RestoreManager::unfinished(), since 1.3.2).
		 */
		function continueUnfinishedRestore() {
			var job = $( '#wpbp-unfinished-restore' ).data( 'restore' );

			if ( job && job.id ) {
				resumeRestore( job );
			}
		}

		function resumeRestore( job ) {
			restoreContext = { jobId: job.id, backupId: null, encryptionPassword: '' };
			restoreJobId = job.id;
			restoreModal = wpbpRestoreModal( job.mode || 'full' );
			restoreModal.onCancel = requestRestoreCancel;
			restoreModal.$body.find( '.wpbp-modal-sub' ).text( wpbpT( 'This restore stopped when its page was closed or reloaded. It continues now: keep this window open until it finishes.' ) );
			restoreModal.update( { status: 'running', progress: job.progress, current_step: job.current_step } );
			wpbpKeepPageOpen( 'restore', true );

			// Send nothing until nobody has run the restore for a while (12 s; 30 s where steps can't be locked): the step
			// the closed page sent has ended, and a restore another window is running isn't taken over. Then take it over
			// in one write (claim): of two pages asking at once, only one goes on (RestoreManager::resume_idle()).
			var idleFor = function ( seconds ) {
				window.setTimeout( function () {
					$.post( wpbpAdmin.ajaxUrl, { action: 'wpbp_restore_poll', _wpbp_nonce: wpbpAdmin.nonce, job_id: job.id, claim: 1 } ).done( function ( response ) {
						var state = response && response.success ? response.data : null;
						var idle = state ? parseInt( state.idle, 10 ) || 0 : 0;
						var needed = state ? parseInt( state.idle_needed, 10 ) || 30 : 30;

						if ( ! state || 'running' !== state.status || state.claimed ) {
							return pollRestoreJob( job.id ); // Ended meanwhile, or this page has it now: on from here.
						}

						restoreModal.update( state );
						idleFor( idle >= needed ? needed : needed - idle ); // Another page has just taken it, or a step ran lately.
					} ).fail( function () {
						idleFor( 10 );
					} );
				}, Math.max( 1, seconds ) * 1000 );
			};

			idleFor( parseInt( job.wait, 10 ) || 0 );
		}

		if ( $importSourceGrid.length ) {
			showImportSourceCard( $importSourceGrid.find( '.is-selected' ).data( 'value' ) || 'upload' );

			$importSourceGrid.on( 'click', '.wpbp-selectable-card', function () {
				showImportSourceCard( $( this ).data( 'value' ) );
			} );
		}

		function showImportSourceCard( source ) {
			// Every source panel (including ones added by add-ons) declares its
			// source in data-source.
			$( '.wpbp-import-source-panel' ).each( function () {
				$( this ).prop( 'hidden', $( this ).data( 'source' ) !== source );
			} );
			$summary.prop( 'hidden', true );
		}

		/**
		 * Shared tail for the cloud/URL/server-path import sources — their
		 * AJAX responses all match UploadAjax::finalize()'s shape (job_id +
		 * manifest/metadata/changes/site_url/destination_prefix), so the
		 * same Archive Summary flow used by upload/local restore applies.
		 */
		window.wpbpUI.importResponse = function ( response ) {
			return handleImportResponse( response );
		};

		/**
		 * An imported archive (upload, URL or server path) is encrypted: ask
		 * for its password, check it on the server (wpbp_upload_unlock), then
		 * continue to the review screen. The password stays in memory and is
		 * sent with the restore steps; it is never stored.
		 */
		function promptBackupPassword( jobId, onUnlocked ) {
			var modal = wpbpModal( { title: wpbpAdmin.i18n.encryptedUploadTitle, dismissable: true } );
			var $error = $( '<p class="wpbp-limit-note" role="alert"></p>' ).hide();
			var $input = $( '<input type="password" class="regular-text" autocomplete="off" />' ).attr( 'id', 'wpbp-upload-password' );
			var $label = $( '<label></label>' ).attr( 'for', 'wpbp-upload-password' ).text( wpbpAdmin.i18n.encryptedUploadLabel );
			var $submit = $( '<button type="button" class="button button-primary"></button>' ).text( wpbpAdmin.i18n.encryptedUploadSubmit );

			modal.$body.append( $( '<p></p>' ).append( $label ), $( '<p></p>' ).append( $input ), $error );
			modal.$footer.append( $submit );
			$input.trigger( 'focus' );

			function unlock() {
				var password = $input.val();

				if ( ! password ) {
					return $input.trigger( 'focus' );
				}

				$submit.prop( 'disabled', true );
				$error.hide();

				$.post( wpbpAdmin.ajaxUrl, {
					action: 'wpbp_upload_unlock',
					_wpbp_nonce: wpbpAdmin.nonce,
					job_id: jobId,
					encryption_password: password
				} ).done( function ( response ) {
					$submit.prop( 'disabled', false );

					if ( ! response.success ) {
						$error.text( ( response.data && response.data.message ) || wpbpAdmin.i18n.genericError ).show();
						return $input.trigger( 'select' );
					}

					modal.close();
					if ( 'function' === typeof onUnlocked ) {
						onUnlocked();
					}
					restoreContext = { jobId: response.data.job_id, backupId: null, encryptionPassword: password };
					showSummary( response.data.metadata, response.data.manifest, response.data.changes, response.data.site_url, response.data.destination_prefix, { wp: response.data.destination_wp, php: response.data.destination_php, core: response.data.core_version } );
				} ).fail( function ( xhr ) {
					$submit.prop( 'disabled', false );
					$error.text( wpbpXhrMessage( xhr ) ).show();
				} );
			}

			$submit.on( 'click', unlock );
			$input.on( 'keydown', function ( event ) {
				if ( 13 === event.which ) {
					event.preventDefault();
					unlock();
				}
			} );
		}

		function handleImportResponse( response ) {
			// An encrypted backup from a URL or a server path: ask for its password.
			if ( ! response.success && response.data && response.data.requires_password && response.data.job_id ) {
				promptBackupPassword( response.data.job_id );
				return false;
			}

			if ( ! response.success ) {
				wpbpToast( response.data && response.data.message || wpbpAdmin.i18n.genericError || 'An error occurred.', 'error' );
				return false;
			}

			restoreContext = { jobId: response.data.job_id, backupId: null, encryptionPassword: '' };
			showSummary( response.data.metadata, response.data.manifest, response.data.changes, response.data.site_url, response.data.destination_prefix, { wp: response.data.destination_wp, php: response.data.destination_php, core: response.data.core_version } );
			return true;
		}

		/**
		 * Import / Restore → Other Backup Plugins. The files another plugin
		 * made are uploaded into one import set (the same chunked, resumable
		 * protocol as .wbp uploads), analysed, converted on the server in
		 * bounded steps, and then shown on the usual review screen.
		 */
		function initForeignImport() {
			var $card = $( '#wpbp-foreign-card' );

			if ( ! $card.length ) {
				return null;
			}

			var i18n = wpbpAdmin.i18n;
			var EXTENSIONS = /\.(wpress|zip|daf|tar|gz|tgz|bz2|sql|crypt)$/i;
			var MAX_RETRIES = 6;
			var $dropzone = $( '#wpbp-foreign-dropzone' );
			var $input = $( '#wpbp-foreign-input' );
			var $list = $( '#wpbp-foreign-files' );
			var $result = $( '#wpbp-foreign-result' );
			var $found = $( '#wpbp-found-box' );
			var $foundList = $( '#wpbp-found-list' );
			var $callout = $( '#wpbp-found-callout' );
			var state = { setId: null, items: [], busy: false, converting: false, jobId: null };

			function post( action, data, timeout ) {
				return $.ajax( {
					url: wpbpAdmin.ajaxUrl,
					type: 'POST',
					data: $.extend( { action: action, _wpbp_nonce: wpbpAdmin.nonce }, data || {} ),
					timeout: timeout || 60000
				} );
			}

			function errorOf( response, xhr ) {
				var data = ( response && response.data ) || ( xhr && xhr.responseJSON && xhr.responseJSON.data );
				return ( data && data.message ) || '';
			}

			// -- Choosing files ---------------------------------------------------

			function openPicker() {
				if ( ! state.converting ) {
					$input[ 0 ].click();
				}
			}

			$dropzone.on( 'click', function ( e ) {
				if ( e.target !== $input[ 0 ] ) {
					openPicker();
				}
			} ).on( 'keydown', function ( e ) {
				if ( 13 === e.keyCode || 32 === e.keyCode ) {
					e.preventDefault();
					openPicker();
				}
			} ).on( 'dragover dragenter', function ( e ) {
				e.preventDefault();
				$dropzone.addClass( 'is-dragover' );
			} ).on( 'dragleave drop', function () {
				$dropzone.removeClass( 'is-dragover' );
			} ).on( 'drop', function ( e ) {
				e.preventDefault();
				addFiles( e.originalEvent.dataTransfer.files );
			} );

			$input.on( 'change', function () {
				addFiles( this.files );
				this.value = '';
			} );

			$( window ).on( 'beforeunload', function ( e ) {
				if ( state.busy || state.converting ) {
					e.preventDefault();
					e.returnValue = i18n.foreignLeaveWarning;
					return i18n.foreignLeaveWarning;
				}
			} );

			function addFiles( files ) {
				var rejected = [];

				if ( state.converting || ! files || ! files.length ) {
					return;
				}

				Array.prototype.forEach.call( files, function ( file ) {
					if ( ! EXTENSIONS.test( file.name ) ) {
						rejected.push( file.name );
						return;
					}

					// The same file twice: keep the copy already there.
					if ( state.items.some( function ( item ) {
						return item.name === file.name && item.size === file.size && 'error' !== item.status;
					} ) ) {
						return;
					}

					addItem( { file: file, name: file.name, size: file.size, status: 'queued' } );
				} );

				if ( rejected.length ) {
					wpbpToast( wpbpFormat( i18n.foreignRejected, rejected.join( ', ' ) ), 'error' );
				}

				pump();
			}

			function addItem( item ) {
				item.offset = 0;
				item.retries = 0;
				item.uploadId = null;
				item.xhr = null;
				item.$row = $( '<li class="wpbp-foreign-file"></li>' )
					.append( $( '<span class="wpbp-foreign-file-icon" aria-hidden="true"></span>' ).html( wpbpIcon( 'archive' ) ) )
					.append(
						$( '<span class="wpbp-foreign-file-text"></span>' )
							.append( $( '<strong class="wpbp-foreign-file-name"></strong>' ).text( item.name ) )
							.append( $( '<span class="wpbp-foreign-file-meta"></span>' ) )
							.append( $( '<span class="wpbp-meter" aria-hidden="true"><span class="wpbp-meter-fill"></span></span>' ) )
					)
					.append( $( '<button type="button" class="button button-small wpbp-foreign-file-retry" hidden></button>' ).text( i18n.foreignTryAgain ) )
					.append(
						$( '<button type="button" class="wpbp-foreign-file-remove"></button>' )
							.attr( 'aria-label', wpbpFormat( i18n.foreignRemove, item.name ) )
							.html( wpbpIcon( 'x' ) )
					)
					.appendTo( $list );

				item.$row.find( '.wpbp-foreign-file-retry' ).on( 'click', function () {
					item.status = 'queued';
					item.retries = 0;
					setRow( item );
					pump();
				} );

				item.$row.find( '.wpbp-foreign-file-remove' ).on( 'click', function () {
					removeItem( item );
				} );

				state.items.push( item );
				$card.addClass( 'has-files' );
				$list.prop( 'hidden', false );
				$result.prop( 'hidden', true ).empty();
				setRow( item );
			}

			function setRow( item, text ) {
				var labels = {
					queued: i18n.foreignQueued,
					uploading: i18n.uploading,
					retrying: text,
					done: item.found ? i18n.foreignOnServer : i18n.foreignUploaded,
					error: text || i18n.uploadFailed
				};
				var pct = 'done' === item.status ? 100 : Math.floor( ( item.offset / Math.max( 1, item.size ) ) * 100 );
				var meta = [ 'uploading' === item.status ? wpbpFormat( i18n.uploadOf, formatBytes( item.offset ), formatBytes( item.size ) ) : formatBytes( item.size ) ];

				if ( labels[ item.status ] ) {
					meta.push( labels[ item.status ] + ( 'uploading' === item.status ? ' · ' + pct + '%' : '' ) );
				}

				item.$row.attr( 'data-state', item.status );
				item.$row.find( '.wpbp-foreign-file-meta' ).text( meta.join( ' · ' ) );
				item.$row.find( '.wpbp-meter-fill' ).css( 'width', pct + '%' );
				item.$row.find( '.wpbp-foreign-file-retry' ).prop( 'hidden', 'error' !== item.status );
				item.$row.find( '.wpbp-foreign-file-remove' ).prop( 'hidden', state.converting );
			}

			function removeItem( item ) {
				if ( 'uploading' === item.status || 'retrying' === item.status ) {
					item.status = 'removed';
					if ( item.xhr ) {
						item.xhr.abort();
					}
					if ( item.uploadId ) {
						post( 'wpbp_upload_cancel', { upload_id: item.uploadId } );
					}
					state.busy = false;
				} else if ( 'done' === item.status && state.setId ) {
					post( 'wpbp_foreign_remove_file', { set_id: state.setId, file: item.stored || item.name } );
				}

				item.status = 'removed';
				item.$row.remove();
				state.items = state.items.filter( function ( other ) {
					return other !== item;
				} );
				$list.prop( 'hidden', ! state.items.length );
				$card.toggleClass( 'has-files', !! state.items.length );
				$result.prop( 'hidden', true ).empty();
				pump();
			}

			// -- Uploading, one file after another ---------------------------------

			function pump() {
				if ( state.busy || state.converting ) {
					return;
				}

				var next = state.items.filter( function ( item ) {
					return 'queued' === item.status;
				} )[ 0 ];

				if ( next ) {
					state.busy = true;
					return upload( next );
				}

				if ( state.items.length && state.items.every( function ( item ) {
					return 'done' === item.status;
				} ) ) {
					analyze();
				}
			}

			function finishItem( item, status, message ) {
				if ( 'removed' === item.status ) {
					return;
				}

				item.status = status;
				item.xhr = null;
				setRow( item, message );
				state.busy = false;
				pump();
			}

			function upload( item ) {
				item.status = 'uploading';
				setRow( item );

				// A failed file that already has a session resumes from what the server has.
				if ( item.uploadId ) {
					return resync( item );
				}

				item.offset = 0;

				post( 'wpbp_upload_init', { set_id: state.setId || 'new', filename: item.name, total_size: item.size } ).done( function ( response ) {
					if ( 'removed' === item.status ) {
						return;
					}
					if ( ! response || ! response.success ) {
						return finishItem( item, 'error', errorOf( response ) );
					}

					state.setId = response.data.set_id || state.setId;
					item.uploadId = response.data.upload_id;
					item.chunkSize = Math.max( 262144, Math.min( 8388608, parseInt( response.data.max_chunk_size, 10 ) || 1048576 ) );
					sendChunk( item );
				} ).fail( function ( xhr ) {
					finishItem( item, 'error', errorOf( null, xhr ) );
				} );
			}

			function sendChunk( item ) {
				if ( 'removed' === item.status ) {
					return;
				}

				if ( item.offset >= item.size ) {
					return finalize( item );
				}

				var offset = item.offset;
				var blob = item.file.slice( offset, offset + item.chunkSize );
				var formData = new FormData();

				formData.append( 'action', 'wpbp_upload_chunk' );
				formData.append( '_wpbp_nonce', wpbpAdmin.nonce );
				formData.append( 'upload_id', item.uploadId );
				formData.append( 'offset', offset );
				formData.append( 'chunk', blob );

				item.xhr = $.ajax( {
					url: wpbpAdmin.ajaxUrl,
					type: 'POST',
					data: formData,
					processData: false,
					contentType: false,
					timeout: 180000
				} ).done( function ( response ) {
					if ( 'removed' === item.status ) {
						return;
					}
					if ( ! response || ! response.success ) {
						return retryOrFail( item, errorOf( response ) );
					}

					item.retries = 0;
					item.offset = parseInt( response.data.received_bytes, 10 ) || ( offset + blob.size );
					item.status = 'uploading';
					setRow( item );
					sendChunk( item );
				} ).fail( function ( xhr, textStatus ) {
					if ( 'removed' !== item.status && 'abort' !== textStatus ) {
						retryOrFail( item, errorOf( null, xhr ) );
					}
				} );
			}

			function retryOrFail( item, message ) {
				if ( item.retries >= MAX_RETRIES ) {
					return finishItem( item, 'error', message || i18n.uploadInterrupted );
				}

				item.retries++;
				var delay = Math.min( 30, Math.pow( 2, item.retries ) );
				item.status = 'retrying';
				setRow( item, wpbpFormat( i18n.uploadRetrying, delay, item.retries, MAX_RETRIES ) );
				window.setTimeout( function () {
					resync( item );
				}, delay * 1000 );
			}

			function resync( item ) {
				if ( 'removed' === item.status ) {
					return;
				}

				post( 'wpbp_upload_status', { upload_id: item.uploadId } ).done( function ( response ) {
					if ( response && response.success ) {
						item.offset = parseInt( response.data.received_bytes, 10 ) || 0;
						item.status = 'uploading';
						setRow( item );
						return sendChunk( item );
					}
					// The session is gone (expired): the next try starts this file over.
					item.uploadId = null;
					finishItem( item, 'error', errorOf( response ) || i18n.uploadInterrupted );
				} ).fail( function () {
					retryOrFail( item );
				} );
			}

			function finalize( item ) {
				setRow( item );

				post( 'wpbp_upload_finalize', { upload_id: item.uploadId }, 180000 ).done( function ( response ) {
					if ( ! response || ! response.success ) {
						item.uploadId = null;
						return finishItem( item, 'error', errorOf( response ) );
					}

					item.stored = response.data.file;
					item.uploadId = null;
					finishItem( item, 'done' );
				} ).fail( function ( xhr ) {
					finishItem( item, 'error', errorOf( null, xhr ) || i18n.uploadValidateFailed );
				} );
			}

			// -- What is it? -------------------------------------------------------

			function resultHead( icon, kind, kicker, title, line ) {
				return $( '<div class="wpbp-foreign-found"></div>' ).addClass( 'is-' + kind )
					.append( $( '<span class="wpbp-foreign-found-icon" aria-hidden="true"></span>' ).html( wpbpIcon( icon ) ) )
					.append(
						$( '<span class="wpbp-found-text"></span>' )
							.append( $( '<span class="wpbp-foreign-kicker"></span>' ).text( kicker ) )
							.append( $( '<strong></strong>' ).text( title ) )
							.append( line ? $( '<span class="wpbp-foreign-found-line"></span>' ).text( line ) : null )
					);
			}

			function button( label, primary, handler ) {
				return $( '<button type="button" class="button"></button>' )
					.addClass( primary ? 'button-primary' : '' )
					.text( label )
					.on( 'click', handler );
			}

			function showResult( $content, actions ) {
				$result.empty().append( $content );

				if ( actions && actions.length ) {
					$result.append( $( '<div class="wpbp-foreign-actions"></div>' ).append( actions ) );
				}

				$result.prop( 'hidden', false );
			}

			function analyze() {
				showResult( resultHead( 'refresh', 'loading', i18n.foreignAnalyzing, '' ) );

				post( 'wpbp_foreign_analyze', { set_id: state.setId }, 120000 ).done( function ( response ) {
					if ( ! response || ! response.success ) {
						return showProblem( i18n.foreignNotUsable, errorOf( response ) );
					}

					var data = response.data;
					var line = [
						data.site_url || i18n.foreignUnknownSite,
						data.wp_version ? wpbpFormat( i18n.envWp, data.wp_version ) : '',
						wpbpFormat( i18n.foreignFilesLine, wpbpNumber( data.files.length ), formatBytes( data.total ) )
					].filter( Boolean ).join( ' · ' );
					var $content = $( '<div></div>' ).append( resultHead( 'check-circle', 'success', i18n.foreignFound, data.name, line ) );
					var $notes = $( '<ul class="wpbp-summary-notes"></ul>' );

					( data.warnings || [] ).forEach( function ( warning ) {
						$( '<li class="wpbp-note is-warning"></li>' )
							.append( $( '<span class="wpbp-note-icon"></span>' ).html( wpbpIcon( 'alert' ) ) )
							.append( $( '<span class="wpbp-note-text"></span>' ).text( warning ) )
							.appendTo( $notes );
					} );

					if ( $notes.children().length ) {
						$content.append( $notes );
					}

					$content.append( $( '<p class="wpbp-foreign-help"></p>' ).text( i18n.foreignPrepareHelp ) );

					showResult( $content, [
						button( i18n.foreignPrepare, true, convert ),
						button( i18n.foreignAddMore, false, openPicker ),
						button( i18n.foreignStartOver, false, startOver )
					] );
				} ).fail( function ( xhr ) {
					showProblem( i18n.foreignNotUsable, errorOf( null, xhr ) || i18n.genericError );
				} );
			}

			function showProblem( title, message, retry ) {
				var actions = [];

				if ( retry ) {
					actions.push( button( i18n.foreignTryAgain, true, retry ) );
				} else {
					actions.push( button( i18n.foreignAddMore, true, openPicker ) );
				}
				actions.push( button( i18n.foreignStartOver, false, startOver ) );

				showResult( resultHead( 'alert', 'error', title, message || i18n.genericError ), actions );
			}

			// -- Converting ----------------------------------------------------------

			function setConverting( on ) {
				state.converting = on;
				$card.toggleClass( 'is-converting', on );
				$dropzone.attr( 'aria-disabled', on ? 'true' : null );
				state.items.forEach( function ( item ) {
					setRow( item );
				} );
			}

			function convert() {
				var $panel = $( '<div class="wpbp-upload-panel" data-state="validating"></div>' )
					.append(
						$( '<div class="wpbp-upload-file"></div>' )
							.append( $( '<span class="wpbp-upload-file-icon" aria-hidden="true"></span>' ).html( wpbpIcon( 'refresh' ) ) )
							.append(
								$( '<span class="wpbp-upload-file-text"></span>' )
									.append( $( '<strong class="wpbp-upload-name"></strong>' ).text( i18n.foreignPreparing ) )
									.append( $( '<span class="wpbp-upload-meta"></span>' ).text( i18n.foreignPreparingNote ) )
							)
							.append( $( '<span class="wpbp-upload-percent" aria-hidden="true">0%</span>' ) )
					)
					.append( '<div class="wpbp-meter" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><div class="wpbp-meter-fill"></div></div>' )
					.append( $( '<p class="wpbp-upload-status" role="status" aria-live="polite"></p>' ).append( '<span class="wpbp-status-dot" aria-hidden="true"></span>' ).append( $( '<span class="wpbp-progress-status"></span>' ) ) );

				$panel.find( '.wpbp-meter' ).attr( 'aria-label', i18n.foreignPreparing );
				showResult( $panel );
				setConverting( true );

				post( 'wpbp_foreign_convert_start', { set_id: state.setId }, 120000 ).done( function ( response ) {
					if ( ! response || ! response.success ) {
						setConverting( false );
						return showProblem( i18n.foreignFailed, errorOf( response ), convert );
					}

					state.jobId = response.data.job_id;
					$panel.attr( 'data-state', 'uploading' );
					step( $panel, 0 );
				} ).fail( function ( xhr ) {
					setConverting( false );
					showProblem( i18n.foreignFailed, errorOf( null, xhr ) || i18n.genericError, convert );
				} );
			}

			function step( $panel, attempt ) {
				post( 'wpbp_foreign_convert_process', { job_id: state.jobId }, 180000 ).done( function ( response ) {
					if ( ! response || ! response.success ) {
						setConverting( false );
						return showProblem( i18n.foreignFailed, errorOf( response ), convert );
					}

					var data = response.data;
					var pct = Math.max( 0, Math.min( 100, parseInt( data.progress, 10 ) || 0 ) );

					$panel.attr( 'data-state', 'uploading' );
					$panel.find( '.wpbp-meter-fill' ).css( 'width', pct + '%' );
					$panel.find( '.wpbp-meter' ).attr( 'aria-valuenow', pct );
					$panel.find( '.wpbp-upload-percent' ).text( pct + '%' );
					$panel.find( '.wpbp-progress-status' ).text( data.current_step || '' );

					if ( 'completed' === data.status ) {
						return converted( data.restore || {} );
					}

					if ( 'failed' === data.status ) {
						setConverting( false );
						return showProblem( i18n.foreignFailed, data.error_message, convert );
					}

					// "busy": the step before is still running on the server.
					window.setTimeout( function () {
						step( $panel, 0 );
					}, data.busy ? 3000 : 0 );
				} ).fail( function ( xhr ) {
					if ( attempt >= MAX_RETRIES ) {
						setConverting( false );
						return showProblem( i18n.foreignFailed, errorOf( null, xhr ) || i18n.foreignInterrupted, function () {
							setConverting( true );
							step( $panel, 0 );
						} );
					}

					var delay = Math.min( 30, Math.pow( 2, attempt + 1 ) );
					$panel.attr( 'data-state', 'retrying' );
					$panel.find( '.wpbp-progress-status' ).text( wpbpFormat( i18n.uploadRetrying, delay, attempt + 1, MAX_RETRIES ) );
					window.setTimeout( function () {
						step( $panel, attempt + 1 );
					}, delay * 1000 );
				} );
			}

			function converted( restore ) {
				setConverting( false );
				state.setId = null; // The server removed the uploaded files once converted.
				state.items = [];
				$list.empty().prop( 'hidden', true );
				$card.addClass( 'is-converted' );

				showResult(
					resultHead( 'check-circle', 'success', i18n.foreignReadyKicker, i18n.foreignReady ),
					[ button( i18n.foreignStartOver, false, startOver ) ]
				);

				handleImportResponse( { success: true, data: restore } );
			}

			function startOver() {
				state.items.slice().forEach( function ( item ) {
					if ( 'uploading' === item.status || 'retrying' === item.status ) {
						removeItem( item );
					}
				} );

				if ( state.setId ) {
					post( 'wpbp_foreign_discard', { set_id: state.setId } );
				}

				state = { setId: null, items: [], busy: false, converting: false, jobId: null };
				$list.empty().prop( 'hidden', true );
				$result.prop( 'hidden', true ).empty();
				$card.removeClass( 'is-converted is-converting has-files' );
				$summary.prop( 'hidden', true );
			}

			function show() {
				$importSourceGrid.find( '[data-value="plugins"]' ).trigger( 'click' );
			}

			// -- Backups other plugins left on this server ---------------------------

			function loadFound() {
				post( 'wpbp_foreign_found', {}, 90000 ).done( function ( response ) {
					renderFound( response && response.success ? response.data.sets || [] : [] );
				} );
			}

			function renderFound( sets ) {
				var names = [];

				$foundList.empty();
				$found.prop( 'hidden', ! sets.length );
				$callout.prop( 'hidden', ! sets.length );
				$importSourceGrid.find( '[data-value="plugins"] .wpbp-found-count' ).remove();

				if ( ! sets.length ) {
					return;
				}

				sets.forEach( function ( set ) {
					if ( -1 === names.indexOf( set.name ) ) {
						names.push( set.name );
					}

					var $logo = set.monogram
						? $( '<span class="wpbp-foreign-logo" aria-hidden="true"></span>' ).toggleClass( 'is-long', set.monogram.length > 2 ).text( set.monogram )
						: $( '<span class="wpbp-foreign-logo is-generic" aria-hidden="true"></span>' ).html( wpbpIcon( 'file' ) );
					var files = 1 === set.files ? i18n.foundFile : wpbpFormat( i18n.foundFiles, wpbpNumber( set.files ) );
					var $use = $( '<button type="button" class="button"></button>' ).text( i18n.foundUse );
					var when = set.date;

					// In the viewer's time, as every backup list (the server's text is site time).
					try {
						if ( set.date_utc && window.Intl && Intl.DateTimeFormat && ! isNaN( new Date( set.date_utc ).getTime() ) ) {
							when = new Intl.DateTimeFormat( undefined, { dateStyle: 'medium', timeStyle: 'short' } ).format( new Date( set.date_utc ) );
						}
					} catch ( e ) {} // eslint-disable-line no-empty

					$use.attr( 'aria-label', set.name + ', ' + when + ': ' + i18n.foundUse );
					$use.on( 'click', function () {
						useFound( set, $use );
					} );

					$( '<li class="wpbp-found-item"></li>' )
						.append( $logo )
						.append(
							$( '<span class="wpbp-found-text"></span>' )
								.append( $( '<strong></strong>' ).text( set.name ) )
								.append( $( '<span class="wpbp-found-meta"></span>' ).text( [ when, formatBytes( set.size ), files ].join( ' · ' ) ) )
								.append( $( '<code class="wpbp-found-folder"></code>' ).text( set.folder ) )
						)
						.append( $use )
						.appendTo( $foundList );
				} );

				$callout.find( '.wpbp-found-callout-text' ).text(
					1 === sets.length ? wpbpFormat( i18n.foundOne, sets[ 0 ].name ) : wpbpFormat( i18n.foundMany, wpbpNumber( sets.length ), names.join( ', ' ) )
				);
				$importSourceGrid.find( '[data-value="plugins"]' ).append(
					$( '<span class="wpbp-found-count"></span>' ).text( wpbpFormat( i18n.foundBadge, wpbpNumber( sets.length ) ) )
				);
			}

			function useFound( set, $use ) {
				if ( state.busy || state.converting ) {
					return;
				}

				$foundList.find( 'button' ).prop( 'disabled', true );

				post( 'wpbp_foreign_found_use', { found_id: set.id } ).done( function ( response ) {
					$foundList.find( 'button' ).prop( 'disabled', false );

					if ( ! response || ! response.success ) {
						wpbpToast( errorOf( response ) || i18n.foreignNotUsable, 'error' );
						return loadFound();
					}

					startOver();
					state.setId = response.data.set_id;
					response.data.files.forEach( function ( file ) {
						addItem( { file: null, name: file.name, size: parseInt( file.size, 10 ) || 0, status: 'done', stored: file.name, found: true } );
					} );
					pump();
					$list[ 0 ].scrollIntoView( { behavior: 'smooth', block: 'center' } );
				} ).fail( function ( xhr ) {
					$foundList.find( 'button' ).prop( 'disabled', false );
					wpbpToast( wpbpXhrMessage( xhr ) || errorOf( null, xhr ), 'error' );
					$use.trigger( 'focus' );
				} );
			}

			$( '#wpbp-found-show' ).on( 'click', function () {
				show();
				$found[ 0 ].scrollIntoView( { behavior: 'smooth', block: 'start' } );
				$foundList.find( 'button' ).first().trigger( 'focus', { preventScroll: true } );
			} );

			loadFound();

			return {
				accepts: function ( name ) {
					return EXTENSIONS.test( name );
				},
				// Files dropped on the .wbp uploader that belong here.
				handOver: function ( files ) {
					show();
					addFiles( files );
				},
				// A .wpress the .wbp uploader already sent (UploadAjax::finalize_into_set).
				adopt: function ( data ) {
					show();
					startOver();
					state.setId = data.foreign_set;
					addItem( { file: null, name: data.file, size: parseInt( data.size, 10 ) || 0, status: 'done', stored: data.file } );
					pump();
				}
			};
		}

		function initUrlImport() {
			var $fetchBtn = $( '#wpbp-url-import-fetch' );

			if ( ! $fetchBtn.length ) {
				return;
			}

			$fetchBtn.on( 'click', function () {
				fetchUrlImport( $( '#wpbp-url-import-input' ).val(), false );
			} );

			function fetchUrlImport( url, allowHttp ) {
				$fetchBtn.prop( 'disabled', true );

				$.post( wpbpAdmin.ajaxUrl, {
					action: 'wpbp_import_url_fetch',
					_wpbp_nonce: wpbpAdmin.nonce,
					url: url,
					allow_http: allowHttp ? 1 : 0
				} ).done( function ( response ) {
					if ( ! response.success ) {
						$fetchBtn.prop( 'disabled', false );

						if ( response.data && response.data.requires_http_confirmation ) {
							return wpbpConfirm( { title: wpbpAdmin.i18n.insecureUrlTitle, message: response.data.message, confirmLabel: wpbpAdmin.i18n.continueAnyway } ).then( function () {
								fetchUrlImport( url, true );
							} );
						}

						return wpbpToast( response.data && response.data.message || wpbpAdmin.i18n.genericError, 'error' );
					}

					$fetchBtn.prop( 'disabled', false );
					handleImportResponse( response );
				} ).fail( function ( xhr ) {
					$fetchBtn.prop( 'disabled', false );
					wpbpToast( wpbpXhrMessage( xhr ), 'error' );
				} );
			}
		}

		function initServerPathImport() {
			var $fetchBtn = $( '#wpbp-server-path-import-fetch' );

			if ( ! $fetchBtn.length ) {
				return;
			}

			$fetchBtn.on( 'click', function () {
				$fetchBtn.prop( 'disabled', true );

				$.post( wpbpAdmin.ajaxUrl, {
					action: 'wpbp_import_server_path',
					_wpbp_nonce: wpbpAdmin.nonce,
					path: $( '#wpbp-server-path-import-input' ).val()
				} ).done( function ( response ) {
					$fetchBtn.prop( 'disabled', false );
					handleImportResponse( response );
				} ).fail( function ( xhr ) {
					$fetchBtn.prop( 'disabled', false );
					wpbpToast( wpbpXhrMessage( xhr ), 'error' );
				} );
			} );
		}

		function initLocalRestore() {
			var $localNotice = $localCard.find( '.wpbp-backup-browser-notice' );

			function showLocalNotice( message, type ) {
				if ( ! $localNotice.length || ! message ) {
					return;
				}
				$localNotice
					.removeClass( 'wpbp-is-hidden is-error is-success' )
					.addClass( 'error' === type ? 'is-error' : ( 'success' === type ? 'is-success' : '' ) )
					.text( message );
			}

			// Preview / Restore a chosen local backup → Archive Summary flow.
			$localCard.on( 'click', '.wpbp-local-restore', function () {
				var $row = $( this ).closest( 'tr' );
				var backupId = $row.data( 'backup-id' );
				var password = $( '#wpbp-local-restore-password' ).val();

				$.post( wpbpAdmin.ajaxUrl, {
					action: 'wpbp_restore_preview',
					_wpbp_nonce: wpbpAdmin.nonce,
					backup_id: backupId,
					encryption_password: password
				} ).done( function ( response ) {
					if ( ! response.success ) {
						return showLocalNotice( ( response.data && response.data.message ) || wpbpAdmin.i18n.genericError, 'error' );
					}

					restoreContext = { jobId: null, backupId: backupId, encryptionPassword: password };
					showSummary( response.data.metadata, response.data.manifest, response.data.changes, response.data.site_url, response.data.destination_prefix, { wp: response.data.destination_wp, php: response.data.destination_php, core: response.data.core_version } );
				} ).fail( function ( xhr ) {
					showLocalNotice( wpbpXhrMessage( xhr ), 'error' );
				} );
			} );

			// Verify a local backup (read-only) — allowed on locked backups.
			// Same detailed, modal-based verify as the Backup Browser (Part B),
			// including the encrypted-backup password prompt.
			$localCard.on( 'click', '.wpbp-local-verify', function () {
				var $row = $( this ).closest( 'tr' );
				wpbpRunVerify( {
					backupId: $row.data( 'backup-id' ),
					encrypted: 1 === parseInt( $row.attr( 'data-encrypted' ), 10 ),
					$row: $row
				} );
			} );

			// Restore in the Backup Browser: the review of that backup opens straight away (an encrypted backup asks
			// for its password first). Not while a restore that stopped is carried on.
			var $chosen = $localCard.find( 'tr.wpbp-row-highlight' ).first();

			if ( $chosen.length && ! $( '#wpbp-unfinished-restore' ).length ) {
				if ( 1 === parseInt( $chosen.attr( 'data-encrypted' ), 10 ) ) {
					showLocalNotice( wpbpT( 'This backup is encrypted. Enter its password, then choose Review and restore.' ) );
					$( '#wpbp-local-restore-password' ).trigger( 'focus' );
				} else {
					$chosen.find( '.wpbp-local-restore:not(:disabled)' ).trigger( 'click' );
				}
			}
		}

		/**
		 * The "Review before you restore" screen: where the backup comes
		 * from and goes to, what's inside, what will change, and which parts
		 * can be restored. Everything is rendered as text (never HTML).
		 */
		function showSummary( metadata, manifest, changes, currentSiteUrl, destinationPrefix, destination ) {
			var i18n = wpbpAdmin.i18n;
			var hasDb = !! manifest.contains_database;
			var hasFiles = !! manifest.contains_files;

			metadata = metadata || {};
			manifest = manifest || {};
			changes = changes || {};
			destination = destination || {};

			var tables = changes.tables || [];
			var plugins = changes.plugins || [];
			var themes = changes.themes || [];
			var media = parseInt( changes.uploads_count, 10 ) || 0;
			var files = parseInt( changes.files_count || metadata.file_count, 10 ) || 0;

			var srcUrl = String( metadata.site_url || '' ).replace( /\/+$/, '' );
			var dstUrl = String( currentSiteUrl || '' ).replace( /\/+$/, '' );

			// Heading.
			$( '#wpbp-summary-type' ).text( wpbpTypeLabel( manifest.backup_type ) );
			$( '#wpbp-summary-sub' ).text( [
				wpbpRelativeTime( manifest.created_at ),
				wpbpDateTime( manifest.created_at ),
				metadata.site_name || ''
			].filter( Boolean ).join( ' · ' ) );

			// From → To.
			var $route = $( '#wpbp-summary-route' );
			$route.find( '[data-route="source-url"]' ).text( srcUrl || i18n.unknownSite );
			$route.find( '[data-route="destination-url"]' ).text( dstUrl || '—' );
			$route.find( '[data-route="source-meta"]' ).text( wpbpEnvLine( metadata.wp_version, metadata.php_version, metadata.table_prefix ) );
			$route.find( '[data-route="destination-meta"]' ).text( wpbpEnvLine( destination.wp, destination.php, destinationPrefix ) );
			$route.toggleClass( 'is-same', !! srcUrl && srcUrl === dstUrl );

			// Notes.
			var notes = [];
			if ( srcUrl && dstUrl && srcUrl !== dstUrl ) {
				notes.push( [ 'info', 'globe', wpbpFormat( i18n.noteNewAddress, srcUrl, dstUrl ) ] );
			} else if ( srcUrl && dstUrl ) {
				notes.push( [ 'success', 'check-circle', i18n.noteSameSite ] );
			}
			if ( hasDb && metadata.table_prefix && destinationPrefix && metadata.table_prefix !== destinationPrefix ) {
				notes.push( [ 'info', 'database', wpbpFormat( i18n.notePrefix, metadata.table_prefix, destinationPrefix ) ] );
			}
			// WordPress's own files are only in full and files backups, and only restored over the same version.
			var hasCore = hasFiles && -1 !== [ 'full', 'files' ].indexOf( manifest.backup_type || 'full' );
			// From a newer major WordPress: a full or files-only restore waits for the update (the card, not a note).
			var needsWp = hasCore && wpbpVersionNewer( metadata.wp_version, destination.wp, 2 ) ? String( metadata.wp_version ).split( /[.-]/ ).slice( 0, 2 ).join( '.' ) : ''; // 7.2-RC3 → 7.2
			var needsLabel = needsWp ? wpbpFormat( wpbpT( 'Needs WordPress %s' ), needsWp ) : '';
			$( '#wpbp-update-first' ).prop( 'hidden', ! needsWp );
			$( '#wpbp-update-first-text' ).text( needsWp ? wpbpFormat( wpbpT( 'This backup is from WordPress %1$s and this site runs %2$s. Full restore and Files only need the update; everything else in this backup can be restored now.' ), metadata.wp_version, destination.wp ) : '' );
			if ( needsWp ) {
				// The card says it.
			} else if ( hasCore && metadata.wp_version && '' === destination.core ) {
				// RestoreManager::core_version(): WordPress was updated while it was made, or its chain has several versions.
				notes.push( [ 'info', 'shield', wpbpFormat( i18n.noteKeepsWpChain, destination.wp ) ] );
			} else if ( hasCore && metadata.wp_version && destination.wp && metadata.wp_version !== destination.wp ) {
				notes.push( [ 'info', 'shield', wpbpFormat( i18n.noteKeepsWp, metadata.wp_version, destination.wp ) ] );
			} else if ( wpbpVersionNewer( metadata.wp_version, destination.wp ) ) {
				notes.push( [ 'warning', 'alert', wpbpFormat( i18n.noteNewerWp, metadata.wp_version, destination.wp ) ] );
			}
			if ( wpbpVersionNewer( metadata.php_version, destination.php, 2 ) ) {
				notes.push( [ 'warning', 'alert', wpbpFormat( i18n.noteNewerPhp, metadata.php_version, destination.php ) ] );
			}
			if ( hasDb && metadata.is_multisite ) {
				notes.push( [ 'warning', 'alert', i18n.noteMultisite ] );
			}
			if ( metadata.note ) {
				notes.push( [ 'info', 'file', wpbpFormat( i18n.noteBackupNote, metadata.note ) ] );
			}
			// Backups converted from another plugin (Other Backup Plugins).
			( metadata.import_warnings || [] ).forEach( function ( warning ) {
				notes.push( [ 'warning', 'alert', String( warning ) ] );
			} );

			var $notes = $( '#wpbp-summary-notes' ).empty();
			notes.forEach( function ( note ) {
				$( '<li class="wpbp-note"></li>' ).addClass( 'is-' + note[ 0 ] )
					.append( $( '<span class="wpbp-note-icon"></span>' ).html( wpbpIcon( note[ 1 ] ) ) )
					.append( $( '<span class="wpbp-note-text"></span>' ).text( note[ 2 ] ) )
					.appendTo( $notes );
			} );
			$notes.prop( 'hidden', ! notes.length );

			// What's inside.
			var stats = [
				[ 'archive', i18n.statSize, metadata.total_size ? formatBytes( metadata.total_size ) : '—', '' ],
				[ 'database', i18n.statTables, hasDb ? String( tables.length || metadata.tables_exported || 0 ) : i18n.notIncluded, hasDb ? '' : 'is-muted' ],
				[ 'file', i18n.statFiles, hasFiles ? wpbpNumber( files ) : i18n.notIncluded, hasFiles ? '' : 'is-muted' ],
				[ 'image', i18n.statMedia, hasFiles ? wpbpNumber( media ) : '—', hasFiles && media ? '' : 'is-muted' ],
				[ 'plugin', i18n.statPlugins, hasFiles ? String( plugins.length ) : '—', hasFiles && plugins.length ? '' : 'is-muted' ],
				[ 'theme', i18n.statThemes, hasFiles ? String( themes.length ) : '—', hasFiles && themes.length ? '' : 'is-muted' ]
			];
			var $stats = $( '#wpbp-summary-stats' ).empty();
			stats.forEach( function ( stat ) {
				$( '<div class="wpbp-summary-stat"></div>' ).addClass( stat[ 3 ] )
					.append( $( '<span class="wpbp-summary-stat-icon"></span>' ).html( wpbpIcon( stat[ 0 ] ) ) )
					.append( $( '<span class="wpbp-summary-stat-value"></span>' ).text( stat[ 2 ] ) )
					.append( $( '<span class="wpbp-summary-stat-label"></span>' ).text( stat[ 1 ] ) )
					.appendTo( $stats );
			} );

			var $chips = $( '#wpbp-summary-chips' ).empty();
			[ [ i18n.statPlugins, plugins ], [ i18n.statThemes, themes ] ].forEach( function ( group ) {
				if ( ! group[ 1 ].length ) {
					return;
				}
				var $row = $( '<div class="wpbp-chip-row"></div>' ).append( $( '<span class="wpbp-chip-row-label"></span>' ).text( group[ 0 ] ) );
				group[ 1 ].slice( 0, 14 ).forEach( function ( name ) {
					$row.append( $( '<span class="wpbp-chip"></span>' ).text( String( name ).replace( /\.php$/, '' ) ) );
				} );
				if ( group[ 1 ].length > 14 ) {
					$row.append( $( '<span class="wpbp-chip is-more"></span>' ).text( wpbpFormat( i18n.andMore, group[ 1 ].length - 14 ) ) );
				}
				$chips.append( $row );
			} );
			$chips.prop( 'hidden', ! $chips.children().length );

			// Restore modes this backup can actually do.
			var available = {
				full: hasDb || hasFiles,
				database: hasDb,
				files: hasFiles,
				uploads: hasFiles && media > 0,
				themes: hasFiles && themes.length > 0,
				plugins: hasFiles && plugins.length > 0
			};
			var $modes = $( '#wpbp-restore-mode-grid .wpbp-selectable-card' );
			$modes.find( '.wpbp-mode-needs' ).remove();
			$modes.each( function () {
				var mode = $( this ).data( 'value' );
				var waits = !! needsWp && !! available[ mode ] && ( 'full' === mode || 'files' === mode );
				var ok = !! available[ mode ] && ! waits;
				$( this ).prop( 'disabled', ! ok ).toggleClass( 'is-waiting', waits ).attr( 'title', waits ? needsLabel : ( ok ? '' : i18n.modeUnavailable ) );
				if ( waits ) {
					$( this ).append( $( '<span class="wpbp-mode-needs"></span>' ).text( needsLabel ) );
				}
			} );
			$modes.removeClass( 'is-selected' ).attr( 'aria-checked', 'false' );
			$modes.filter( ':not(:disabled)' ).first().addClass( 'is-selected' ).attr( 'aria-checked', 'true' );
			syncNextSteps();

			// Fresh confirmation for every backup.
			$confirm.prop( 'checked', false );
			$startRestore.prop( 'disabled', true );

			$summary.prop( 'hidden', false );
			window.setTimeout( function () {
				$( 'html, body' ).animate( { scrollTop: Math.max( 0, $summary.offset().top - 48 ) }, 250 );
				// Keyboard and screen-reader users land on the review too.
				var heading = $summary.find( '.wpbp-summary-title' ).attr( 'tabindex', '-1' )[ 0 ];
				if ( heading ) {
					heading.focus( { preventScroll: true } );
				}
			}, 50 );
		}

		/** Show only the "what happens" steps that apply to the chosen mode. */
		function syncNextSteps() {
			var mode = $( '#wpbp-restore-mode-grid .is-selected' ).data( 'value' ) || 'full';
			var touchesDb = 'full' === mode || 'database' === mode;
			$( '#wpbp-next-steps-list [data-step="rollback"], #wpbp-next-steps-list [data-step="login"]' ).prop( 'hidden', ! touchesDb );
		}

		$( '#wpbp-restore-mode-grid' ).on( 'click', '.wpbp-selectable-card', function () {
			window.setTimeout( syncNextSteps, 0 );
		} );

		$( '#wpbp-summary-reset' ).on( 'click', function () {
			$summary.prop( 'hidden', true );
			restoreContext = { jobId: null, backupId: null, encryptionPassword: '' };
			$( '#wpbp-upload-progress' ).prop( 'hidden', true );
			$dropzone.prop( 'hidden', false );
			$( 'html, body' ).animate( { scrollTop: 0 }, 200 );
		} );

		function initUploadDropzone() {
			var i18n = wpbpAdmin.i18n;
			var MAX_RETRIES = 6;
			var $input = $( '#wpbp-upload-input' );
			var $progress = $( '#wpbp-upload-progress' );
			var $status = $progress.find( '.wpbp-progress-status' );
			var $name = $progress.find( '.wpbp-upload-name' );
			var $meta = $progress.find( '.wpbp-upload-meta' );
			var $percent = $progress.find( '.wpbp-upload-percent' );
			var $meter = $progress.find( '.wpbp-meter' );
			var $fill = $progress.find( '.wpbp-meter-fill' );
			var $cancel = $progress.find( '.wpbp-upload-cancel' );
			var $retry = $progress.find( '.wpbp-upload-retry' );
			var session = null;

			// Click-to-browse (Issue 09, Part F). The file input lives INSIDE
			// the dropzone, so its (programmatic) click bubbles back up here —
			// guarding on the event target avoids re-opening the picker.
			function openFilePicker() {
				if ( $input.length ) {
					$input[ 0 ].click();
				}
			}

			$dropzone.on( 'click', function ( e ) {
				if ( e.target === $input[ 0 ] ) {
					return;
				}
				openFilePicker();
			} );

			$dropzone.on( 'keydown', function ( e ) {
				if ( 13 === e.keyCode || 32 === e.keyCode ) {
					e.preventDefault();
					openFilePicker();
				}
			} );

			$dropzone.on( 'dragover dragenter', function ( e ) {
				e.preventDefault();
				$dropzone.addClass( 'is-dragover' );
			} ).on( 'dragleave drop', function () {
				$dropzone.removeClass( 'is-dragover' );
			} ).on( 'drop', function ( e ) {
				e.preventDefault();
				routeFiles( e.originalEvent.dataTransfer.files );
			} );

			$input.on( 'change', function () {
				routeFiles( this.files );
				this.value = '';
			} );

			// A .wbp is uploaded here; another plugin's backup files (.wpress,
			// .zip, …) continue under Other Backup Plugins.
			function routeFiles( files ) {
				if ( ! files || ! files.length ) {
					return;
				}

				if ( ! /\.wbp$/i.test( files[ 0 ].name ) && foreignImport && foreignImport.accepts( files[ 0 ].name ) ) {
					foreignImport.handOver( files );
					return;
				}

				startUpload( files[ 0 ] );
			}

			$cancel.on( 'click', cancelUpload );
			$retry.on( 'click', function () {
				if ( session && session.uploadId && ! session.finalizing ) {
					session.retries = 0;
					setState( 'uploading', i18n.uploadResuming );
					$retry.prop( 'hidden', true );
					$cancel.prop( 'hidden', false );
					return resync();
				}
				if ( session && session.file ) {
					startUpload( session.file );
				}
			} );

			// Leaving the page would abandon a large upload half-way.
			$( window ).on( 'beforeunload', function ( e ) {
				if ( session && session.active ) {
					e.preventDefault();
					e.returnValue = i18n.uploadLeaveWarning;
					return i18n.uploadLeaveWarning;
				}
			} );

			function setState( state, text ) {
				$progress.attr( 'data-state', state );
				$meter.toggleClass( 'is-indeterminate', 'validating' === state );
				$status.text( text || '' );
			}

			function setPercent( pct ) {
				pct = Math.max( 0, Math.min( 100, Math.floor( pct ) ) );
				$fill.css( 'width', pct + '%' );
				$meter.attr( 'aria-valuenow', pct );
				$percent.text( pct + '%' );
			}

			function describeProgress() {
				var now = Date.now();
				var samples = session.samples;
				samples.push( [ now, session.offset ] );
				while ( samples.length > 2 && now - samples[ 0 ][ 0 ] > 8000 ) {
					samples.shift();
				}
				var span = ( now - samples[ 0 ][ 0 ] ) / 1000;
				var rate = span > 0.5 ? ( session.offset - samples[ 0 ][ 1 ] ) / span : 0;
				var parts = [ wpbpFormat( i18n.uploadOf, formatBytes( session.offset ), formatBytes( session.file.size ) ) ];

				if ( rate > 0 ) {
					parts.push( formatBytes( rate ) + '/s' );
					parts.push( wpbpDuration( ( session.file.size - session.offset ) / rate ) );
				}

				return parts.join( ' · ' );
			}

			function startUpload( file ) {
				if ( ! /\.(wbp|wpress)$/i.test( file.name ) ) {
					wpbpToast( i18n.invalidBackupFile, 'error' );
					return;
				}

				if ( session && session.active ) {
					return;
				}

				session = { file: file, uploadId: null, offset: 0, retries: 0, samples: [], active: true, aborted: false, finalizing: false, xhr: null };

				$summary.prop( 'hidden', true );
				$dropzone.prop( 'hidden', true );
				$progress.prop( 'hidden', false );
				$name.text( file.name );
				$meta.text( formatBytes( file.size ) );
				$cancel.prop( 'hidden', false );
				$retry.prop( 'hidden', true );
				setPercent( 0 );
				setState( 'uploading', i18n.uploadStarting );

				$.post( wpbpAdmin.ajaxUrl, {
					action: 'wpbp_upload_init',
					_wpbp_nonce: wpbpAdmin.nonce,
					filename: file.name,
					total_size: file.size
				} ).done( function ( response ) {
					if ( session.aborted ) {
						return;
					}
					if ( ! response || ! response.success ) {
						return failUpload( response && response.data && response.data.message, true );
					}

					session.uploadId = response.data.upload_id;
					// Bigger chunks = far fewer requests for a multi-GB file,
					// within what this server accepts per request.
					session.chunkSize = Math.max( 262144, Math.min( 8388608, parseInt( response.data.max_chunk_size, 10 ) || 1048576 ) );
					setState( 'uploading', i18n.uploading );
					sendNext();
				} ).fail( function ( xhr ) {
					failUpload( xhr && xhr.responseJSON && xhr.responseJSON.data && xhr.responseJSON.data.message, true );
				} );
			}

			/**
			 * SHA-256 of a chunk as hex — only when Web Crypto is available
			 * (HTTPS or localhost). Otherwise '' and the server skips the
			 * per-chunk check (the archive is still validated at the end).
			 */
			function chunkChecksum( blob ) {
				if ( ! window.crypto || ! window.crypto.subtle || 'function' !== typeof blob.arrayBuffer ) {
					return $.Deferred().resolve( '' ).promise();
				}

				return blob.arrayBuffer().then( function ( buffer ) {
					return window.crypto.subtle.digest( 'SHA-256', buffer );
				} ).then( function ( digest ) {
					return Array.prototype.map.call( new Uint8Array( digest ), function ( byte ) {
						return byte.toString( 16 ).padStart( 2, '0' );
					} ).join( '' );
				} ).catch( function () {
					return '';
				} );
			}

			function sendNext() {
				if ( ! session || session.aborted ) {
					return;
				}

				if ( session.offset >= session.file.size ) {
					return finalizeUpload();
				}

				var offset = session.offset;
				var blob = session.file.slice( offset, offset + session.chunkSize );

				$.when( chunkChecksum( blob ) ).then( function ( checksum ) {
					if ( session.aborted ) {
						return;
					}

					var formData = new FormData();
					formData.append( 'action', 'wpbp_upload_chunk' );
					formData.append( '_wpbp_nonce', wpbpAdmin.nonce );
					formData.append( 'upload_id', session.uploadId );
					formData.append( 'offset', offset );
					formData.append( 'chunk_checksum', checksum || '' );
					formData.append( 'chunk', blob );

					session.xhr = $.ajax( {
						url: wpbpAdmin.ajaxUrl,
						type: 'POST',
						data: formData,
						processData: false,
						contentType: false,
						timeout: 180000
					} ).done( function ( response ) {
						if ( session.aborted ) {
							return;
						}
						if ( ! response || ! response.success ) {
							return retryOrFail( response && response.data && response.data.message );
						}

						session.retries = 0;
						session.offset = parseInt( response.data.received_bytes, 10 ) || ( offset + blob.size );
						setPercent( ( session.offset / session.file.size ) * 100 );
						$meta.text( describeProgress() );
						if ( 'uploading' !== $progress.attr( 'data-state' ) ) {
							setState( 'uploading', i18n.uploading );
						}
						sendNext();
					} ).fail( function ( xhr, textStatus ) {
						if ( session.aborted || 'abort' === textStatus ) {
							return;
						}
						retryOrFail( xhr && xhr.responseJSON && xhr.responseJSON.data && xhr.responseJSON.data.message );
					} );
				} );
			}

			/**
			 * A chunk failed (network drop, proxy timeout, 5xx): wait, ask the
			 * server how many bytes it really has, and carry on from there —
			 * a multi-GB upload survives a flaky connection instead of
			 * starting over.
			 */
			function retryOrFail( message ) {
				if ( session.retries >= MAX_RETRIES ) {
					return failUpload( message || i18n.uploadInterrupted, false );
				}

				session.retries++;
				var delay = Math.min( 30, Math.pow( 2, session.retries ) );
				setState( 'retrying', wpbpFormat( i18n.uploadRetrying, delay, session.retries, MAX_RETRIES ) );
				window.setTimeout( resync, delay * 1000 );
			}

			function resync() {
				if ( ! session || session.aborted ) {
					return;
				}

				$.post( wpbpAdmin.ajaxUrl, {
					action: 'wpbp_upload_status',
					_wpbp_nonce: wpbpAdmin.nonce,
					upload_id: session.uploadId
				} ).done( function ( response ) {
					if ( response && response.success ) {
						session.offset = parseInt( response.data.received_bytes, 10 ) || 0;
						session.samples = [];
						setState( 'uploading', i18n.uploading );
						return sendNext();
					}
					// The session is gone (expired or removed): start over.
					failUpload( ( response && response.data && response.data.message ) || i18n.uploadInterrupted, true );
				} ).fail( function () {
					retryOrFail();
				} );
			}

			function cancelUpload() {
				if ( ! session ) {
					return;
				}

				session.aborted = true;
				session.active = false;
				if ( session.xhr ) {
					session.xhr.abort();
				}
				if ( session.uploadId ) {
					$.post( wpbpAdmin.ajaxUrl, { action: 'wpbp_upload_cancel', _wpbp_nonce: wpbpAdmin.nonce, upload_id: session.uploadId } );
				}

				$progress.prop( 'hidden', true );
				$dropzone.prop( 'hidden', false );
				wpbpToast( i18n.uploadCancelled, 'info' );
			}

			function finalizeUpload() {
				session.finalizing = true;
				$cancel.prop( 'hidden', true );
				setPercent( 100 );
				$meta.text( formatBytes( session.file.size ) );
				setState( 'validating', i18n.uploadValidating );

				$.post( wpbpAdmin.ajaxUrl, {
					action: 'wpbp_upload_finalize',
					_wpbp_nonce: wpbpAdmin.nonce,
					upload_id: session.uploadId
				} ).done( function ( response ) {
					session.active = false;

					if ( response && ! response.success && response.data && response.data.requires_password && response.data.job_id ) {
						setState( 'locked', response.data.message || '' );
						return promptBackupPassword( response.data.job_id, function () {
							$progress.attr( 'data-state', 'done' );
							$status.text( wpbpAdmin.i18n.uploadUnlocked );
						} );
					}

					if ( ! response || ! response.success ) {
						return failUpload( response && response.data && response.data.message, true );
					}

					setState( 'done', i18n.uploadComplete );

					// A .wpress: the server started an import set with it.
					if ( response.data.foreign_set && foreignImport ) {
						$progress.prop( 'hidden', true );
						$dropzone.prop( 'hidden', false );
						foreignImport.adopt( response.data );
						return;
					}

					restoreContext = { jobId: response.data.job_id, backupId: null };
					showSummary( response.data.metadata, response.data.manifest, response.data.changes, response.data.site_url, response.data.destination_prefix, { wp: response.data.destination_wp, php: response.data.destination_php, core: response.data.core_version } );
				} ).fail( function () {
					session.active = false;
					failUpload( i18n.uploadValidateFailed, true );
				} );
			}

			function failUpload( message, restart ) {
				if ( session ) {
					session.active = false;
					if ( restart ) {
						session.uploadId = null; // "Try again" starts a fresh upload.
					}
				}
				setState( 'error', message || i18n.uploadFailed );
				$cancel.prop( 'hidden', true );
				$retry.prop( 'hidden', false );
			}


		}
	}

	/**
	 * Wires the Delete / bulk-delete actions on the Rollback page's restore
	 * point table (bulk added in Issue 09).
	 */
	function initRollbackPage() {
		var $table = $( '.wpbp-rollback-table' );

		if ( ! $table.length ) {
			return;
		}

		function showRollbackNotice( message, type ) {
			var $notice = $( '#wpbp-rollback-notice' );
			if ( ! $notice.length || ! message ) {
				return;
			}
			$notice
				.removeClass( 'wpbp-is-hidden is-error is-success' )
				.addClass( 'error' === type ? 'is-error' : 'is-success' )
				.text( message );
		}

		$table.on( 'click', '.wpbp-delete-restore-point', function () {
			var $row = $( this ).closest( 'tr' );

			if ( ! wpbpConfirmed( this, { title: wpbpAdmin.i18n.deleteRollbackTitle, message: wpbpAdmin.i18n.cannotUndo, confirmLabel: wpbpAdmin.i18n.delete, danger: true } ) ) {
				return;
			}

			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_rollback_delete',
				_wpbp_nonce: wpbpAdmin.nonce,
				restore_point_id: $row.data( 'restore-point-id' )
			} ).done( function ( response ) {
				if ( response.success ) {
					$row.remove();
				} else {
					wpbpToast( response.data && response.data.message || wpbpAdmin.i18n.genericError, 'error' );
				}
			} ).fail( function ( xhr ) {
				wpbpToast( wpbpXhrMessage( xhr ), 'error' );
			} );
		} );

		// --- Bulk select + delete (Issue 09) ---------------------------------
		function selectedRollbackIds() {
			return $table.find( '.wpbp-select-rollback:checked' ).map( function () {
				return $( this ).val();
			} ).get();
		}

		function updateRollbackBulkButton() {
			$( '#wpbp-rollback-bulk-delete' ).prop( 'disabled', 0 === selectedRollbackIds().length );
		}

		$table.on( 'change', '.wpbp-rollback-select-all', function () {
			$table.find( '.wpbp-select-rollback' ).prop( 'checked', $( this ).is( ':checked' ) );
			updateRollbackBulkButton();
		} );

		$table.on( 'change', '.wpbp-select-rollback', function () {
			if ( ! $( this ).is( ':checked' ) ) {
				$table.find( '.wpbp-rollback-select-all' ).prop( 'checked', false );
			}
			updateRollbackBulkButton();
		} );

		$( '#wpbp-rollback-bulk-delete' ).on( 'click', function () {
			var ids = selectedRollbackIds();

			if ( ! ids.length ) {
				wpbpToast( wpbpAdmin.i18n.selectFirst, 'warning' );
				return;
			}
			if ( ! wpbpConfirmed( this, { title: wpbpAdmin.i18n.deleteRollbacksTitle, message: wpbpAdmin.i18n.deleteRollbacksMessage, confirmLabel: wpbpAdmin.i18n.delete, danger: true } ) ) {
				return;
			}

			var $button = $( this ).prop( 'disabled', true );

			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_rollback_bulk_delete',
				_wpbp_nonce: wpbpAdmin.nonce,
				restore_point_ids: ids
			} ).done( function ( response ) {
				if ( ! response.success ) {
					showRollbackNotice( ( response.data && response.data.message ) || wpbpAdmin.i18n.genericError, 'error' );
					$button.prop( 'disabled', false );
					return;
				}

				( response.data.deleted_ids || [] ).forEach( function ( id ) {
					$table.find( 'tr[data-restore-point-id="' + id + '"]' ).remove();
				} );

				$table.find( '.wpbp-rollback-select-all' ).prop( 'checked', false );
				showRollbackNotice( response.data.message, ( response.data.deleted_ids || [] ).length ? 'success' : 'error' );
				updateRollbackBulkButton();
			} ).fail( function ( xhr ) {
				showRollbackNotice( wpbpXhrMessage( xhr ), 'error' );
				$button.prop( 'disabled', false );
			} );
		} );
	}

	/**
	 * Wires the Create Schedule form and per-row Run Now / Enable-Disable /
	 * Delete actions on the Scheduled Backups page.
	 */
	/**
	 * Search & Replace page: a dry run (default) or a real run, processed in
	 * short steps until every selected table is done.
	 */
	function initSearchReplacePage() {
		var $form = $( '#wpbp-sr-form' );

		if ( ! $form.length ) {
			return;
		}

		var $run = $( '#wpbp-sr-run' );
		var $dry = $( '#wpbp-sr-dry-run' );
		var $search = $( '#wpbp-sr-search' );
		var $replace = $( '#wpbp-sr-replace' );
		var $tables = $( '#wpbp-sr-tables' );
		var $progress = $( '#wpbp-sr-progress' );
		var $fill = $progress.find( '.wpbp-progress-bar-fill' );
		var $percent = $progress.find( '.wpbp-progress-percent' );
		var $status = $( '#wpbp-sr-status' );
		var $title = $( '#wpbp-sr-progress-title' );
		var $summary = $( '#wpbp-sr-summary' );
		var $results = $( '#wpbp-sr-results' );
		var $actions = $( '#wpbp-sr-actions' );
		var $apply = $( '#wpbp-sr-apply' );
		var running = false;
		var previewed = null; // The values of the last dry run with matches.

		function values() {
			return {
				search: $search.val(),
				replace: $replace.val(),
				tables: $tables.find( 'input:checked' ).map( function () {
					return this.value;
				} ).get(),
				skip_guid: $( '#wpbp-sr-skip-guid' ).is( ':checked' ) ? '1' : '0'
			};
		}

		function updateLabel() {
			$run.text( $dry.is( ':checked' ) ? wpbpT( 'Start dry run' ) : wpbpT( 'Replace now' ) );
		}

		// inert instead of disabled: WordPress draws a disabled checked box
		// almost empty, which would misstate what is being searched.
		function lockForm( locked ) {
			$form.toggleClass( 'is-locked', locked ).attr( 'aria-busy', locked ? 'true' : null );
			$form[ 0 ].inert = locked;
		}

		function setProgress( percent, text ) {
			percent = Math.max( 0, Math.min( 100, parseInt( percent, 10 ) || 0 ) );
			$fill.css( 'width', percent + '%' );
			$percent.text( percent + '%' );
			$status.text( text || '' );
		}

		function confirmReal( vals ) {
			// An empty "Replace with" removes the text: say so, not "becomes “”".
			if ( '' === vals.replace ) {
				return wpbpConfirm( {
					title: wpbpT( 'Remove from the database?' ),
					message: wpbpFormat( wpbpT( 'Every “%s” in the selected tables is removed. This can only be undone by restoring a backup.' ), vals.search ),
					confirmLabel: wpbpT( 'Remove now' ),
					danger: true
				} );
			}

			return wpbpConfirm( {
				title: wpbpT( 'Replace in the database?' ),
				message: wpbpFormat( wpbpT( 'Every “%1$s” in the selected tables becomes “%2$s”. This can only be undone by restoring a backup.' ), vals.search, vals.replace ),
				confirmLabel: wpbpT( 'Replace now' ),
				danger: true
			} );
		}

		function fail( message ) {
			running = false;
			wpbpKeepPageOpen( 'replace', false );
			lockForm( false );
			$title.text( wpbpT( 'Search & Replace stopped' ) );
			$summary.empty().append( $( '<div class="wpbp-inline-notice is-error" role="alert"></div>' ).text( message || wpbpAdmin.i18n.genericError ) );
		}

		function finish( data, vals ) {
			var $body = $results.find( 'tbody' ).empty();

			running = false;
			wpbpKeepPageOpen( 'replace', false );
			lockForm( false );
			previewed = data.dry_run && data.rows > 0 ? vals : null;
			setProgress( 100, '' );
			$title.text( data.dry_run ? wpbpT( 'Dry run finished' ) : wpbpT( 'Replacement finished' ) );
			$summary.empty().append( $( '<div class="wpbp-inline-notice"></div>' ).toggleClass( 'is-success', ! data.dry_run ).text( data.summary || '' ) );
			$( '#wpbp-sr-rows-heading' ).text( data.dry_run ? wpbpT( 'Rows that would change' ) : wpbpT( 'Rows changed' ) );

			$.each( data.results || [], function ( i, item ) {
				$body.append(
					$( '<tr></tr>' )
						.append( $( '<td></td>' ).append( $( '<code></code>' ).text( item.table ) ) )
						.append( $( '<td></td>' ).text( wpbpNumber( item.rows ) ) )
				);
			} );

			$results.toggleClass( 'wpbp-is-hidden', ! ( data.results && data.results.length ) );
			$apply.toggleClass( 'wpbp-is-hidden', ! previewed );
			$actions.removeClass( 'wpbp-is-hidden' );
		}

		function step( token, vals ) {
			$.post( wpbpAdmin.ajaxUrl, { action: 'wpbp_search_replace_step', _wpbp_nonce: wpbpAdmin.nonce, token: token } )
				.done( function ( response ) {
					if ( ! response || ! response.success ) {
						fail( response && response.data && response.data.message );
						return;
					}

					var data = response.data;

					if ( data.done ) {
						finish( data, vals );
						return;
					}

					setProgress( data.percent, wpbpFormat( wpbpT( 'Searching %s…' ), data.table ) );
					step( token, vals );
				} )
				.fail( function ( xhr ) {
					fail( wpbpXhrMessage( xhr ) );
				} );
		}

		function start( dryRun, vals ) {
			running = true;
			wpbpKeepPageOpen( 'replace', ! dryRun );
			previewed = null;
			lockForm( true );
			$actions.addClass( 'wpbp-is-hidden' );
			$results.addClass( 'wpbp-is-hidden' ).find( 'tbody' ).empty();
			$summary.empty();
			$progress.removeClass( 'wpbp-is-hidden' );
			$title.text( dryRun ? wpbpT( 'Dry run' ) : wpbpT( 'Replacing' ) );
			setProgress( 0, wpbpAdmin.i18n.starting || wpbpT( 'Starting…' ) );

			$.post( wpbpAdmin.ajaxUrl, $.extend( {
				action: 'wpbp_search_replace_start',
				_wpbp_nonce: wpbpAdmin.nonce,
				dry_run: dryRun ? '1' : '0'
			}, vals ) )
				.done( function ( response ) {
					if ( ! response || ! response.success ) {
						fail( response && response.data && response.data.message );
						return;
					}

					step( response.data.token, vals );
				} )
				.fail( function ( xhr ) {
					fail( wpbpXhrMessage( xhr ) );
				} );

			$progress[ 0 ].scrollIntoView( { behavior: 'smooth', block: 'nearest' } );
		}

		$dry.on( 'change', updateLabel );
		updateLabel();

		function showTableCount() {
			var $count = $( '#wpbp-sr-count' );
			var $boxes = $tables.find( 'input[type="checkbox"]' );

			$count.text( String( $count.data( 'text' ) || '' ).replace( '%1$d', $boxes.filter( ':checked' ).length ).replace( '%2$d', $boxes.length ) );
		}

		$tables.on( 'change', 'input', showTableCount );
		$( '#wpbp-sr-all, #wpbp-sr-none' ).on( 'click', function () {
			window.setTimeout( showTableCount, 0 );
		} );
		showTableCount();

		$( '#wpbp-sr-all' ).on( 'click', function () {
			$tables.find( 'input' ).prop( 'checked', true );
		} );

		$( '#wpbp-sr-none' ).on( 'click', function () {
			$tables.find( 'input' ).prop( 'checked', false );
		} );

		$form.on( 'submit', function ( event ) {
			event.preventDefault();

			if ( running ) {
				return;
			}

			if ( '' === $search.val() ) {
				wpbpToast( wpbpT( 'Enter the text to search for.' ), 'warning' );
				$search.trigger( 'focus' );
				return;
			}

			if ( ! $tables.find( 'input:checked' ).length ) {
				wpbpToast( wpbpT( 'Select at least one table.' ), 'warning' );
				return;
			}

			var vals = values();

			if ( $dry.is( ':checked' ) ) {
				start( true, vals );
				return;
			}

			confirmReal( vals ).then( function () {
				start( false, vals );
			} );
		} );

		// "Replace now" runs exactly what the dry run previewed; changing the
		// form afterwards withdraws it until a new dry run.
		$form.on( 'input change', function () {
			if ( previewed && JSON.stringify( values() ) !== JSON.stringify( previewed ) ) {
				previewed = null;
				$apply.addClass( 'wpbp-is-hidden' );
			}
		} );

		$apply.on( 'click', function () {
			var vals = previewed;

			if ( ! running && vals ) {
				confirmReal( vals ).then( function () {
					start( false, vals );
				} );
			}
		} );

		$( '#wpbp-sr-again' ).on( 'click', function () {
			previewed = null;
			$progress.addClass( 'wpbp-is-hidden' );
			$search.trigger( 'focus' );
		} );
	}

	function initSchedulePage() {
		var $table = $( '.wpbp-schedules-table' );
		var $forms = $( '.wpbp-schedule-form' );

		if ( ! $forms.length ) {
			return;
		}

		// Two schedules (full website, database), each saved on its own.
		$forms.on( 'click', '.wpbp-sch-save', function () {
			var $form = $( this ).closest( '.wpbp-schedule-form' );
			var $saveButton = $( this );

			wpbpBusy( $saveButton, true );

			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_schedule_save',
				_wpbp_nonce: wpbpAdmin.nonce,
				id: $form.find( '.wpbp-sch-id' ).val() || 0,
				title: $form.find( '.wpbp-sch-title' ).val(),
				frequency: $form.find( '.wpbp-sch-frequency' ).val(),
				run_time: $form.find( '.wpbp-sch-time' ).val(),
				backup_type: $form.find( '.wpbp-sch-type' ).val(),
				destination: $form.find( '.wpbp-sch-destination' ).val(),
				retention_count: $form.find( '.wpbp-sch-retention' ).val(),
				enabled: $form.find( '.wpbp-sch-enabled' ).is( ':checked' ) ? 1 : 0
			} ).done( function ( response ) {
				if ( ! response.success ) {
					wpbpBusy( $saveButton, false );
					return wpbpToast( response.data && response.data.message || wpbpAdmin.i18n.genericError, 'error' );
				}

				wpbpToast( wpbpAdmin.i18n.saved, 'success' );
				window.setTimeout( function () {
					window.location.reload();
				}, 700 );
			} ).fail( function ( xhr ) {
				wpbpBusy( $saveButton, false );
				wpbpToast( wpbpXhrMessage( xhr ), 'error' );
			} );
		} );

		if ( ! $table.length ) {
			return;
		}

		var $progress = $( '#wpbp-schedule-progress' );
		var $status = $progress.find( '.wpbp-progress-status' );

		$table.on( 'click', '.wpbp-sch-run-now', function () {
			var $row = $( this ).closest( 'tr' );

			$progress.prop( 'hidden', false );
			wpbpSetProgress( $progress, 0 );
			$status.text( wpbpAdmin.i18n.starting || 'Starting…' );
			wpbpKeepPageOpen( 'run-now', true );

			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_schedule_run_now',
				_wpbp_nonce: wpbpAdmin.nonce,
				id: $row.data( 'schedule-id' )
			} ).done( function ( response ) {
				if ( ! response.success ) {
					wpbpKeepPageOpen( 'run-now', false );
					return wpbpToast( response.data && response.data.message || wpbpAdmin.i18n.genericError, 'error' );
				}

				pollScheduleJob( response.data.id );
			} ).fail( function ( xhr ) {
				wpbpKeepPageOpen( 'run-now', false );
				$progress.prop( 'hidden', true );
				wpbpToast( wpbpXhrMessage( xhr ), 'error' );
			} );
		} );

		function pollScheduleJob( jobId ) {
			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_backup_process',
				_wpbp_nonce: wpbpAdmin.nonce,
				job_id: jobId
			} ).done( function ( response ) {
				if ( ! response.success ) {
					wpbpKeepPageOpen( 'run-now', false );
					return $status.text( response.data && response.data.message || wpbpAdmin.i18n.genericError );
				}

				var job = response.data;
				wpbpSetProgress( $progress, job.progress );
				$status.text( job.current_step || job.status );

				if ( 'completed' === job.status || 'failed' === job.status || 'cancelled' === job.status ) {
					wpbpKeepPageOpen( 'run-now', false );
				}

				if ( 'completed' === job.status ) {
					var skipped = parseInt( job.result && job.result.unreadable_files, 10 ) || 0;

					$status.text( skipped
						? ( 1 === skipped ? wpbpT( 'Backup complete, but one file the server doesn’t let this site open isn’t in it (see Activity Logs).' ) : wpbpFormat( wpbpT( 'Backup complete, but %s files the server doesn’t let this site open aren’t in it (see Activity Logs).' ), wpbpNumber( skipped ) ) )
						: ( wpbpAdmin.i18n.backupComplete || 'Backup complete.' ) );
				} else if ( 'failed' === job.status ) {
					$status.text( job.error_message || wpbpAdmin.i18n.genericError );
				} else {
					pollScheduleJob( jobId );
				}
			} ).fail( function ( xhr ) {
				wpbpKeepPageOpen( 'run-now', false );
				$status.text( wpbpXhrMessage( xhr ) );
			} );
		}

		$table.on( 'click', '.wpbp-sch-toggle', function () {
			var $row = $( this ).closest( 'tr' );
			var $button = $( this );

			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_schedule_toggle',
				_wpbp_nonce: wpbpAdmin.nonce,
				id: $row.data( 'schedule-id' )
			} ).done( function ( response ) {
				if ( ! response.success ) {
					return wpbpToast( response.data && response.data.message || wpbpAdmin.i18n.genericError, 'error' );
				}

				$button.text( response.data.enabled ? wpbpT( 'Disable' ) : wpbpT( 'Enable' ) );
			} ).fail( function ( xhr ) {
				wpbpToast( wpbpXhrMessage( xhr ), 'error' );
			} );
		} );

		$table.on( 'click', '.wpbp-sch-delete', function () {
			var $row = $( this ).closest( 'tr' );

			if ( ! wpbpConfirmed( this, { title: wpbpAdmin.i18n.deleteScheduleTitle, message: wpbpAdmin.i18n.deleteScheduleMessage, confirmLabel: wpbpAdmin.i18n.delete, danger: true } ) ) {
				return;
			}

			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_schedule_delete',
				_wpbp_nonce: wpbpAdmin.nonce,
				id: $row.data( 'schedule-id' )
			} ).done( function ( response ) {
				if ( response.success ) {
					$row.remove();
				} else {
					wpbpToast( response.data && response.data.message || wpbpAdmin.i18n.genericError, 'error' );
				}
			} ).fail( function ( xhr ) {
				wpbpToast( wpbpXhrMessage( xhr ), 'error' );
			} );
		} );
	}

	/**
	 * Backup files copied into the backups folder by hand (1.3.1): the server lists them when the Backup Browser or
	 * Import / Restore opens; Scan the folder asks again, and Add checks one and makes it a backup in the list.
	 */
	function initFolderBackups() {
		if ( ! $( '.wpbp-folder-backups' ).length ) {
			return;
		}

		var added = null;

		try {
			added = window.sessionStorage.getItem( 'wpbpFolderAdded' );
			window.sessionStorage.removeItem( 'wpbpFolderAdded' );
		} catch ( e ) {
			added = null;
		}

		if ( added ) {
			wpbpToast( added, 'success' );
		}

		function busy( $button, on ) {
			var $label = $button.find( '.wpbp-folder-label' );
			var $text = $label.length ? $label : $button;

			if ( on ) {
				$button.data( 'idle', $text.text() );
				$text.text( $button.attr( 'data-busy' ) );
			} else if ( $button.data( 'idle' ) ) {
				$text.text( $button.data( 'idle' ) );
			}

			$button.prop( 'disabled', on ).toggleClass( 'is-busy', on );
		}

		function errorText( response, xhr ) {
			return ( response && response.data && response.data.message ) || ( xhr ? wpbpXhrMessage( xhr ) : '' ) || wpbpAdmin.i18n.genericError;
		}

		$( document ).on( 'click', '.wpbp-folder-scan-button', function () {
			var $button = $( this );
			var $box = $button.closest( '.wpbp-folder-backups' );

			busy( $button, true );

			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_backups_folder_scan',
				_wpbp_nonce: wpbpAdmin.nonce,
				context: $box.attr( 'data-context' )
			} ).done( function ( response ) {
				if ( ! response || ! response.success ) {
					busy( $button, false );
					return wpbpToast( errorText( response ), 'error' );
				}

				// Markup the server built and escaped (FolderBackups::render()).
				var $fresh = $( $.parseHTML( response.data.html ) );

				var $tile = $( '#wpbp-import-source-grid [data-value="local"]' );
				var $count = $tile.find( '.wpbp-folder-count' );

				$box.replaceWith( $fresh );
				initLocalTimes(); // The found files' dates, in the viewer's time.

				if ( ! response.data.count ) {
					$count.remove();
				} else if ( $tile.length ) {
					( $count.length ? $count : $( '<span class="wpbp-found-count wpbp-folder-count"></span>' ).appendTo( $tile ) ).text( response.data.badge );
				}
				wpbpToast( response.data.message, response.data.count ? 'success' : 'info' );
				$fresh.find( response.data.count ? '.wpbp-folder-add' : '.wpbp-folder-scan-button' ).first().trigger( 'focus' );
			} ).fail( function ( xhr ) {
				busy( $button, false );
				wpbpToast( errorText( null, xhr ), 'error' );
			} );
		} );

		$( document ).on( 'click', '.wpbp-folder-add', function () {
			var $button = $( this );
			var $box = $button.closest( '.wpbp-folder-backups' );

			$box.find( 'button' ).prop( 'disabled', true );
			busy( $button, true );

			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_backups_folder_add',
				_wpbp_nonce: wpbpAdmin.nonce,
				file: $button.attr( 'data-file' )
			} ).done( function ( response ) {
				if ( ! response || ! response.success ) {
					busy( $button, false );
					$box.find( 'button' ).prop( 'disabled', false );
					return wpbpToast( errorText( response ), 'error' );
				}

				try {
					window.sessionStorage.setItem( 'wpbpFolderAdded', response.data.message );
				} catch ( e ) {}

				// Import / Restore opens the new backup in Local backup, ready to review and restore; the Backup
				// Browser reloads to show it in the list.
				if ( 'import' === $box.attr( 'data-context' ) && response.data.restore_url ) {
					window.location.href = response.data.restore_url;
				} else {
					window.location.reload();
				}
			} ).fail( function ( xhr ) {
				busy( $button, false );
				$box.find( 'button' ).prop( 'disabled', false );
				wpbpToast( errorText( null, xhr ), 'error' );
			} );
		} );
	}

	/**
	 * Wires the Direct Migration page: generating a key (destination role)
	 * and sending a backup using a key (source role).
	 */
	function initDirectMigrationPage() {
		var $generate = $( '#wpbp-mig-generate' );

		// Keys (receiving site): the newest usable key stays on the page with a countdown; every key that was
		// made is listed with its status. The server renders the section; generating or revoking sends it back.
		function wireKeys() {
			var $box = $( '#wpbp-mig-keys' );
			var serverNow = parseInt( $box.attr( 'data-now' ), 10 );

			$box.data( 'offset', serverNow ? serverNow - Math.floor( Date.now() / 1000 ) : 0 );
			tickKeys();
		}

		function formatLeft( left ) {
			var h = Math.floor( left / 3600 );
			var m = Math.floor( ( left % 3600 ) / 60 );
			var s = left % 60;
			var pad = function ( n ) {
				return ( n < 10 ? '0' : '' ) + n;
			};

			return h > 0 ? h + ':' + pad( m ) + ':' + pad( s ) : m + ':' + pad( s );
		}

		function tickKeys() {
			var $box = $( '#wpbp-mig-keys' );
			var now = Math.floor( Date.now() / 1000 ) + ( $box.data( 'offset' ) || 0 );

			$box.find( '.wpbp-mig-countdown[data-expires]' ).each( function () {
				var $count = $( this );
				var left = parseInt( $count.attr( 'data-expires' ), 10 ) - now;

				if ( left > 0 ) {
					$count.text( wpbpFormat( wpbpT( 'Expires in %s' ), formatLeft( left ) ) );
					return;
				}

				// Expired: still shown, no longer usable.
				var $row = $count.closest( '.wpbp-mig-key-row' );
				var $panel = $count.closest( '.wpbp-mig-key' );

				$count.removeAttr( 'data-expires' ).text( wpbpT( 'Expired' ) );

				if ( $row.length ) {
					$row.removeClass( 'is-active' ).addClass( 'is-expired' );
					$row.find( '.wpbp-mig-key-status' ).removeClass( 'is-success' ).text( wpbpT( 'Expired' ) );
					$row.find( '.wpbp-mig-key-actions' ).empty();
					$count.remove();
				}

				if ( $panel.length ) {
					$panel.addClass( 'is-expired' );
					$panel.find( '.wpbp-mig-key-live' ).prop( 'hidden', true );
					$panel.find( '.wpbp-mig-key-gone' ).prop( 'hidden', false );
					$panel.find( '.wpbp-copy, .wpbp-mig-revoke' ).prop( 'disabled', true );
				}

				recheckKey( ( $row.length ? $row : $panel ).data( 'key-id' ) );
			} );
		}

		// A transfer that has started keeps its key valid longer than the countdown said: ask the site, and show the
		// key again if it still works.
		var rechecked = {};

		function recheckKey( id ) {
			if ( ! id || rechecked[ id ] ) {
				return;
			}

			rechecked[ id ] = true;
			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_migration_keys',
				_wpbp_nonce: wpbpAdmin.nonce
			} ).done( function ( response ) {
				var $fresh = response && response.success ? $( '<div></div>' ).html( response.data.html ) : $();

				if ( $fresh.find( '.wpbp-mig-key-row.is-active[data-key-id="' + id + '"]' ).length ) {
					rechecked[ id ] = false;
					showKeys( response.data.html );
				}
			} );
		}

		function showKeys( html ) {
			$( '#wpbp-mig-keys' ).replaceWith( html );
			wireKeys();
		}

		if ( $( '#wpbp-mig-keys' ).length ) {
			wireKeys();
			window.setInterval( tickKeys, 1000 );
		}

		if ( $generate.length ) {
			$generate.on( 'click', function () {
				$generate.prop( 'disabled', true );
				$.post( wpbpAdmin.ajaxUrl, {
					action: 'wpbp_migration_generate_key',
					_wpbp_nonce: wpbpAdmin.nonce,
					expiry_minutes: $( '#wpbp-mig-expiry' ).val(),
					restrict_ip: $( '#wpbp-mig-restrict-ip' ).is( ':checked' ) ? 1 : 0
				} ).done( function ( response ) {
					if ( ! response.success ) {
						return wpbpToast( response.data && response.data.message || wpbpAdmin.i18n.genericError, 'error' );
					}

					showKeys( response.data.html );
					$( '#wpbp-mig-key-result' ).find( '.wpbp-copy' ).first().trigger( 'focus' );
				} ).fail( function ( xhr ) {
					wpbpToast( wpbpXhrMessage( xhr ), 'error' );
				} ).always( function () {
					$generate.prop( 'disabled', false );
				} );
			} );

			$( document ).on( 'click', '.wpbp-mig-revoke', function () {
				var id = $( this ).data( 'key-id' );

				wpbpConfirm( {
					title: wpbpT( 'Revoke this key?' ),
					message: wpbpT( 'The other site can no longer send a backup with it, and a transfer that has started with it stops.' ),
					confirmLabel: wpbpT( 'Revoke key' ),
					danger: true
				} ).then( function () {
					$.post( wpbpAdmin.ajaxUrl, {
						action: 'wpbp_migration_revoke_key',
						_wpbp_nonce: wpbpAdmin.nonce,
						key_id: id
					} ).done( function ( response ) {
						if ( ! response.success ) {
							return wpbpToast( response.data && response.data.message || wpbpAdmin.i18n.genericError, 'error' );
						}

						showKeys( response.data.html );
						wpbpToast( wpbpT( 'Key revoked.' ), 'success' );
					} ).fail( function ( xhr ) {
						wpbpToast( wpbpXhrMessage( xhr ), 'error' );
					} );
				} );
			} );
		}

		var $send = $( '#wpbp-mig-send' );

		if ( ! $send.length ) {
			return;
		}

		var $progress = $( '#wpbp-mig-progress' );
		var $status = $progress.find( '.wpbp-progress-status' );
		var $error = $( '#wpbp-mig-error' );
		var $backup = $( '#wpbp-mig-backup' );
		var share = 0; // Part of the bar the new backup took (0 when an existing backup is sent).
		var backupRetry = {};
		var transferRetry = {};

		$send.on( 'click', function () {
			var chosen = $backup.val();
			var dest = $( '#wpbp-mig-dest-url' ).val();
			var token = $( '#wpbp-mig-token' ).val();

			$send.prop( 'disabled', true );
			wpbpKeepPageOpen( 'migration', true );
			$error.prop( 'hidden', true ).text( '' );
			$status.siblings( '.wpbp-backup-skipped' ).remove();
			$progress.prop( 'hidden', false );
			wpbpSetProgress( $progress, 0 );
			$status.text( wpbpT( 'Checking the receiving site and the key…' ) );
			share = 0;

			if ( 'new' !== chosen ) {
				return startTransfer( chosen, dest, token );
			}

			// A new backup: check the address and key first, so nothing is made for a key that doesn't work.
			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_migration_check',
				_wpbp_nonce: wpbpAdmin.nonce,
				destination_url: dest,
				token: token
			} ).done( function ( response ) {
				if ( ! response.success ) {
					return failTransfer( response.data && response.data.message );
				}

				share = 50;
				$status.text( wpbpT( 'Making a full backup of this site…' ) );
				$.post( wpbpAdmin.ajaxUrl, {
					action: 'wpbp_backup_start',
					_wpbp_nonce: wpbpAdmin.nonce,
					backup_type: 'full',
					note: wpbpT( 'Made for Direct Migration' )
				} ).done( function ( started ) {
					if ( ! started.success ) {
						return failTransfer( started.data && started.data.message );
					}

					pollBackup( started.data.id, dest, token );
				} ).fail( function ( xhr ) {
					failTransfer( wpbpXhrMessage( xhr ) );
				} );
			} ).fail( function ( xhr ) {
				failTransfer( wpbpXhrMessage( xhr ) );
			} );
		} );

		function pollBackup( jobId, dest, token ) {
			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_backup_process',
				_wpbp_nonce: wpbpAdmin.nonce,
				job_id: jobId
			} ).done( function ( response ) {
				if ( ! response.success ) {
					return failTransfer( response.data && response.data.message );
				}

				backupRetry.failures = 0;
				var job = response.data;
				wpbpSetProgress( $progress, Math.round( ( job.progress || 0 ) * share / 100 ) );
				$status.text( job.current_step ? wpbpFormat( wpbpT( 'Making the backup: %s' ), job.current_step ) : wpbpT( 'Making a full backup of this site…' ) );

				if ( 'completed' === job.status ) {
					var id = job.result && job.result.backup_id;

					if ( ! id ) {
						return failTransfer();
					}

					$status.after( wpbpBackupSkippedCallout( job.result ) );

					// Listed for another try, without making it again.
					$backup.find( 'option[value="new"]' ).after( $( '<option></option>' ).val( id ).text( wpbpFormat( wpbpT( 'Backup #%s, made for Direct Migration' ), id ) ) );
					$backup.val( String( id ) );
					startTransfer( id, dest, token );
				} else if ( 'failed' === job.status || 'cancelled' === job.status ) {
					failTransfer( job.error_message );
				} else {
					pollBackup( jobId, dest, token );
				}
			} ).fail( function ( xhr ) {
				wpbpRetryLater( backupRetry, function () {
					pollBackup( jobId, dest, token );
				}, function () {
					failTransfer( wpbpXhrMessage( xhr ) );
				} );
			} );
		}

		function startTransfer( backupId, dest, token ) {
			$status.text( share ? wpbpT( 'Backup made. Checking the receiving site and the key…' ) : wpbpT( 'Checking the receiving site and the key…' ) );

			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_migration_start_transfer',
				_wpbp_nonce: wpbpAdmin.nonce,
				backup_id: backupId,
				destination_url: dest,
				token: token
			} ).done( function ( response ) {
				if ( ! response.success ) {
					return failTransfer( response.data && response.data.message );
				}

				if ( response.data.preflight ) {
					$status.text( response.data.preflight );
				}

				pollTransfer( response.data.id );
			} ).fail( function ( xhr ) {
				failTransfer( wpbpXhrMessage( xhr ) );
			} );
		}

		function pollTransfer( jobId ) {
			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_migration_process_transfer',
				_wpbp_nonce: wpbpAdmin.nonce,
				job_id: jobId
			} ).done( function ( response ) {
				if ( ! response.success ) {
					return failTransfer( response.data && response.data.message );
				}

				transferRetry.failures = 0;
				var job = response.data;
				wpbpSetProgress( $progress, share + Math.round( ( job.progress || 0 ) * ( 100 - share ) / 100 ) );
				$status.text( job.current_step || job.status );

				if ( 'completed' === job.status ) {
					wpbpKeepPageOpen( 'migration', false );
					$status.text( wpbpT( 'Transfer complete. On the destination site, open Wrensafe → Import / Restore → Local backup to review and restore it.' ) );
					$send.prop( 'disabled', false );
				} else if ( 'failed' === job.status ) {
					failTransfer( job.error_message );
				} else {
					pollTransfer( jobId );
				}
			} ).fail( function ( xhr ) {
				// A dropped connection or a proxy timeout: the step may still be running; ask again shortly.
				wpbpRetryLater( transferRetry, function () {
					pollTransfer( jobId );
				}, function () {
					failTransfer( wpbpXhrMessage( xhr ) );
				} );
			} );
		}

		// A problem is an error box with the reason, not a status line.
		function failTransfer( message ) {
			wpbpKeepPageOpen( 'migration', false );
			$progress.prop( 'hidden', true );
			$error.text( message || wpbpAdmin.i18n.genericError || 'An error occurred.' ).prop( 'hidden', false );
			$send.prop( 'disabled', false );
		}
	}

	/**
	 * Wires the Staging page: create, push-to-live, and delete — both
	 * create and push run through the same chunked "process" polling loop.
	 */
	function initStagingPage() {
		$( '#wpbp-stg-password-protect' ).on( 'change', function () {
			$( '#wpbp-stg-password-fields' ).toggle( $( this ).is( ':checked' ) );
		} );

		function pollStaging( jobId, $progress ) {
			var $status = $progress.find( '.wpbp-progress-status' );

			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_staging_process',
				_wpbp_nonce: wpbpAdmin.nonce,
				job_id: jobId
			} ).done( function ( response ) {
				if ( ! response.success ) {
					wpbpKeepPageOpen( 'staging', false );
					return $status.text( response.data && response.data.message || wpbpAdmin.i18n.genericError );
				}

				var job = response.data;
				wpbpSetProgress( $progress, job.progress );
				$status.text( job.current_step || job.status );

				if ( 'completed' === job.status ) {
					wpbpKeepPageOpen( 'staging', false );
					$status.text( wpbpT( 'Done.' ) );
					window.location.reload();
				} else if ( 'failed' === job.status ) {
					wpbpKeepPageOpen( 'staging', false );
					$status.text( job.error_message || wpbpAdmin.i18n.genericError );
				} else {
					pollStaging( jobId, $progress );
				}
			} ).fail( function ( xhr ) {
				wpbpKeepPageOpen( 'staging', false );
				$status.text( wpbpXhrMessage( xhr ) );
			} );
		}

		var $create = $( '#wpbp-stg-create' );

		if ( $create.length ) {
			$create.on( 'click', function () {
				var $progress = $( '#wpbp-stg-progress' );
				$progress.prop( 'hidden', false );
				wpbpKeepPageOpen( 'staging', true );

				$.post( wpbpAdmin.ajaxUrl, {
					action: 'wpbp_staging_create',
					_wpbp_nonce: wpbpAdmin.nonce,
					exclude_users: $( '#wpbp-stg-exclude-users' ).is( ':checked' ) ? 1 : 0,
					exclude_comments: $( '#wpbp-stg-exclude-comments' ).is( ':checked' ) ? 1 : 0,
					exclude_orders: $( '#wpbp-stg-exclude-orders' ).is( ':checked' ) ? 1 : 0,
					password_protected: $( '#wpbp-stg-password-protect' ).is( ':checked' ) ? 1 : 0,
					staging_username: $( '#wpbp-stg-username' ).val(),
					staging_password: $( '#wpbp-stg-password' ).val()
				} ).done( function ( response ) {
					if ( ! response.success ) {
						wpbpKeepPageOpen( 'staging', false );
						$progress.prop( 'hidden', true );
						return wpbpToast( response.data && response.data.message || wpbpAdmin.i18n.genericError, 'error' );
					}

					pollStaging( response.data.id, $progress );
				} ).fail( function ( xhr ) {
					wpbpKeepPageOpen( 'staging', false );
					$progress.prop( 'hidden', true );
					wpbpToast( wpbpXhrMessage( xhr ), 'error' );
				} );
			} );
		}

		$( '.wpbp-stg-push-live' ).on( 'click', function () {
			var $card = $( this ).closest( '[data-staging-id]' );
			var $progress = $card.find( '.wpbp-backup-progress' );

			if ( ! wpbpConfirmed( this, { title: wpbpAdmin.i18n.pushLiveTitle, message: wpbpAdmin.i18n.pushLiveMessage, confirmLabel: wpbpAdmin.i18n.pushLive, danger: true } ) ) {
				return;
			}

			$progress.prop( 'hidden', false );
			wpbpKeepPageOpen( 'staging', true );

			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_staging_push_to_live',
				_wpbp_nonce: wpbpAdmin.nonce,
				staging_site_id: $card.data( 'staging-id' )
			} ).done( function ( response ) {
				if ( ! response.success ) {
					wpbpKeepPageOpen( 'staging', false );
					return wpbpToast( response.data && response.data.message || wpbpAdmin.i18n.genericError, 'error' );
				}

				pollStaging( response.data.id, $progress );
			} ).fail( function ( xhr ) {
				wpbpKeepPageOpen( 'staging', false );
				wpbpToast( wpbpXhrMessage( xhr ), 'error' );
			} );
		} );

		$( '.wpbp-stg-delete' ).on( 'click', function () {
			var $card = $( this ).closest( '[data-staging-id]' );

			if ( ! wpbpConfirmed( this, { title: wpbpAdmin.i18n.deleteStagingTitle, message: wpbpAdmin.i18n.cannotUndo, confirmLabel: wpbpAdmin.i18n.delete, danger: true } ) ) {
				return;
			}

			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_staging_delete',
				_wpbp_nonce: wpbpAdmin.nonce,
				staging_site_id: $card.data( 'staging-id' )
			} ).done( function ( response ) {
				if ( response.success ) {
					window.location.reload();
				} else {
					wpbpToast( response.data && response.data.message || wpbpAdmin.i18n.genericError, 'error' );
				}
			} ).fail( function ( xhr ) {
				wpbpToast( wpbpXhrMessage( xhr ), 'error' );
			} );
		} );
	}

	/**
	 * The Security Scan on the System Info page: one check per request, so the
	 * screen shows which is running and what each found as it finishes.
	 */
	function initMalwareScan() {
		var $button = $( '#wpbp-malware-scan-run' );

		if ( ! $button.length ) {
			return;
		}

		var $results = $( '#wpbp-malware-scan-results' );
		var checks = $button.data( 'checks' ) || [];
		var text = $button.data( 'text' ) || {};
		var found = {};

		function count( template, n, total ) {
			return String( template ).replace( '%1$d', n ).replace( '%2$d', total ).replace( '%d', n );
		}

		// What a check found, as lines to show, and how many of them need a look.
		function readCheck( check, data ) {
			var out = { lines: [], attention: 0, failed: false, message: '' };

			if ( null === data || 'object' !== typeof data ) {
				out.failed = true;
				return out;
			}

			if ( check.list ) {
				if ( false === data.available ) {
					out.failed = true;
					out.message = data.message || '';
					return out;
				}

				data = data[ check.list ] || [];
			}

			out.lines = $.map( data, function ( item ) {
				if ( 'string' === typeof item ) {
					return { text: item, flagged: false };
				}

				if ( item && item.file ) {
					return { text: item.file + ' — ' + ( item.patterns || [] ).join( ', ' ), flagged: false };
				}

				if ( item && item.login ) {
					return {
						text: item.login + ' (' + count( text.since, 0 ).replace( '%s', String( item.registered || '' ).slice( 0, 10 ) ) + ')' + ( item.recently_added ? ' — ' + text.newAdmin : '' ),
						flagged: !! item.recently_added
					};
				}

				return null;
			} );

			if ( 'review' === check.level ) {
				out.attention = out.lines.length;
			} else {
				out.attention = out.lines.filter( function ( line ) {
					return line.flagged;
				} ).length;
			}

			return out;
		}

		function attention() {
			return checks.reduce( function ( total, check ) {
				return total + ( found[ check.key ] ? found[ check.key ].attention : 0 );
			}, 0 );
		}

		function drawProgress() {
			var $steps = $( '<ol class="wpbp-lc-steps wpbp-scan-steps"></ol>' );

			checks.forEach( function ( check ) {
				$steps.append(
					$( '<li class="is-waiting"></li>' ).append(
						$( '<span class="wpbp-lc-step-dot" aria-hidden="true"></span>' ),
						$( '<span class="wpbp-lc-step-name"></span>' ).text( check.label )
					)
				);
			} );

			$results.empty().append(
				$( '<div class="wpbp-lc-progress wpbp-scan-progress"></div>' ).append(
					$( '<div class="wpbp-lc-progress-head"></div>' ).append(
						$( '<span class="wpbp-lc-ring" aria-hidden="true"></span>' ),
						$( '<div class="wpbp-lc-progress-text"></div>' ).append(
							$( '<p class="wpbp-lc-progress-label"></p>' ).text( text.title ),
							$( '<p class="wpbp-lc-progress-now" aria-hidden="true"></p>' )
						),
						$( '<span class="wpbp-lc-progress-percent" aria-hidden="true">0%</span>' )
					),
					$( '<div class="wpbp-lc-meter" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span style="width:3%"></span></div>' ).attr( 'aria-label', text.title ),
					$steps,
					$( '<p class="wpbp-lc-progress-foot" aria-hidden="true"></p>' )
				)
			);
		}

		function showStep( index ) {
			var percent = Math.round( 100 * index / checks.length );
			var review = attention();
			var foot = count( text.progress, index, checks.length );

			if ( review ) {
				foot += ' · ' + ( 1 === review ? text.soFarOne : count( text.soFar, review ) );
			}

			$results.find( '.wpbp-lc-progress-now' ).text( checks[ index ] ? checks[ index ].doing : '' );
			$results.find( '.wpbp-lc-progress-percent' ).text( percent + '%' );
			$results.find( '.wpbp-lc-meter' ).attr( 'aria-valuenow', percent ).find( 'span' ).css( 'width', Math.max( 3, percent ) + '%' );
			$results.find( '.wpbp-lc-progress-foot' ).text( foot );
			$results.find( '.wpbp-scan-steps li' ).each( function ( i ) {
				this.className = i < index ? 'is-done' : ( i === index ? 'is-active' : 'is-waiting' );

				if ( i === index ) {
					this.setAttribute( 'aria-current', 'step' );
				} else {
					this.removeAttribute( 'aria-current' );
				}
			} );
		}

		function drawRow( check, result, open ) {
			var tone = result.failed ? 'is-failed' : ( result.attention ? 'is-review' : ( result.lines.length ? 'is-info' : 'is-clear' ) );
			var badge = result.failed ? text.failed : ( result.attention ? count( text.toReview, result.attention ) : ( result.lines.length ? count( text.listed, result.lines.length ) + ( 'recently_changed' === check.key && result.lines.length >= 200 ? '+' : '' ) : text.nothing ) );
			var hasBody = result.failed ? !! result.message : result.lines.length > 0;
			var $row = $( hasBody ? '<details class="wpbp-scan-row"></details>' : '<div class="wpbp-scan-row"></div>' ).addClass( tone );
			var $head = $( hasBody ? '<summary></summary>' : '<div class="wpbp-scan-head"></div>' ).append(
				$( '<span class="wpbp-scan-dot" aria-hidden="true"></span>' ),
				$( '<span class="wpbp-scan-title"></span>' ).text( check.title ),
				$( '<span class="wpbp-scan-badge"></span>' ).text( badge )
			);

			$row.append( $head );

			if ( hasBody ) {
				var $body = $( '<div class="wpbp-scan-body"></div>' );

				if ( result.failed ) {
					$body.append( $( '<p></p>' ).text( result.message ) );
				} else {
					$body.append( $( '<p></p>' ).text( check.why ) );

					var $files = $( '<ul class="wpbp-scan-files"></ul>' );

					result.lines.slice( 0, 50 ).forEach( function ( line ) {
						$files.append( $( '<li></li>' ).text( line.text ).toggleClass( 'is-flagged', line.flagged ) );
					} );

					if ( result.lines.length > 50 ) {
						$files.append( $( '<li class="is-more"></li>' ).text( count( text.more, result.lines.length - 50 ) ) );
					}

					$body.append( $files );
				}

				$row.append( $body );

				if ( open ) {
					$row.attr( 'open', 'open' );
				}
			}

			return $row;
		}

		function drawResults() {
			var review = attention();
			var incomplete = checks.some( function ( check ) {
				return found[ check.key ].failed;
			} );
			var tone = review ? 'is-review' : ( incomplete ? 'is-failed' : 'is-clear' );
			var title = review ? ( 1 === review ? text.oneTitle : count( text.manyTitle, review ) ) : ( incomplete ? text.partial : text.clear );
			var body = review ? text.reviewText : ( incomplete ? text.partialText : text.clearText );
			var $list = $( '<div class="wpbp-scan-list"></div>' );
			var opened = false;

			// What needs a look comes first.
			checks.slice().sort( function ( a, b ) {
				return ( found[ b.key ].attention ? 1 : 0 ) - ( found[ a.key ].attention ? 1 : 0 );
			} ).forEach( function ( check ) {
				var open = ! opened && found[ check.key ].attention > 0;

				opened = opened || open;
				$list.append( drawRow( check, found[ check.key ], open ) );
			} );

			$results.empty().append(
				$( '<div class="wpbp-scan-summary"></div>' ).addClass( tone ).append(
					$( '<span class="wpbp-scan-summary-icon" aria-hidden="true"></span>' ),
					$( '<div></div>' ).append(
						$( '<p class="wpbp-scan-summary-title"></p>' ).text( title ),
						$( '<p class="wpbp-scan-summary-text"></p>' ).text( body )
					)
				),
				$list
			);
		}

		function finish() {
			$button.prop( 'disabled', false ).removeClass( 'is-busy' ).removeAttr( 'aria-busy' ).text( text.again );

			// The finished bar holds for a moment, so even a fast scan reads as complete.
			showStep( checks.length );
			$results.find( '.wpbp-lc-progress-now' ).text( '' );
			window.setTimeout( drawResults, 500 );
		}

		function runCheck( index ) {
			if ( index >= checks.length ) {
				finish();
				return;
			}

			showStep( index );

			$.post( wpbpAdmin.ajaxUrl, {
				action: 'wpbp_malware_scan',
				check: checks[ index ].key,
				_wpbp_nonce: wpbpAdmin.nonce
			} ).done( function ( response ) {
				found[ checks[ index ].key ] = response && response.success
					? readCheck( checks[ index ], response.data )
					: { lines: [], attention: 0, failed: true, message: ( response && response.data && response.data.message ) || '' };
			} ).fail( function ( xhr ) {
				// One check cut off (a slow server) doesn't lose the others.
				found[ checks[ index ].key ] = { lines: [], attention: 0, failed: true, message: wpbpXhrMessage( xhr ) };
			} ).always( function () {
				runCheck( index + 1 );
			} );
		}

		$button.on( 'click', function () {
			found = {};
			$button.prop( 'disabled', true ).addClass( 'is-busy' ).attr( 'aria-busy', 'true' ).text( text.button );
			drawProgress();
			runCheck( 0 );
		} );
	}

	/**
	 * Settings → Import / Export: export to a file, import with a review of
	 * every change, reset to defaults, and undo the last import or reset.
	 */
	function initSettingsTools() {
		var $box = $( '#wpbp-settings-tools' );

		if ( ! $box.length ) {
			return;
		}

		var text = $box.data( 'text' ) || {};
		var $file = $( '#wpbp-st-file' );
		var $zone = $( '#wpbp-st-drop' );
		var $preview = $( '#wpbp-st-preview' );
		var $error = $( '#wpbp-st-error' );
		var loaded = null;
		var DONE_KEY = 'wpbpSettingsDone';

		// The result of the last action, shown after the page reloads with the new values.
		try {
			var last = window.sessionStorage.getItem( DONE_KEY );

			if ( last ) {
				window.sessionStorage.removeItem( DONE_KEY );
				wpbpToast( last, 'success' );
			}
		} catch ( e ) {
			// No session storage: the page itself shows the new values.
		}

		function send( action, data ) {
			return $.post( wpbpAdmin.ajaxUrl, $.extend( { action: 'wpbp_settings_' + action, _wpbp_nonce: wpbpAdmin.nonce }, data || {} ) );
		}

		function reason( response ) {
			return ( response && response.data && response.data.message ) || wpbpAdmin.i18n.genericError;
		}

		function working( $button, on ) {
			$button.prop( 'disabled', on ).toggleClass( 'is-busy', on );

			if ( on ) {
				$button.attr( 'aria-busy', 'true' );
			} else {
				$button.removeAttr( 'aria-busy' );
			}
		}

		function finished( message ) {
			try {
				window.sessionStorage.setItem( DONE_KEY, message );
			} catch ( e ) {
				// The page still reloads with the new values.
			}

			window.location.reload();
		}

		function showError( message ) {
			$error.text( message || '' ).prop( 'hidden', ! message );
		}

		function closePreview() {
			loaded = null;
			$file.val( '' );
			$preview.empty().prop( 'hidden', true );
			$zone.prop( 'hidden', false );
		}

		// JSON values as the form sends them: true and false as 1 and 0, an empty list as ''.
		function prepare( json ) {
			if ( ! json || 'object' !== typeof json || ! json.settings || 'object' !== typeof json.settings || Array.isArray( json.settings ) ) {
				return null;
			}

			var settings = {};

			Object.keys( json.settings ).forEach( function ( key ) {
				var value = json.settings[ key ];

				if ( 'boolean' === typeof value ) {
					settings[ key ] = value ? 1 : 0;
				} else if ( Array.isArray( value ) ) {
					settings[ key ] = value.length ? value : '';
				} else if ( 'string' === typeof value || 'number' === typeof value ) {
					settings[ key ] = value;
				}
			} );

			return {
				settings: settings,
				meta: { plugin: json.plugin, type: json.type, schema: json.schema, version: json.version, site: json.site, exported_at: json.exported_at } // eslint-disable-line camelcase
			};
		}

		function updateImportButton() {
			var total = 0;

			$preview.find( 'input[type="checkbox"]:checked' ).each( function () {
				total += parseInt( $( this ).attr( 'data-count' ), 10 ) || 0;
			} );

			$preview.find( '.wpbp-st-import' )
				.prop( 'disabled', 0 === total )
				.text( 1 === total ? text.importOne : String( text.importMany ).replace( '%d', total ) );
		}

		function drawPreview( data ) {
			var $list = $( '<div class="wpbp-scan-list"></div>' );

			$preview.empty();

			if ( data.site || data.date ) {
				$preview.append(
					$( '<p class="wpbp-st-from"></p>' ).text(
						String( text.from ).replace( '%1$s', data.site || '' ).replace( '%2$s', data.date || '' ).replace( '%3$s', data.from || '' )
					)
				);
			}

			if ( ! data.total ) {
				$preview.append(
					$( '<div class="wpbp-scan-summary is-clear"></div>' ).append(
						$( '<span class="wpbp-scan-summary-icon" aria-hidden="true"></span>' ),
						$( '<div></div>' ).append( $( '<p class="wpbp-scan-summary-title"></p>' ).text( text.same ) )
					),
					$( '<p class="wpbp-button-row"></p>' ).append( $( '<button type="button" class="button wpbp-st-cancel"></button>' ).text( text.cancel ) )
				);
				$preview.prop( 'hidden', false );
				return;
			}

			data.groups.forEach( function ( group ) {
				var $changes = $( '<ul class="wpbp-st-changes"></ul>' );

				group.changes.forEach( function ( change ) {
					$changes.append(
						$( '<li></li>' ).append(
							$( '<span class="wpbp-st-change-name"></span>' ).text( change.label ),
							$( '<span class="wpbp-st-change-values"></span>' ).append(
								$( '<span class="wpbp-st-old"></span>' ).text( change.from ),
								$( '<span aria-hidden="true"> → </span>' ),
								$( '<span class="wpbp-st-new"></span>' ).text( change.to )
							)
						)
					);
				} );

				$list.append(
					$( '<div class="wpbp-scan-row is-info"></div>' ).append(
						$( '<label class="wpbp-scan-head"></label>' ).append(
							$( '<input type="checkbox" checked>' ).val( group.key ).attr( 'data-count', group.changes.length ),
							$( '<span class="wpbp-scan-title"></span>' ).text( group.label ),
							$( '<span class="wpbp-scan-badge"></span>' ).text( 1 === group.changes.length ? text.changeOne : String( text.changes ).replace( '%d', group.changes.length ) )
						),
						$( '<div class="wpbp-scan-body"></div>' ).append( $changes )
					)
				);
			} );

			$preview.append(
				$( '<h3></h3>' ).text( text.review ),
				$( '<p class="description"></p>' ).text( text.reviewText ),
				$list,
				$( '<p class="wpbp-button-row"></p>' ).append(
					$( '<button type="button" class="button button-primary wpbp-st-import"></button>' ),
					$( '<button type="button" class="button wpbp-st-cancel"></button>' ).text( text.cancel )
				)
			);
			$preview.prop( 'hidden', false );
			updateImportButton();
		}

		function readFile( file ) {
			showError( '' );

			if ( ! file ) {
				return;
			}

			if ( file.size > 65536 ) {
				showError( text.tooBig );
				$file.val( '' );
				return;
			}

			var reader = new window.FileReader();

			reader.onerror = function () {
				showError( text.notFile );
			};
			reader.onload = function () {
				var parsed = null;

				try {
					parsed = prepare( JSON.parse( String( reader.result ) ) );
				} catch ( e ) {
					parsed = null;
				}

				if ( ! parsed ) {
					showError( text.notFile );
					$file.val( '' );
					return;
				}

				send( 'preview', parsed ).done( function ( response ) {
					if ( ! response || ! response.success ) {
						showError( reason( response ) );
						$file.val( '' );
						return;
					}

					loaded = parsed;
					$zone.prop( 'hidden', true );
					drawPreview( response.data );
				} ).fail( function ( xhr ) {
					showError( wpbpXhrMessage( xhr ) );
				} );
			};
			reader.readAsText( file );
		}

		$( '#wpbp-st-export' ).on( 'click', function () {
			var $button = $( this );

			working( $button, true );
			send( 'export' ).done( function ( response ) {
				if ( ! response || ! response.success ) {
					wpbpToast( reason( response ), 'error' );
					return;
				}

				var url = window.URL.createObjectURL( new window.Blob( [ JSON.stringify( response.data.content, null, 2 ) ], { type: 'application/json' } ) );
				var link = document.createElement( 'a' );

				link.href = url;
				link.download = response.data.filename;
				document.body.appendChild( link );
				link.click();
				link.remove();
				window.setTimeout( function () {
					window.URL.revokeObjectURL( url );
				}, 1000 );
				wpbpToast( text.exported, 'success' );
			} ).fail( function ( xhr ) {
				wpbpToast( wpbpXhrMessage( xhr ), 'error' );
			} ).always( function () {
				working( $button, false );
			} );
		} );

		$( '#wpbp-st-choose' ).on( 'click', function () {
			$file.trigger( 'click' );
		} );

		$file.on( 'change', function () {
			readFile( this.files && this.files[ 0 ] );
		} );

		$zone.on( 'dragover dragenter', function ( event ) {
			event.preventDefault();
			$zone.addClass( 'is-dragover' );
		} ).on( 'dragleave dragend drop', function () {
			$zone.removeClass( 'is-dragover' );
		} ).on( 'drop', function ( event ) {
			event.preventDefault();
			readFile( event.originalEvent.dataTransfer && event.originalEvent.dataTransfer.files[ 0 ] );
		} );

		$preview.on( 'change', 'input[type="checkbox"]', updateImportButton );
		$preview.on( 'click', '.wpbp-st-cancel', closePreview );

		$preview.on( 'click', '.wpbp-st-import', function () {
			var $button = $( this );
			var groups = $preview.find( 'input[type="checkbox"]:checked' ).map( function () {
				return this.value;
			} ).get();

			if ( ! loaded || ! groups.length ) {
				return;
			}

			showError( '' );
			working( $button, true );
			send( 'import', $.extend( {}, loaded, { groups: groups } ) ).done( function ( response ) {
				if ( response && response.success ) {
					finished( text.imported );
					return;
				}

				working( $button, false );
				showError( reason( response ) );
			} ).fail( function ( xhr ) {
				working( $button, false );
				showError( wpbpXhrMessage( xhr ) );
			} );
		} );

		$( '#wpbp-st-reset' ).on( 'click', function () {
			var $button = $( this );

			wpbpConfirm( { title: text.resetTitle, message: text.resetText, confirmLabel: text.resetGo, danger: true } ).then( function () {
				working( $button, true );
				send( 'reset' ).done( function ( response ) {
					if ( response && response.success ) {
						finished( text.wasReset );
						return;
					}

					working( $button, false );
					wpbpToast( reason( response ), 'error' );
				} ).fail( function ( xhr ) {
					working( $button, false );
					wpbpToast( wpbpXhrMessage( xhr ), 'error' );
				} );
			} );
		} );

		$( '#wpbp-st-undo' ).on( 'click', function () {
			var $button = $( this );

			working( $button, true );
			send( 'undo' ).done( function ( response ) {
				if ( response && response.success ) {
					finished( text.undone );
					return;
				}

				working( $button, false );
				wpbpToast( reason( response ), 'error' );
			} ).fail( function ( xhr ) {
				working( $button, false );
				wpbpToast( wpbpXhrMessage( xhr ), 'error' );
			} );
		} );
	}

	/**
	 * WordPress makes a page as tall as its menu. On a site with a long menu, a short Wrensafe screen
	 * would scroll away and leave an empty page beside the menu, so it stays in view instead. Screens
	 * taller than the menu scroll as usual.
	 */
	( function keepContentInView() {
		var wrap = document.querySelector( '.wpbp-wrap' );
		var body = document.getElementById( 'wpbody-content' );
		var menu = document.getElementById( 'adminmenuwrap' );
		var bar = document.getElementById( 'wpadminbar' );
		var page = document.getElementById( 'wpwrap' );
		var frame = 0;

		if ( ! wrap || ! body || ! menu || ! page || ! window.ResizeObserver ) {
			return;
		}

		function fit() {
			var barHeight = bar ? bar.offsetHeight : 0;
			var menuBottom = menu.offsetHeight + barHeight;
			var top;
			var follows;

			frame = 0;
			body.style.minHeight = '';
			top = body.getBoundingClientRect().top + window.scrollY;
			follows = window.matchMedia( '(min-width: 783px)' ).matches && top + body.offsetHeight < menuBottom;
			wrap.classList.toggle( 'wpbp-follows-menu', follows );
			page.classList.toggle( 'wpbp-follows-page', follows );

			if ( ! follows ) {
				return;
			}

			body.style.minHeight = ( menuBottom - top - ( parseFloat( window.getComputedStyle( body ).paddingBottom ) || 0 ) ) + 'px';
			// Taller than the window: it scrolls to its end first, then holds there.
			wrap.style.setProperty( '--wpbp-follow-top', Math.min( barHeight + 14, window.innerHeight - wrap.offsetHeight - 16 ) + 'px' );
		}

		function schedule() {
			if ( ! frame ) {
				frame = window.requestAnimationFrame( fit );
			}
		}

		var watcher = new window.ResizeObserver( schedule );

		watcher.observe( wrap );
		watcher.observe( menu );
		window.addEventListener( 'resize', schedule );
		schedule();
	}() );

} )( jQuery );
