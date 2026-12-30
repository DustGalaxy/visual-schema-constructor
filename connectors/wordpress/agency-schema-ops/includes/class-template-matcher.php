<?php
/**
 * Deterministic template matcher implementing requirements Ф6 and Ф7.
 * Priority order: 1. Exact/wildcard URL, 2. Front page, 3. Taxonomy, 4. Post type.
 * Tie-break: first template in list order wins.
 *
 * @package AgencySchemaOps
 */

if (!defined('ABSPATH') && !defined('ASO_PHP_TESTS')) {
    exit;
}

final class ASO_Template_Matcher
{
    public const PRIORITY_URL = 4;
    public const PRIORITY_FRONT_PAGE = 3;
    public const PRIORITY_TAXONOMY = 2;
    public const PRIORITY_POST_TYPE = 1;

    /**
     * @param array<int, array<string, mixed>> $templates
     * @param array{url_path?: string, is_front_page?: bool, taxonomies?: array<int, string>, post_type?: string} $context
     * @return array<string, mixed>|null
     */
    public static function match(array $templates, array $context): ?array
    {
        $best = null;
        $best_priority = -1;

        foreach ($templates as $tpl) {
            if (!is_array($tpl)) {
                continue;
            }
            $rule = isset($tpl['matchRule']) && is_string($tpl['matchRule']) ? trim($tpl['matchRule']) : '';
            if ($rule === '') {
                continue;
            }
            $priority = self::evaluate_rule_priority($rule, $context);
            if ($priority > $best_priority) {
                $best_priority = $priority;
                $best = $tpl;
            }
        }

        return $best;
    }

    /**
     * @param array{url_path?: string, is_front_page?: bool, taxonomies?: array<int, string>, post_type?: string} $context
     */
    public static function evaluate_rule_priority(string $raw_rule, array $context): int
    {
        $rule = trim($raw_rule);
        $url_path = self::normalize_path((string) ($context['url_path'] ?? '/'));
        $is_front_page = !empty($context['is_front_page']);
        $post_type = strtolower(trim((string) ($context['post_type'] ?? '')));
        $taxonomies = array_map(
            static fn ($t): string => strtolower(trim((string) $t)),
            isset($context['taxonomies']) && is_array($context['taxonomies']) ? $context['taxonomies'] : []
        );

        // Front page explicit rule
        if ($rule === 'is_front_page' || $rule === 'front_page' || $rule === 'page = front') {
            return $is_front_page ? self::PRIORITY_FRONT_PAGE : -1;
        }

        // Exact root path "/" maps to front page priority (higher than post_type/taxonomy)
        if ($rule === '/') {
            return ($is_front_page || $url_path === '/') ? self::PRIORITY_FRONT_PAGE : -1;
        }

        // post_type = <slug>
        if (preg_match('/^post_type\s*=\s*([a-zA-Z0-9_-]+)$/i', $rule, $m)) {
            return ($post_type !== '' && strtolower($m[1]) === $post_type) ? self::PRIORITY_POST_TYPE : -1;
        }

        // taxonomy = <slug>
        if (preg_match('/^taxonomy\s*=\s*([a-zA-Z0-9_-]+)$/i', $rule, $m)) {
            return in_array(strtolower($m[1]), $taxonomies, true) ? self::PRIORITY_TAXONOMY : -1;
        }

        // URL path rule (exact or prefix wildcard "/services/*")
        if (str_starts_with($rule, '/')) {
            if (str_ends_with($rule, '*')) {
                $prefix = self::normalize_path(substr($rule, 0, -1));
                if ($prefix === '/' || str_starts_with($url_path, $prefix)) {
                    return self::PRIORITY_URL;
                }
                return -1;
            }
            $rule_path = self::normalize_path($rule);
            return $url_path === $rule_path ? self::PRIORITY_URL : -1;
        }

        // Full URL rule
        if (str_starts_with(strtolower($rule), 'http://') || str_starts_with(strtolower($rule), 'https://')) {
            $parsed_path = parse_url($rule, PHP_URL_PATH);
            $rule_path = self::normalize_path(is_string($parsed_path) ? $parsed_path : '/');
            return $url_path === $rule_path ? self::PRIORITY_URL : -1;
        }

        return -1;
    }

    public static function normalize_path(string $path): string
    {
        $clean = trim($path);
        $q_pos = strpos($clean, '?');
        if ($q_pos !== false) {
            $clean = substr($clean, 0, $q_pos);
        }
        if ($clean === '' || $clean === '/') {
            return '/';
        }
        if (!str_starts_with($clean, '/')) {
            $clean = '/' . $clean;
        }
        $clean = preg_replace('#/+#', '/', $clean) ?? $clean;
        return rtrim($clean, '/') . '/';
    }
}
