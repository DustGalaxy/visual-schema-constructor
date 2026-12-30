<?php

if (!defined('ABSPATH')) {
    exit;
}

final class ASO_Webhook
{
    private ASO_Config $config;
    private ASO_Storage $storage;
    private ASO_Cache_Purger $purger;

    public function __construct(
        ASO_Config $config,
        ASO_Storage $storage,
        ASO_Cache_Purger $purger
    ) {
        $this->config = $config;
        $this->storage = $storage;
        $this->purger = $purger;
    }

    public function register(): void
    {
        add_action('rest_api_init', [$this, 'register_routes']);
        add_action('rest_api_init', [$this, 'register_cors_filter']);
    }

    public function register_cors_filter(): void
    {
        add_filter('rest_pre_serve_request', [$this, 'send_webhook_cors_headers'], 10, 4);
    }

    /**
     * Adds scoped CORS headers exclusively for the /schema-ops/v1/webhook route
     * so standalone browser Control Plane builds can push signed snapshots directly.
     *
     * @param bool             $served
     * @param WP_HTTP_Response $result
     * @param WP_REST_Request  $request
     * @param WP_REST_Server   $server
     * @return bool
     */
    public function send_webhook_cors_headers($served, $result, $request, $server)
    {
        if ($request instanceof WP_REST_Request && $request->get_route() === '/schema-ops/v1/webhook') {
            $origin = isset($_SERVER['HTTP_ORIGIN']) ? trim((string) $_SERVER['HTTP_ORIGIN']) : '*';
            header('Access-Control-Allow-Origin: ' . ($origin !== '' ? $origin : '*'));
            header('Vary: Origin');
            header('Access-Control-Allow-Methods: POST, OPTIONS');
            header('Access-Control-Allow-Headers: Content-Type, X-SchemaOps-Timestamp, X-SchemaOps-Signature');
        }
        return $served;
    }

    public function register_routes(): void
    {
        register_rest_route('schema-ops/v1', '/webhook', [
            'methods' => 'POST',
            'callback' => [$this, 'handle_webhook'],
            // Authentication is enforced manually inside handle_webhook via HMAC + Staging Guard
            // so 401/403 status codes and raw body verification remain exact.
            'permission_callback' => '__return_true',
        ]);
    }

    public function handle_webhook(WP_REST_Request $request): WP_REST_Response
    {
        $guard = ASO_Security::check_staging_guard($this->config);
        if (!$guard['ok']) {
            return new WP_REST_Response(['error' => $guard['reason']], 403);
        }

        $raw_body = $request->get_body();
        $timestamp_raw = (string) $request->get_header('x-schemaops-timestamp');
        $signature = (string) $request->get_header('x-schemaops-signature');
        $secret = (string) $this->config->get('hmac_secret', '');

        if ($timestamp_raw === '' || !ctype_digit($timestamp_raw)) {
            return new WP_REST_Response(['error' => 'Invalid X-SchemaOps-Timestamp'], 401);
        }

        if (!ASO_Security::verify_signature($secret, (int) $timestamp_raw, $raw_body, $signature)) {
            return new WP_REST_Response(['error' => 'Invalid or expired HMAC signature'], 401);
        }

        $payload = json_decode($raw_body, true);
        if (!is_array($payload)) {
            return new WP_REST_Response(['error' => 'Invalid JSON payload'], 400);
        }

        $event = (string) ($payload['event'] ?? '');
        $items = isset($payload['items']) && is_array($payload['items']) ? $payload['items'] : [];
        $processed = 0;

        foreach ($items as $item) {
            if (!is_array($item)) {
                continue;
            }
            $source_id = sanitize_text_field((string) ($item['source_id'] ?? ''));
            if ($source_id === '') {
                continue;
            }

            if ($event === 'snapshot.delete') {
                $this->storage->delete_by_source_id($source_id);
                $this->purger->purge_source($source_id);
                $processed++;
                continue;
            }

            if ($event === 'snapshot.upsert') {
                $canonical_url = esc_url_raw((string) ($item['canonical_url'] ?? ''));
                $version = (int) ($item['version'] ?? 1);
                $sha256 = sanitize_text_field((string) ($item['sha256'] ?? ''));
                $raw_input = '';
                if (isset($item['compiled_jsonld']) && is_array($item['compiled_jsonld'])) {
                    $raw_input = function_exists('wp_json_encode')
                        ? (string) wp_json_encode($item['compiled_jsonld'])
                        : (string) json_encode($item['compiled_jsonld']);
                } else {
                    $raw_input = (string) ($item['rendered_script'] ?? '');
                }

                $safe_script = ASO_Security::sanitize_jsonld_script($raw_input);
                if ($safe_script === null) {
                    continue;
                }

                $this->storage->upsert($source_id, $canonical_url, $version, $sha256, $safe_script);
                $this->purger->purge_source($source_id, $canonical_url);
                $processed++;
            }
        }

        return new WP_REST_Response([
            'status' => 'ok',
            'event' => $event,
            'processed' => $processed,
        ], 200);
    }
}
