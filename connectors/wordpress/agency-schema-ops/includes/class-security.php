<?php

if (!defined('ABSPATH') && !defined('ASO_PHP_TESTS')) {
    exit;
}

final class ASO_Security
{
    public const MAX_REPLAY_SKEW_SECONDS = 300;
    public const REQUEST_ID_TTL_SECONDS = 600; // 10 minutes
    public const OPTION_REPLAY_CACHE = 'aso_webhook_request_ids_v1';

    /**
     * Canonical signature format matching api-server: HMAC-SHA256("{timestamp}.{raw_body}").
     */
    public static function sign_request(string $secret, int $timestamp, string $raw_body): string
    {
        return hash_hmac('sha256', $timestamp . '.' . $raw_body, $secret);
    }

    public static function verify_signature(
        string $secret,
        int $timestamp,
        string $raw_body,
        string $signature,
        int $max_skew = self::MAX_REPLAY_SKEW_SECONDS,
        ?int $now = null
    ): bool {
        if ($secret === '' || $signature === '') {
            return false;
        }
        $current_time = $now ?? time();
        if (abs($current_time - $timestamp) > $max_skew) {
            return false;
        }
        $expected = self::sign_request($secret, $timestamp, $raw_body);
        return hash_equals($expected, strtolower(trim($signature)));
    }

    /**
     * Anti-replay guard (requirement Н2): records accepted request IDs for 10 minutes.
     * Returns false when the request ID was already seen (caller should respond HTTP 409).
     */
    public static function check_and_record_request_id(
        string $request_id,
        ?callable $reader = null,
        ?callable $writer = null,
        ?int $now = null
    ): bool {
        $clean = trim($request_id);
        if ($clean === '') {
            return true;
        }
        $ts = $now ?? time();
        $cutoff = $ts - self::REQUEST_ID_TTL_SECONDS;
        $stored = $reader !== null ? $reader(self::OPTION_REPLAY_CACHE, []) : get_option(self::OPTION_REPLAY_CACHE, []);
        $seen = is_array($stored) ? $stored : [];

        // Prune expired IDs.
        $active = [];
        foreach ($seen as $id => $recorded_at) {
            if ((int) $recorded_at >= $cutoff) {
                $active[(string) $id] = (int) $recorded_at;
            }
        }

        if (array_key_exists($clean, $active)) {
            return false;
        }

        $active[$clean] = $ts;
        if (count($active) > 500) {
            asort($active);
            $active = array_slice($active, -500, null, true);
        }

        if ($writer !== null) {
            $writer(self::OPTION_REPLAY_CACHE, $active);
        } else {
            update_option(self::OPTION_REPLAY_CACHE, $active, false);
        }
        return true;
    }

    /**
     * Checks Origin against configured allowlist (requirement Н3).
     * If no allowlist is configured, returns null (blocks cross-origin browser access by default).
     */
    public static function resolve_allowed_cors_origin(string $origin, array $allowlist): ?string
    {
        $clean = rtrim(strtolower(trim($origin)), '/');
        if ($clean === '' || empty($allowlist)) {
            return null;
        }
        foreach ($allowlist as $allowed) {
            $norm = rtrim(strtolower(trim((string) $allowed)), '/');
            if ($norm !== '' && hash_equals($norm, $clean)) {
                return $origin;
            }
        }
        return null;
    }

    public static function current_host(): string
    {
        $host = wp_parse_url(home_url(), PHP_URL_HOST);
        return is_string($host) ? strtolower(trim($host)) : '';
    }

    /**
     * Blocks sync on staging/dev clones or mismatched home_url().
     *
     * @return array{ok: bool, reason: string, current_host: string, env_type: string}
     */
    public static function check_staging_guard(ASO_Config $config): array
    {
        $current_host = self::current_host();
        $allowed_host = strtolower(trim((string) $config->get('allowed_host', '')));
        $env_type = function_exists('wp_get_environment_type')
            ? (string) wp_get_environment_type()
            : 'production';

        if ($allowed_host === '') {
            return [
                'ok' => false,
                'reason' => 'allowed_host не задан в настройках коннектора.',
                'current_host' => $current_host,
                'env_type' => $env_type,
            ];
        }

        if ($current_host === '' || $current_host !== $allowed_host) {
            return [
                'ok' => false,
                'reason' => sprintf(
                    'Домен сайта (%s) не совпадает с allowed_host (%s). Синхронизация заблокирована (Staging/Clone Guard).',
                    $current_host !== '' ? $current_host : 'unknown',
                    $allowed_host
                ),
                'current_host' => $current_host,
                'env_type' => $env_type,
            ];
        }

        if ($env_type !== 'production' && !$config->get('allow_non_production', false)) {
            return [
                'ok' => false,
                'reason' => sprintf(
                    'Окружение WordPress = "%s" (не production). Синхронизация поставлена на паузу.',
                    $env_type
                ),
                'current_host' => $current_host,
                'env_type' => $env_type,
            ];
        }

        return [
            'ok' => true,
            'reason' => '',
            'current_host' => $current_host,
            'env_type' => $env_type,
        ];
    }

    /**
     * Parses raw JSON-LD or a `<script type="application/ld+json">...</script>` snippet,
     * validates that it decodes cleanly as a JSON object/array, and rebuilds an XSS-safe
     * `<script type="application/ld+json">` tag. Returns null on invalid or non-JSON input.
     */
    public static function sanitize_jsonld_script(string $input): ?string
    {
        $trimmed = trim($input);
        if ($trimmed === '') {
            return null;
        }

        if (str_starts_with($trimmed, '<')) {
            if (!preg_match('/^<script\b[^>]*type=["\']application\/ld\+json["\'][^>]*>(.*)<\/script>$/is', $trimmed, $matches)) {
                return null;
            }
            $json_body = trim($matches[1]);
        } else {
            $json_body = $trimmed;
        }

        if ($json_body === '') {
            return null;
        }

        $decoded = json_decode($json_body, true);
        if (json_last_error() !== JSON_ERROR_NONE || !is_array($decoded)) {
            return null;
        }

        $flags = JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP;
        $encoded = function_exists('wp_json_encode')
            ? wp_json_encode($decoded, $flags)
            : json_encode($decoded, $flags);

        if (!is_string($encoded) || $encoded === '') {
            return null;
        }

        return "<script type=\"application/ld+json\">\n" . $encoded . "\n</script>";
    }
}
