<?php

if (!defined('ABSPATH')) {
    exit;
}

final class ASO_Security
{
    public const MAX_REPLAY_SKEW_SECONDS = 300;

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
        int $max_skew = self::MAX_REPLAY_SKEW_SECONDS
    ): bool {
        if ($secret === '' || $signature === '') {
            return false;
        }
        if (abs(time() - $timestamp) > $max_skew) {
            return false;
        }
        $expected = self::sign_request($secret, $timestamp, $raw_body);
        return hash_equals($expected, strtolower(trim($signature)));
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
