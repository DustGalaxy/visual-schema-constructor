<?php
/**
 * Pure PHP 8.1+ 3-layer Schema.org IR compiler matching crates/schema-core/src/merge/mod.rs.
 * Strictly treats templates as data: zero eval() or dynamic function calls (requirement H5).
 *
 * @package AgencySchemaOps
 */

if (!defined('ABSPATH') && !defined('ASO_PHP_TESTS')) {
    exit;
}

final class ASO_Schema_Compiler
{
    public const PAGINATION_ALLOWED_TYPES = [
        'Organization',
        'WebSite',
        'BreadcrumbList',
        'CollectionPage',
        'ItemList',
    ];

    /**
     * @param array<string, mixed> $input
     * @return array{compiled_jsonld: array<string, mixed>, diagnostics: array<int, array<string, mixed>>}
     */
    public static function compile(array $input): array
    {
        $global = isset($input['global']) && is_array($input['global']) ? $input['global'] : null;
        $template = isset($input['template']) && is_array($input['template']) ? $input['template'] : null;
        $override = isset($input['override_doc']) && is_array($input['override_doc']) ? $input['override_doc'] : null;
        $variables = isset($input['variables']) && is_array($input['variables']) ? $input['variables'] : [];
        $base_host = isset($input['base_host']) && is_string($input['base_host']) && trim($input['base_host']) !== ''
            ? strtolower(trim($input['base_host']))
            : null;
        $is_paginated = !empty($input['is_paginated']);

        $merged_nodes = self::merge_docs([$global, $template, $override]);
        $diagnostics = [];
        $graph_nodes = [];

        foreach ($merged_nodes as $node) {
            if (!empty($node['disabled'])) {
                continue;
            }

            if (isset($node['$if']) && is_string($node['$if'])) {
                $cond_val = self::lookup($variables, $node['$if']);
                if (!self::is_truthy($cond_val)) {
                    continue;
                }
            }

            if ($is_paginated && isset($node['@type'])) {
                $types = is_array($node['@type']) ? $node['@type'] : [$node['@type']];
                $allowed = false;
                foreach ($types as $t) {
                    if (is_string($t) && in_array($t, self::PAGINATION_ALLOWED_TYPES, true)) {
                        $allowed = true;
                        break;
                    }
                }
                if (!$allowed) {
                    continue;
                }
            }

            $compiled = [];
            if (isset($node['@type'])) {
                $compiled['@type'] = $node['@type'];
            }

            $node_id_str = isset($node['id']) && is_string($node['id']) ? $node['id'] : null;
            $fields = isset($node['fields']) && is_array($node['fields']) ? $node['fields'] : [];

            foreach ($fields as $key => $raw_val) {
                $evaluated = self::eval_value($raw_val, (string) $key, $variables, $base_host, $node_id_str, $diagnostics);
                if ($evaluated !== null && !self::is_empty_value($evaluated)) {
                    $compiled[(string) $key] = $evaluated;
                }
            }

            if (isset($node['@id']) && is_string($node['@id'])) {
                $resolved = self::resolve_string($node['@id'], $variables);
                $resolved_id = is_string($resolved)
                    ? $resolved
                    : self::fallback_at_id(
                        $node['@id'],
                        $base_host,
                        isset($compiled['url']) && is_string($compiled['url']) ? $compiled['url'] : null
                    );

                if (is_string($resolved_id) && $resolved_id !== '') {
                    $norm = ASO_Schema_Normalizer::normalize_url_with_base($resolved_id, $base_host);
                    $compiled['@id'] = $norm ?? $resolved_id;
                }
            }

            $has_payload = false;
            foreach (array_keys($compiled) as $k) {
                if (!str_starts_with((string) $k, '@')) {
                    $has_payload = true;
                    break;
                }
            }

            if (!$has_payload) {
                $dropped_id = isset($compiled['@id']) && is_string($compiled['@id'])
                    ? $compiled['@id']
                    : ($node_id_str ?? '');
                $dropped_type = isset($compiled['@type'])
                    ? json_encode($compiled['@type'], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)
                    : 'Unknown';
                $diagnostics[] = [
                    'layer' => 'schema_core',
                    'severity' => 'warning',
                    'code' => 'NODE_DROPPED_EMPTY',
                    'node_id' => $dropped_id,
                    'field' => null,
                    'message' => "Block ({$dropped_type}) has no populated fields and was omitted from the compiled output",
                ];
                continue;
            }

            // Reorder @id before @type for clean canonical output.
            $ordered = [];
            if (array_key_exists('@id', $compiled)) {
                $ordered['@id'] = $compiled['@id'];
                unset($compiled['@id']);
            }
            if (array_key_exists('@type', $compiled)) {
                $ordered['@type'] = $compiled['@type'];
                unset($compiled['@type']);
            }
            foreach ($compiled as $k => $v) {
                $ordered[$k] = $v;
            }

            if (isset($ordered['@id']) && is_string($ordered['@id'])) {
                $merged_existing = false;
                foreach ($graph_nodes as $idx => $existing) {
                    if (isset($existing['@id']) && $existing['@id'] === $ordered['@id']) {
                        foreach ($ordered as $k => $v) {
                            $graph_nodes[$idx][$k] = $v;
                        }
                        $merged_existing = true;
                        break;
                    }
                }
                if ($merged_existing) {
                    continue;
                }
            }

            $graph_nodes[] = $ordered;
        }

        return [
            'compiled_jsonld' => [
                '@context' => 'https://schema.org',
                '@graph' => $graph_nodes,
            ],
            'diagnostics' => $diagnostics,
        ];
    }

    /**
     * @param array<int, array<string, mixed>|null> $layers
     * @return array<int, array<string, mixed>>
     */
    private static function merge_docs(array $layers): array
    {
        $merged = [];

        foreach ($layers as $layer) {
            if (!is_array($layer) || empty($layer['nodes']) || !is_array($layer['nodes'])) {
                continue;
            }
            foreach ($layer['nodes'] as $node) {
                if (!is_array($node)) {
                    continue;
                }
                $id = isset($node['id']) ? (string) $node['id'] : '';
                $at_id = isset($node['@id']) && is_string($node['@id']) ? $node['@id'] : null;

                $existing_idx = null;
                foreach ($merged as $idx => $m) {
                    $m_id = isset($m['id']) ? (string) $m['id'] : '';
                    $m_at_id = isset($m['@id']) && is_string($m['@id']) ? $m['@id'] : null;
                    if (($id !== '' && $m_id === $id) || ($at_id !== null && $m_at_id !== null && $m_at_id === $at_id)) {
                        $existing_idx = $idx;
                        break;
                    }
                }

                if ($existing_idx !== null) {
                    if ($at_id !== null) {
                        $merged[$existing_idx]['@id'] = $at_id;
                    }
                    if (array_key_exists('@type', $node) && $node['@type'] !== null) {
                        $merged[$existing_idx]['@type'] = $node['@type'];
                    }
                    if (array_key_exists('disabled', $node) && $node['disabled'] !== null) {
                        $merged[$existing_idx]['disabled'] = (bool) $node['disabled'];
                    }
                    if (array_key_exists('$if', $node) && $node['$if'] !== null) {
                        $merged[$existing_idx]['$if'] = $node['$if'];
                    }
                    $target_fields = isset($merged[$existing_idx]['fields']) && is_array($merged[$existing_idx]['fields'])
                        ? $merged[$existing_idx]['fields']
                        : [];
                    $incoming_fields = isset($node['fields']) && is_array($node['fields'])
                        ? $node['fields']
                        : [];
                    $merged[$existing_idx]['fields'] = self::merge_objects($target_fields, $incoming_fields);
                } else {
                    $cloned = $node;
                    if (isset($cloned['fields']) && is_array($cloned['fields'])) {
                        $clean = [];
                        foreach ($cloned['fields'] as $k => $v) {
                            if (!self::is_unset($v)) {
                                $clean[$k] = $v;
                            }
                        }
                        $cloned['fields'] = $clean;
                    } else {
                        $cloned['fields'] = [];
                    }
                    $merged[] = $cloned;
                }
            }
        }

        return $merged;
    }

    /**
     * @param array<string, mixed> $target
     * @param array<string, mixed> $incoming
     * @return array<string, mixed>
     */
    private static function merge_objects(array $target, array $incoming): array
    {
        foreach ($incoming as $key => $val) {
            if (self::is_unset($val)) {
                unset($target[$key]);
                continue;
            }
            $merged_dir = self::try_merge_directive($target[$key] ?? null, $val);
            if ($merged_dir !== null) {
                $target[$key] = $merged_dir;
                continue;
            }
            if (
                isset($target[$key])
                && self::is_assoc_array($target[$key])
                && self::is_assoc_array($val)
            ) {
                $target[$key] = self::merge_objects($target[$key], $val);
            } else {
                $target[$key] = $val;
            }
        }
        return $target;
    }

    private static function is_unset(mixed $val): bool
    {
        return self::is_assoc_array($val) && isset($val['$unset']) && $val['$unset'] === true;
    }

    /**
     * @return array<int, mixed>|null
     */
    private static function try_merge_directive(mixed $existing, mixed $incoming): ?array
    {
        if (!self::is_assoc_array($incoming)) {
            return null;
        }
        if (!isset($incoming['$merge'], $incoming['items']) || !is_string($incoming['$merge']) || !is_array($incoming['items'])) {
            return null;
        }

        $mode = $incoming['$merge'];
        $items = array_values($incoming['items']);
        $base = is_array($existing) && !self::is_assoc_array($existing) ? array_values($existing) : [];

        if ($mode === 'replace') {
            return $items;
        }

        if ($mode === 'append') {
            foreach ($items as $item) {
                if (!in_array($item, $base, true)) {
                    $base[] = $item;
                }
            }
            return $base;
        }

        if ($mode === 'remove') {
            $out = [];
            foreach ($base as $existing_item) {
                $should_remove = false;
                foreach ($items as $rem) {
                    if ($rem === $existing_item) {
                        $should_remove = true;
                        break;
                    }
                    if (
                        is_array($existing_item)
                        && is_array($rem)
                        && isset($existing_item['@id'], $rem['@id'])
                        && is_string($existing_item['@id'])
                        && $existing_item['@id'] === $rem['@id']
                    ) {
                        $should_remove = true;
                        break;
                    }
                }
                if (!$should_remove) {
                    $out[] = $existing_item;
                }
            }
            return $out;
        }

        return null;
    }

    /**
     * @param array<string, mixed> $vars
     * @param array<int, array<string, mixed>> $diagnostics
     */
    private static function eval_value(
        mixed $val,
        ?string $field_name,
        array $vars,
        ?string $base_host,
        ?string $node_id,
        array &$diagnostics
    ): mixed {
        if ($val === null) {
            return null;
        }
        if (is_bool($val) || is_int($val) || is_float($val)) {
            return $val;
        }
        if (is_string($val)) {
            $resolved = self::resolve_string($val, $vars);
            if ($resolved === null) {
                return null;
            }
            return self::normalize_field_value($field_name, $resolved, $base_host, $node_id, $diagnostics);
        }
        if (is_array($val) && !self::is_assoc_array($val)) {
            $out = [];
            foreach ($val as $item) {
                $evaluated = self::eval_value($item, $field_name, $vars, $base_host, $node_id, $diagnostics);
                if ($evaluated !== null && !self::is_empty_value($evaluated)) {
                    $out[] = $evaluated;
                }
            }
            return empty($out) ? null : $out;
        }
        if (self::is_assoc_array($val)) {
            if (isset($val['$if']) && is_string($val['$if'])) {
                if (!self::is_truthy(self::lookup($vars, $val['$if']))) {
                    return null;
                }
            }
            if (isset($val['$repeat']) && self::is_assoc_array($val['$repeat'])) {
                return self::eval_repeat($val['$repeat'], $field_name, $vars, $base_host, $node_id, $diagnostics);
            }
            $out = [];
            foreach ($val as $k => $v) {
                if (str_starts_with((string) $k, '$')) {
                    continue;
                }
                $evaluated = self::eval_value($v, (string) $k, $vars, $base_host, $node_id, $diagnostics);
                if ($evaluated !== null && !self::is_empty_value($evaluated)) {
                    $out[(string) $k] = $evaluated;
                }
            }
            $has_non_type = false;
            foreach (array_keys($out) as $k) {
                if ($k !== '@type') {
                    $has_non_type = true;
                    break;
                }
            }
            return (empty($out) || !$has_non_type) ? null : $out;
        }

        return null;
    }

    /**
     * @param array<string, mixed> $spec
     * @param array<string, mixed> $vars
     * @param array<int, array<string, mixed>> $diagnostics
     * @return array<int, mixed>|null
     */
    private static function eval_repeat(
        array $spec,
        ?string $field_name,
        array $vars,
        ?string $base_host,
        ?string $node_id,
        array &$diagnostics
    ): ?array {
        if (!isset($spec['source'], $spec['template']) || !is_string($spec['source'])) {
            return null;
        }
        $source = $spec['source'];
        $template = $spec['template'];
        $on_invalid = isset($spec['on_invalid']) && is_string($spec['on_invalid']) ? $spec['on_invalid'] : 'skip_warn';

        $items = self::lookup($vars, $source);
        if (!is_array($items) || empty($items)) {
            return null;
        }

        $result = [];
        $idx = 0;
        foreach ($items as $item) {
            $scoped = $vars;
            $item_obj = self::is_assoc_array($item) ? $item : [];
            $item_obj['index'] = $idx;
            $item_obj['position'] = $idx + 1;
            foreach ($item_obj as $k => $v) {
                $scoped['item.' . $k] = $v;
            }
            $scoped['item'] = $item_obj;

            $evaluated = self::eval_value($template, null, $scoped, $base_host, $node_id, $diagnostics);
            if ($evaluated !== null && !self::is_empty_value($evaluated)) {
                $result[] = $evaluated;
            } else {
                $diagnostics[] = [
                    'layer' => 'schema_core',
                    'severity' => $on_invalid === 'fail' ? 'error' : 'warning',
                    'code' => 'REPEAT_INVALID_ITEM',
                    'node_id' => $node_id,
                    'field' => $field_name,
                    'message' => "Item at index {$idx} in '{$source}' produced an empty/invalid element",
                ];
            }
            $idx++;
        }

        return empty($result) ? null : $result;
    }

    /**
     * @param array<int, array<string, mixed>> $diagnostics
     */
    private static function normalize_field_value(
        ?string $field_name,
        mixed $val,
        ?string $base_host,
        ?string $node_id,
        array &$diagnostics
    ): mixed {
        if ($field_name === null) {
            return $val;
        }

        if ($field_name === 'telephone' && is_string($val)) {
            $trimmed = trim($val);
            if ($trimmed !== '') {
                if (str_starts_with($trimmed, '+')) {
                    $e164 = ASO_Schema_Normalizer::normalize_phone_e164($trimmed);
                    if ($e164 !== null) {
                        return $e164;
                    }
                } else {
                    $diagnostics[] = [
                        'layer' => 'security_sanity',
                        'severity' => 'warning',
                        'code' => 'PHONE_NO_COUNTRY_CODE',
                        'node_id' => $node_id,
                        'field' => 'telephone',
                        'message' => "Telephone '{$trimmed}' has no country code ('+'); kept original value",
                    ];
                }
            }
            return $val;
        }

        if ($field_name === 'price') {
            $parsed = ASO_Schema_Normalizer::parse_price($val);
            if ($parsed['kind'] === 'valid' && isset($parsed['value'])) {
                $v = $parsed['value'];
                return (floor($v) === $v && abs($v) < 1e15) ? (int) $v : $v;
            }
            return $val;
        }

        if ($field_name === 'priceCurrency' && is_string($val)) {
            $iso = ASO_Schema_Normalizer::normalize_currency_iso4217($val);
            return $iso ?? $val;
        }

        if (($field_name === 'datePublished' || $field_name === 'dateModified') && is_string($val)) {
            if (trim($val) !== '') {
                $iso = ASO_Schema_Normalizer::normalize_date_iso8601($val);
                if ($iso !== null) {
                    return $iso;
                }
                $diagnostics[] = [
                    'layer' => 'schema_core',
                    'severity' => 'error',
                    'code' => 'INVALID_DATE_FORMAT',
                    'node_id' => $node_id,
                    'field' => $field_name,
                    'message' => "Invalid ISO 8601 date '{$val}' for '{$field_name}'; expected YYYY-MM-DD",
                ];
            }
            return $val;
        }

        if (in_array($field_name, ['url', 'embedUrl', 'contentUrl', 'thumbnailUrl', 'sameAs', 'item', '@id', 'logo', 'image'], true) && is_string($val)) {
            $norm = ASO_Schema_Normalizer::normalize_url_with_base($val, $base_host);
            return $norm ?? $val;
        }

        return $val;
    }

    /**
     * @param array<string, mixed> $vars
     */
    private static function lookup(array $vars, string $path): mixed
    {
        $trimmed = trim($path);
        if ($trimmed === '') {
            return null;
        }
        if (array_key_exists($trimmed, $vars)) {
            return $vars[$trimmed];
        }

        $parts = explode('.', $trimmed);
        $curr = $vars;
        foreach ($parts as $part) {
            if (!is_array($curr) || !array_key_exists($part, $curr)) {
                return null;
            }
            $curr = $curr[$part];
        }
        return $curr;
    }

    private static function is_truthy(mixed $val): bool
    {
        if ($val === null) {
            return false;
        }
        if (is_bool($val)) {
            return $val;
        }
        if (is_int($val) || is_float($val)) {
            return true;
        }
        if (is_string($val)) {
            return trim($val) !== '';
        }
        if (is_array($val)) {
            return !empty($val);
        }
        return false;
    }

    /**
     * @param array<string, mixed> $vars
     */
    private static function eval_expression(string $expr, array $vars): mixed
    {
        foreach (self::split_fallbacks($expr) as $part) {
            $token = trim($part);
            if ($token === '') {
                continue;
            }
            $lit = self::parse_quoted_literal($token);
            if ($lit !== null) {
                if (trim($lit) !== '') {
                    return $lit;
                }
                continue;
            }
            $val = self::lookup($vars, $token);
            if (self::is_truthy($val)) {
                return $val;
            }
        }
        return null;
    }

    /**
     * @param array<string, mixed> $vars
     */
    private static function resolve_string(string $input, array $vars): mixed
    {
        $trimmed = trim($input);
        if (str_starts_with($trimmed, '{{') && str_ends_with($trimmed, '}}')) {
            $inner = substr($trimmed, 2, -2);
            if (!str_contains($inner, '{{') && !str_contains($inner, '}}')) {
                return self::eval_expression($inner, $vars);
            }
        }

        if (!str_contains($input, '{{')) {
            return $input;
        }

        $out = '';
        $rest = $input;
        while (($start = strpos($rest, '{{')) !== false) {
            $out .= substr($rest, 0, $start);
            $after_open = substr($rest, $start + 2);
            $end = strpos($after_open, '}}');
            if ($end === false) {
                $out .= substr($rest, $start);
                $rest = '';
                break;
            }
            $expr = substr($after_open, 0, $end);
            $resolved = self::eval_expression($expr, $vars);
            if ($resolved === null) {
                return null;
            }
            if (is_string($resolved)) {
                $out .= $resolved;
            } elseif (is_int($resolved) || is_float($resolved)) {
                $out .= (string) $resolved;
            } elseif (is_bool($resolved)) {
                $out .= $resolved ? 'true' : 'false';
            } else {
                return null;
            }
            $rest = substr($after_open, $end + 2);
        }
        $out .= $rest;

        return trim($out) === '' ? null : $out;
    }

    private static function parse_quoted_literal(string $token): ?string
    {
        $len = strlen($token);
        if ($len >= 2 && (
            ($token[0] === '"' && $token[$len - 1] === '"')
            || ($token[0] === "'" && $token[$len - 1] === "'")
        )) {
            return substr($token, 1, -1);
        }
        return null;
    }

    /**
     * @return array<int, string>
     */
    private static function split_fallbacks(string $expr): array
    {
        $parts = [];
        $in_single = false;
        $in_double = false;
        $last = 0;
        $len = strlen($expr);

        for ($i = 0; $i < $len; $i++) {
            $ch = $expr[$i];
            if ($ch === "'" && !$in_double) {
                $in_single = !$in_single;
            } elseif ($ch === '"' && !$in_single) {
                $in_double = !$in_double;
            } elseif ($ch === '|' && !$in_single && !$in_double) {
                $parts[] = substr($expr, $last, $i - $last);
                $last = $i + 1;
            }
        }
        $parts[] = substr($expr, $last);
        return $parts;
    }

    private static function fallback_at_id(string $raw_at_id, ?string $base_host, ?string $node_url): ?string
    {
        $hash_pos = strpos($raw_at_id, '#');
        if ($hash_pos === false) {
            return null;
        }
        $fragment = substr($raw_at_id, $hash_pos);
        if (strlen($fragment) <= 1) {
            return null;
        }
        if ($base_host !== null && $base_host !== '') {
            return 'https://' . $base_host . '/' . $fragment;
        }
        if ($node_url !== null) {
            $trimmed = trim($node_url);
            $lower = strtolower($trimmed);
            if (str_starts_with($lower, 'http://') || str_starts_with($lower, 'https://')) {
                $base = explode('#', $trimmed, 2)[0];
                return $base . $fragment;
            }
        }
        return null;
    }

    private static function is_empty_value(mixed $val): bool
    {
        if ($val === null) {
            return true;
        }
        if (is_string($val)) {
            return trim($val) === '';
        }
        if (is_array($val)) {
            return empty($val);
        }
        return false;
    }

    public static function is_assoc_array(mixed $val): bool
    {
        if (!is_array($val)) {
            return false;
        }
        if (empty($val)) {
            return true;
        }
        return !array_is_list($val);
    }
}
