<?php

if (!defined('ABSPATH')) {
    exit;
}

final class ASO_Api_Client
{
    private ASO_Config $config;

    public function __construct(ASO_Config $config)
    {
        $this->config = $config;
    }

    /**
     * @param array<string, mixed> $payload
     * @return array<string, mixed>|WP_Error
     */
    public function send_discovery(array $payload): array|WP_Error
    {
        $project_id = (string) $this->config->get('project_id', '');
        return $this->request('POST', "/api/v1/connector/projects/{$project_id}/discovery", $payload);
    }

    /**
     * @param array<int, array<string, mixed>> $items
     * @return array<string, mixed>|WP_Error
     */
    public function ingest_items(array $items): array|WP_Error
    {
        $project_id = (string) $this->config->get('project_id', '');
        return $this->request('POST', "/api/v1/connector/projects/{$project_id}/ingest", [
            'items' => array_values($items),
        ]);
    }

    /**
     * @return array<string, mixed>|WP_Error
     */
    public function pull_snapshots(?string $source_id = null): array|WP_Error
    {
        $project_id = (string) $this->config->get('project_id', '');
        $path = "/api/v1/connector/projects/{$project_id}/snapshots";
        if ($source_id !== null && $source_id !== '') {
            $path .= '?source_id=' . rawurlencode($source_id);
        }
        return $this->request('GET', $path, null);
    }

    /**
     * @param array<string, mixed>|null $json_body
     * @return array<string, mixed>|WP_Error
     */
    private function request(string $method, string $path, ?array $json_body): array|WP_Error
    {
        if (!$this->config->is_configured()) {
            return new WP_Error('aso_not_configured', 'Agency Schema Ops: коннектор не настроен.');
        }

        $guard = ASO_Security::check_staging_guard($this->config);
        if (!$guard['ok']) {
            return new WP_Error('aso_staging_blocked', $guard['reason']);
        }

        $api_url = rtrim((string) $this->config->get('api_url', ''), '/');
        $api_key = (string) $this->config->get('api_key', '');
        $hmac_secret = (string) $this->config->get('hmac_secret', '');

        $raw_body = '';
        if ($json_body !== null) {
            $encoded = wp_json_encode($json_body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            if (!is_string($encoded)) {
                return new WP_Error('aso_encode_error', 'Не удалось сериализовать JSON.');
            }
            $raw_body = $encoded;
        }

        $timestamp = time();
        $signature = ASO_Security::sign_request($hmac_secret, $timestamp, $raw_body);

        $args = [
            'method' => $method,
            'timeout' => 10,
            'headers' => [
                'Authorization' => 'Bearer ' . $api_key,
                'X-SchemaOps-Host' => $guard['current_host'],
                'X-SchemaOps-Timestamp' => (string) $timestamp,
                'X-SchemaOps-Signature' => $signature,
                'Content-Type' => 'application/json',
            ],
        ];
        if ($raw_body !== '') {
            $args['body'] = $raw_body;
        }

        $response = wp_remote_request($api_url . $path, $args);
        if (is_wp_error($response)) {
            return $response;
        }

        $code = (int) wp_remote_retrieve_response_code($response);
        $resp_body = (string) wp_remote_retrieve_body($response);
        $decoded = json_decode($resp_body, true);

        if ($code < 200 || $code >= 300) {
            $msg = is_array($decoded) && isset($decoded['error'])
                ? (string) $decoded['error']
                : "HTTP {$code}";
            return new WP_Error('aso_api_error', $msg, ['status' => $code]);
        }

        return is_array($decoded) ? $decoded : [];
    }
}
