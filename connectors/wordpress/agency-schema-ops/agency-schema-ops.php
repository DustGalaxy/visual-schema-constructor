<?php
/**
 * Plugin Name: Visual Schema Constructor Connector
 * Plugin URI: https://github.com/DustGalaxy/visual-schema-constructor
 * Description: Compiles Schema.org JSON-LD inside WordPress from VSC project templates using live WP/WC/ACF data, with selective deduplication for Yoast/Rank Math/WooCommerce, versioned rollback, error logging, and HMAC-signed webhooks.
 * Version: 0.2.0
 * Requires at least: 6.2
 * Requires PHP: 8.1
 * Author: Visual Schema Constructor
 * License: Apache-2.0
 * Text Domain: agency-schema-ops
 */

if (!defined('ABSPATH')) {
    exit;
}

define('ASO_VERSION', '0.2.0');
define('ASO_PLUGIN_DIR', plugin_dir_path(__FILE__));
define('ASO_PLUGIN_FILE', __FILE__);

require_once ASO_PLUGIN_DIR . 'includes/class-config.php';
require_once ASO_PLUGIN_DIR . 'includes/class-security.php';
require_once ASO_PLUGIN_DIR . 'includes/class-schema-normalizer.php';
require_once ASO_PLUGIN_DIR . 'includes/class-schema-compiler.php';
require_once ASO_PLUGIN_DIR . 'includes/class-schema-validator.php';
require_once ASO_PLUGIN_DIR . 'includes/class-project-store.php';
require_once ASO_PLUGIN_DIR . 'includes/class-template-matcher.php';
require_once ASO_PLUGIN_DIR . 'includes/class-error-log.php';
require_once ASO_PLUGIN_DIR . 'includes/class-storage.php';
require_once ASO_PLUGIN_DIR . 'includes/class-cache-purger.php';
require_once ASO_PLUGIN_DIR . 'includes/class-deduplicator.php';
require_once ASO_PLUGIN_DIR . 'includes/class-renderer.php';
require_once ASO_PLUGIN_DIR . 'includes/class-collector.php';
require_once ASO_PLUGIN_DIR . 'includes/class-api-client.php';
require_once ASO_PLUGIN_DIR . 'includes/class-hooks.php';
require_once ASO_PLUGIN_DIR . 'includes/class-webhook.php';
require_once ASO_PLUGIN_DIR . 'includes/class-admin.php';

register_activation_hook(__FILE__, ['ASO_Storage', 'install']);

add_action('plugins_loaded', static function (): void {
    $config = new ASO_Config();
    $storage = new ASO_Storage();
    $project_store = new ASO_Project_Store();
    $error_log = new ASO_Error_Log();
    $purger = new ASO_Cache_Purger();
    $collector = new ASO_Collector($config);
    $client = new ASO_Api_Client($config);

    $renderer = new ASO_Renderer($storage, $project_store, $collector, $error_log);
    $renderer->register();

    $deduplicator = new ASO_Deduplicator($config, $renderer);
    $deduplicator->register();

    $hooks = new ASO_Hooks($config, $storage, $purger, $collector, $client);
    $hooks->register();

    $webhook = new ASO_Webhook($config, $storage, $purger, $project_store, $collector);
    $webhook->register();

    if (is_admin()) {
        $admin = new ASO_Admin($config, $storage, $collector, $client, $project_store, $error_log, $purger);
        $admin->register();
    }
});
