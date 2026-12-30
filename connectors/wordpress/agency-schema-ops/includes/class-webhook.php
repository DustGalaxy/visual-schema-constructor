<?php

if (!defined('ABSPATH')) {
    exit;
}

final class ASO_Webhook
{
    private ASO_Config $config;
    private ASO_Storage $storage;
    private ASO_Cache_Purger $purger;
    private ?ASO_Project_Store $project_store;
    private ?ASO_Collector $collector;

    public function __construct(
        ASO_Config $config,
        ASO_Storage $storage,
        ASO_Cache_Purger $purger,
        ?ASO_Project_Store $project_store = null,
        ?ASO_Collector $collector = null
    ) {
        $this->config = $config;
        $this->storage = $storage;
        $this->purger = $purger;
        $this->project_store = $project_store;
        $this->collector = $collector;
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
     * Requirement Н3: strictly allow only configured Origins on /schema-ops/v1/webhook.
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
            $origin = isset($_SERVER['HTTP_ORIGIN']) ? trim((string) $_SERVER['HTTP_ORIGIN']) : '';
            $allowed = ASO_Security::resolve_allowed_cors_origin($origin, $this->config->get_allowed_origins());
            if ($allowed !== null) {
                header('Access-Control-Allow-Origin: ' . $allowed);
                header('Vary: Origin');
                header('Access-Control-Allow-Methods: POST, OPTIONS');
                header('Access-Control-Allow-Headers: Content-Type, X-SchemaOps-Timestamp, X-SchemaOps-Signature, X-SchemaOps-Request-Id');
            }
        }
        return $served;
    }

    public function register_routes(): void
    {
        register_rest_route('schema-ops/v1', '/webhook', [
            'methods' => 'POST',
            'callback' => [$this, 'handle_webhook'],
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
        $request_id = (string) $request->get_header('x-schemaops-request-id');
        $secret = (string) $this->config->get('hmac_secret', '');

        if ($timestamp_raw === '' || !ctype_digit($timestamp_raw)) {
            return new WP_REST_Response(['error' => 'Invalid X-SchemaOps-Timestamp'], 401);
        }

        if (!ASO_Security::verify_signature($secret, (int) $timestamp_raw, $raw_body, $signature)) {
            return new WP_REST_Response(['error' => 'Invalid or expired HMAC signature'], 401);
        }

        // Requirement Н2: reject replayed request IDs within 10 minutes with HTTP 409.
        if (!ASO_Security::check_and_record_request_id($request_id)) {
            return new WP_REST_Response(['error' => 'Duplicate X-SchemaOps-Request-Id (replay rejected)'], 409);
        }

        $payload = json_decode($raw_body, true);
        if (!is_array($payload)) {
            return new WP_REST_Response(['error' => 'Invalid JSON payload'], 400);
        }

        $event = (string) ($payload['event'] ?? '');

        // Requirement Ф2: publish full project templates via signed webhook.
        if ($event === 'project.publish') {
            if ($this->project_store === null) {
                return new WP_REST_Response(['error' => 'Project store unavailable'], 500);
            }
            $project_data = isset($payload['project']) && is_array($payload['project'])
                ? $payload['project']
                : $payload;
            $saved = $this->project_store->save_project($project_data, 'webhook');
            if (!$saved['ok']) {
                return new WP_REST_Response(['error' => $saved['error'] ?? 'Invalid project payload'], 400);
            }
            $this->purger->purge_all();
            return new WP_REST_Response([
                'status' => 'ok',
                'event' => 'project.publish',
                'version' => $saved['version'] ?? 1,
                'sha256' => $saved['sha256'] ?? '',
            ], 200);
        }

        // Requirement Ф20 / Н6: return published sample pages filtered to requested fields.
        if ($event === 'pages.sample') {
            if ($this->collector === null) {
                return new WP_REST_Response(['error' => 'Collector unavailable'], 500);
            }
            $limit = isset($payload['limit']) ? (int) $payload['limit'] : 20;
            $used_fields = isset($payload['fields']) && is_array($payload['fields'])
                ? array_values(array_filter($payload['fields'], 'is_string'))
                : [];
            $active_project = $this->project_store !== null ? $this->project_store->get_active_project() : null;
            $templates = is_array($active_project['templates'] ?? null) ? $active_project['templates'] : [];
            $pages = $this->collector->collect_sample_pages($limit, $used_fields, $templates);

            return new WP_REST_Response([
                'status' => 'ok',
                'event' => 'pages.sample',
                'count' => count($pages),
                'pages' => $pages,
            ], 200);
        }

        // Legacy snapshot events (Н11).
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
