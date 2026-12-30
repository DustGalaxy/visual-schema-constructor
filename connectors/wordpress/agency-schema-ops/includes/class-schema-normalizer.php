<?php
/**
 * Pure PHP 8.1+ normalizers matching crates/schema-core/src/normalize/mod.rs.
 *
 * @package AgencySchemaOps
 */

if (!defined('ABSPATH') && !defined('ASO_PHP_TESTS')) {
    exit;
}

final class ASO_Schema_Normalizer
{
    public const TRACKING_EXACT = [
        'fbclid',
        'gclid',
        'yclid',
        '_openstat',
        'mc_cid',
        'mc_eid',
    ];

    public const VALID_ITEM_AVAILABILITY = [
        'BackOrder',
        'Discontinued',
        'InStock',
        'InStoreOnly',
        'LimitedAvailability',
        'MadeToOrder',
        'OnlineOnly',
        'OutOfStock',
        'PreOrder',
        'PreSale',
        'Reserved',
        'SoldOut',
    ];

    public static function normalize_url_with_base(string $raw, ?string $base_host = null): ?string
    {
        $trimmed = trim($raw);
        if ($trimmed === '') {
            return null;
        }

        $lower_prefix = strtolower(substr($trimmed, 0, 8));
        if (str_starts_with($lower_prefix, 'http://') || str_starts_with($lower_prefix, 'https://')) {
            return self::sanitize_http_url($trimmed);
        }

        if (str_starts_with($trimmed, '/')) {
            if ($base_host === null || trim($base_host) === '') {
                return null;
            }
            $host = strtolower(trim($base_host));
            if (str_starts_with($trimmed, '//')) {
                $trimmed = '/' . ltrim($trimmed, '/');
            }
            return self::sanitize_http_url('https://' . $host . $trimmed);
        }

        return null;
    }

    public static function sanitize_http_url(string $url): ?string
    {
        $trimmed = trim($url);
        if ($trimmed === '') {
            return null;
        }

        $parts = parse_url($trimmed);
        if (!is_array($parts)) {
            return null;
        }

        $scheme = isset($parts['scheme']) ? strtolower((string) $parts['scheme']) : '';
        if ($scheme !== 'http' && $scheme !== 'https') {
            return null;
        }

        $host = isset($parts['host']) ? strtolower((string) $parts['host']) : '';
        if ($host === '') {
            return null;
        }

        $port = isset($parts['port']) ? ':' . (int) $parts['port'] : '';
        $path = isset($parts['path']) ? (string) $parts['path'] : '/';
        if ($path === '') {
            $path = '/';
        }
        $path = preg_replace('#/+#', '/', $path) ?? $path;

        $query = '';
        if (isset($parts['query']) && $parts['query'] !== '') {
            $kept = [];
            foreach (explode('&', (string) $parts['query']) as $pair) {
                if ($pair === '') {
                    continue;
                }
                $eq_pos = strpos($pair, '=');
                if ($eq_pos === false) {
                    $k = urldecode($pair);
                    $v = '';
                } else {
                    $k = urldecode(substr($pair, 0, $eq_pos));
                    $v = urldecode(substr($pair, $eq_pos + 1));
                }
                $lk = strtolower($k);
                if (str_starts_with($lk, 'utm_') || in_array($lk, self::TRACKING_EXACT, true)) {
                    continue;
                }
                $kept[] = [$k, $v];
            }
            usort($kept, static function (array $a, array $b): int {
                $cmp = strcmp($a[0], $b[0]);
                return $cmp !== 0 ? $cmp : strcmp($a[1], $b[1]);
            });
            if (!empty($kept)) {
                $encoded_pairs = [];
                foreach ($kept as [$k, $v]) {
                    $encoded_pairs[] = rawurlencode($k) . '=' . rawurlencode($v);
                }
                $query = '?' . implode('&', $encoded_pairs);
            }
        }

        $fragment = isset($parts['fragment']) && $parts['fragment'] !== ''
            ? '#' . (string) $parts['fragment']
            : '';

        return $scheme . '://' . $host . $port . $path . $query . $fragment;
    }

    public static function is_valid_http_url(string $raw): bool
    {
        return self::sanitize_http_url($raw) !== null;
    }

    public static function normalize_phone_e164(string $raw): ?string
    {
        $trimmed = trim($raw);
        if ($trimmed === '' || !str_starts_with($trimmed, '+')) {
            return null;
        }
        $digits = preg_replace('/[^0-9]/', '', $trimmed) ?? '';
        $len = strlen($digits);
        if ($len >= 7 && $len <= 15) {
            return '+' . $digits;
        }
        return null;
    }

    /**
     * @return array{kind: 'valid'|'ambiguous'|'ambiguous_dot'|'invalid', value?: float}
     */
    public static function parse_price(mixed $val): array
    {
        if (is_int($val) || is_float($val)) {
            $f = (float) $val;
            if (!is_finite($f)) {
                return ['kind' => 'invalid'];
            }
            return ['kind' => 'valid', 'value' => $f];
        }

        if (!is_string($val)) {
            return ['kind' => 'invalid'];
        }

        $cleaned = str_replace([' ', "\xc2\xa0"], '', trim($val));
        if ($cleaned === '') {
            return ['kind' => 'invalid'];
        }

        $has_comma = str_contains($cleaned, ',');
        $has_dot = str_contains($cleaned, '.');

        if ($has_comma && $has_dot) {
            $last_comma = strrpos($cleaned, ',');
            $last_dot = strrpos($cleaned, '.');
            if ($last_dot > $last_comma) {
                if (substr_count($cleaned, '.') !== 1) {
                    return ['kind' => 'invalid'];
                }
                $normalized = str_replace(',', '', $cleaned);
            } else {
                if (substr_count($cleaned, ',') !== 1) {
                    return ['kind' => 'invalid'];
                }
                $normalized = str_replace(',', '.', str_replace('.', '', $cleaned));
            }
        } elseif ($has_comma) {
            $comma_count = substr_count($cleaned, ',');
            if ($comma_count === 1) {
                [, $after] = explode(',', $cleaned, 2);
                if ($after === '' || !ctype_digit($after)) {
                    return ['kind' => 'invalid'];
                }
                if (strlen($after) === 3) {
                    return ['kind' => 'ambiguous'];
                }
                if (strlen($after) === 1 || strlen($after) === 2) {
                    $normalized = str_replace(',', '.', $cleaned);
                } else {
                    return ['kind' => 'invalid'];
                }
            } else {
                $parts = explode(',', $cleaned);
                $first = array_shift($parts);
                if ($first === '' || !preg_match('/^-?[0-9]+$/', $first)) {
                    return ['kind' => 'invalid'];
                }
                foreach ($parts as $p) {
                    if (strlen($p) !== 3 || !ctype_digit($p)) {
                        return ['kind' => 'invalid'];
                    }
                }
                $normalized = str_replace(',', '', $cleaned);
            }
        } else {
            $normalized = $cleaned;
        }

        if (!preg_match('/^-?[0-9]+(\.[0-9]+)?$/', $normalized)) {
            return ['kind' => 'invalid'];
        }

        $f = (float) $normalized;
        if (!is_finite($f)) {
            return ['kind' => 'invalid'];
        }

        if (!$has_comma && $has_dot && substr_count($normalized, '.') === 1) {
            [$int_part, $frac_part] = explode('.', $normalized, 2);
            $clean_int = ltrim($int_part, '-');
            $int_nonzero = $clean_int !== ''
                && strlen($clean_int) <= 3
                && ctype_digit($clean_int)
                && trim($clean_int, '0') !== '';
            if ($int_nonzero && strlen($frac_part) === 3 && ctype_digit($frac_part)) {
                return ['kind' => 'ambiguous_dot', 'value' => $f];
            }
        }

        return ['kind' => 'valid', 'value' => $f];
    }

    public static function normalize_currency_iso4217(string $raw): ?string
    {
        $trimmed = strtoupper(trim($raw));
        if (strlen($trimmed) === 3 && ctype_alpha($trimmed)) {
            return $trimmed;
        }
        return null;
    }

    public static function is_valid_item_availability(string $raw): bool
    {
        $trimmed = trim($raw);
        if ($trimmed === '') {
            return false;
        }
        if (str_starts_with($trimmed, 'https://schema.org/')) {
            $candidate = substr($trimmed, strlen('https://schema.org/'));
        } elseif (str_starts_with($trimmed, 'http://schema.org/')) {
            $candidate = substr($trimmed, strlen('http://schema.org/'));
        } elseif (preg_match('/^https?:\/\/schema\.org\/(.+)$/i', $trimmed, $m)) {
            $candidate = $m[1];
        } else {
            $candidate = $trimmed;
        }
        return in_array($candidate, self::VALID_ITEM_AVAILABILITY, true);
    }

    public static function normalize_date_iso8601(string $raw): ?string
    {
        $s = trim($raw);
        if (strlen($s) < 10) {
            return null;
        }
        if (!preg_match('/^([0-9]{4})-([0-9]{2})-([0-9]{2})(?:([T ])(.*))?$/', $s, $m)) {
            return null;
        }
        $month = (int) $m[2];
        $day = (int) $m[3];
        if ($month < 1 || $month > 12 || $day < 1 || $day > 31) {
            return null;
        }
        if (isset($m[4]) && $m[4] === ' ') {
            return $m[1] . '-' . $m[2] . '-' . $m[3] . 'T' . ($m[5] ?? '');
        }
        return $s;
    }
}
