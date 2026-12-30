<?php

if (!defined('ABSPATH') && !defined('ASO_PHP_TESTS')) {
    exit;
}

final class ASO_Config
{
    public const OPTION_KEY = 'aso_connector_settings';

    /** @var array<string, mixed> */
    private array $cache;

    /**
     * @param array<string, mixed>|null $overrides Optional in-memory config for PHP unit tests.
     */
    public function __construct(?array $overrides = null)
    {
        if ($overrides !== null) {
            $this->cache = array_merge($this->defaults(), $overrides);
            return;
        }
        $this->cache = $this->load();
    }

    /**
     * @return array<string, mixed>
     */
    public function get_all(): array
    {
        return $this->cache;
    }

    public function get(string $key, mixed $default = null): mixed
    {
        return $this->cache[$key] ?? $default;
    }

    /**
     * @param array<string, mixed> $raw_input
     * @return array<string, mixed>
     */
    public function save(array $raw_input): array
    {
        $sanitized = $this->sanitize($raw_input);
        update_option(self::OPTION_KEY, $sanitized, false);
        $this->cache = $sanitized;
        return $sanitized;
    }

    public function is_configured(): bool
    {
        return $this->get('api_url', '') !== ''
            && $this->get('project_id', '') !== ''
            && $this->get('api_key', '') !== ''
            && $this->get('hmac_secret', '') !== ''
            && $this->get('allowed_host', '') !== '';
    }

    /**
     * @return array<int, string>
     */
    public function get_allowed_origins(): array
    {
        $raw = (string) $this->get('allowed_origins', '');
        $origins = [];
        foreach (preg_split('/[\r\n,]+/', $raw) ?: [] as $line) {
            $trimmed = rtrim(trim($line), '/');
            if ($trimmed !== '') {
                $origins[] = strtolower($trimmed);
            }
        }
        return array_values(array_unique($origins));
    }

    /**
     * @return array<int, string>
     */
    public function get_disabled_dedup_types(): array
    {
        $raw = (string) $this->get('disabled_dedup_types', '');
        $types = [];
        foreach (preg_split('/[\r\n,]+/', $raw) ?: [] as $item) {
            $trimmed = trim($item);
            if ($trimmed !== '') {
                $types[] = $trimmed;
            }
        }
        return array_values(array_unique($types));
    }

    /**
     * @return array<string, mixed>
     */
    private function load(): array
    {
        $stored = get_option(self::OPTION_KEY, []);
        if (!is_array($stored)) {
            $stored = [];
        }
        return array_merge($this->defaults(), $stored);
    }

    /**
     * @return array<string, mixed>
     */
    private function defaults(): array
    {
        return [
            'api_url' => '',
            'project_id' => '',
            'api_key' => '',
            'hmac_secret' => '',
            'allowed_host' => '',
            'allowed_origins' => '',
            'gtin_meta_key' => '',
            'brand_attribute' => '',
            'disabled_dedup_types' => '',
            'suppress_yoast' => true,
            'suppress_rankmath' => true,
            'suppress_wc' => true,
            'allow_non_production' => false,
        ];
    }

    /**
     * @param array<string, mixed> $raw
     * @return array<string, mixed>
     */
    private function sanitize(array $raw): array
    {
        $api_url = isset($raw['api_url']) ? esc_url_raw(trim((string) $raw['api_url'])) : '';
        $api_url = rtrim($api_url, '/');

        $allowed_host = isset($raw['allowed_host']) ? sanitize_text_field((string) $raw['allowed_host']) : '';
        $allowed_host = strtolower(trim($allowed_host));
        $allowed_host = preg_replace('#^https?://#i', '', $allowed_host) ?? $allowed_host;
        $allowed_host = explode('/', $allowed_host)[0];
        $allowed_host = explode(':', $allowed_host)[0];

        return [
            'api_url' => $api_url,
            'project_id' => isset($raw['project_id']) ? sanitize_text_field(trim((string) $raw['project_id'])) : '',
            'api_key' => isset($raw['api_key']) ? sanitize_text_field(trim((string) $raw['api_key'])) : '',
            'hmac_secret' => isset($raw['hmac_secret']) ? sanitize_text_field(trim((string) $raw['hmac_secret'])) : '',
            'allowed_host' => $allowed_host,
            'allowed_origins' => isset($raw['allowed_origins']) ? sanitize_textarea_field((string) $raw['allowed_origins']) : '',
            'gtin_meta_key' => isset($raw['gtin_meta_key']) ? sanitize_text_field(trim((string) $raw['gtin_meta_key'])) : '',
            'brand_attribute' => isset($raw['brand_attribute']) ? sanitize_text_field(trim((string) $raw['brand_attribute'])) : '',
            'disabled_dedup_types' => isset($raw['disabled_dedup_types']) ? sanitize_textarea_field((string) $raw['disabled_dedup_types']) : '',
            'suppress_yoast' => !empty($raw['suppress_yoast']),
            'suppress_rankmath' => !empty($raw['suppress_rankmath']),
            'suppress_wc' => !empty($raw['suppress_wc']),
            'allow_non_production' => !empty($raw['allow_non_production']),
        ];
    }
}
