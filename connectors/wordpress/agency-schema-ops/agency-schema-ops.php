<?php
/**
 * Plugin Name: Agency Schema Ops Connector
 * Plugin URI: https://github.com/agency-schema-ops/connector
 * Description: Zero-impact delivery connector for Agency Schema Ops. Stores pre-compiled JSON-LD snapshots locally, outputs them in wp_head, suppresses duplicate schema from SEO plugins, and syncs WP/WC/ACF changes via HMAC-signed webhooks.
 * Version: 0.1.0
 * Requires at least: 6.2
 * Requires PHP: 8.1
 * Author: Agency Schema Ops
 * License: MIT
 * Text Domain: agency-schema-ops
 */

if (!defined('ABSPATH')) {
    exit;
}

define('ASO_VERSION', '0.1.0');
define('ASO_PLUGIN_DIR', plugin_dir_path(__FILE__));
define('ASO_PLUGIN_FILE', __FILE__);

require_once ASO_PLUGIN_DIR . 'includes/class-config.php';
require_once ASO_PLUGIN_DIR . 'includes/class-security.php';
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
    $purger = new ASO_Cache_Purger();
    $collector = new ASO_Collector();
    $client = new ASO_Api_Client($config);

    $renderer = new ASO_Renderer($storage);
    $renderer->register();

    $deduplicator = new ASO_Deduplicator($config, $renderer);
    $deduplicator->register();

    $hooks = new ASO_Hooks($config, $storage, $purger, $collector, $client);
    $hooks->register();

    $webhook = new ASO_Webhook($config, $storage, $purger);
    $webhook->register();

    if (is_admin()) {
        $admin = new ASO_Admin($config, $storage, $collector, $client);
        $admin->register();
    }
});
