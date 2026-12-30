<?php
/**
 * Pure PHP 8.1+ validator & XSS-safe emitter matching crates/schema-core/src/validate/mod.rs.
 * Also provides compile_for_page() implementing requirement Ф10 (drop only invalid nodes).
 *
 * @package AgencySchemaOps
 */

if (!defined('ABSPATH') && !defined('ASO_PHP_TESTS')) {
    exit;
}

final class ASO_Schema_Validator
{
    public const URL_FIELD_KEYS = [
        'url',
        'embedUrl',
        'contentUrl',
        'thumbnailUrl',
        'sameAs',
        'logo',
        'image',
        'item',
        'mainEntityOfPage',
        'target',
    ];

    /** @var array<string, mixed>|null */
    private static ?array $cached_rules = null;

    /**
     * @return array<string, mixed>
     */
    public static function load_rules(?string $custom_path = null): array
    {
        if ($custom_path === null && self::$cached_rules !== null) {
            return self::$cached_rules;
        }

        $path = $custom_path ?? (dirname(__DIR__) . '/assets/google-rich-results.v1.json');
        if (!is_readable($path)) {
            return ['version' => '0', 'types' => []];
        }
        $raw = file_get_contents($path);
        $decoded = is_string($raw) ? json_decode($raw, true) : null;
        $rules = is_array($decoded) ? $decoded : ['version' => '0', 'types' => []];

        if ($custom_path === null) {
            self::$cached_rules = $rules;
        }
        return $rules;
    }

    /**
     * Full compile + validate matching Rust schema-core `compile_and_validate`.
     *
     * @param array<string, mixed> $input
     * @param array<string, mixed>|null $rules
     * @return array{status: 'emitted'|'blocked', compiled_jsonld: array<string, mixed>, diagnostics: array<int, array<string, mixed>>, rendered_script: string|null}
     */
    public static function compile_and_validate(array $input, ?array $rules = null): array
    {
        $rules = $rules ?? self::load_rules();
        $compiled = ASO_Schema_Compiler::compile($input);
        $doc = $compiled['compiled_jsonld'];
        $diagnostics = self::validate_graph($doc, $rules, $compiled['diagnostics']);

        $has_error = false;
        foreach ($diagnostics as $d) {
            if (($d['severity'] ?? '') === 'error') {
                $has_error = true;
                break;
            }
        }

        $script = $has_error ? null : self::render_safe_script($doc);
        return [
            'status' => $has_error ? 'blocked' : 'emitted',
            'compiled_jsonld' => $doc,
            'diagnostics' => $diagnostics,
            'rendered_script' => $script,
        ];
    }

    /**
     * Requirement Ф10: compiles a page graph and drops ONLY nodes that have blocking errors,
     * keeping all valid sibling nodes in the output and returning errors for logging.
     *
     * @param array<string, mixed> $input
     * @param array<string, mixed>|null $rules
     * @return array{compiled_jsonld: array<string, mixed>|null, rendered_script: string|null, emitted_types: array<int, string>, emitted_ids: array<int, string>, errors: array<int, array<string, mixed>>, warnings: array<int, array<string, mixed>>}
     */
    public static function compile_for_page(array $input, ?array $rules = null): array
    {
        $rules = $rules ?? self::load_rules();
        $compiled = ASO_Schema_Compiler::compile($input);
        $doc = $compiled['compiled_jsonld'];
        $graph = isset($doc['@graph']) && is_array($doc['@graph']) ? $doc['@graph'] : [];

        $valid_nodes = [];
        $errors = [];
        $warnings = [];
        $emitted_types = [];
        $emitted_ids = [];

        foreach ($compiled['diagnostics'] as $d) {
            if (($d['severity'] ?? '') === 'error') {
                $errors[] = $d;
            } else {
                $warnings[] = $d;
            }
        }

        $defined_ids = [];
        foreach ($graph as $node) {
            if (is_array($node)) {
                self::collect_defined_ids($node, $defined_ids);
            }
        }

        foreach ($graph as $node) {
            if (!is_array($node)) {
                continue;
            }
            $node_diags = self::validate_single_node($node, $rules, $defined_ids);
            $node_has_error = false;
            foreach ($node_diags as $d) {
                if (($d['severity'] ?? '') === 'error') {
                    $node_has_error = true;
                    $errors[] = $d;
                } else {
                    $warnings[] = $d;
                }
            }
            if (!$node_has_error) {
                $valid_nodes[] = $node;
                if (isset($node['@id']) && is_string($node['@id']) && $node['@id'] !== '') {
                    $emitted_ids[] = $node['@id'];
                }
                foreach (self::extract_types($node['@type'] ?? null) as $ty) {
                    if (!in_array($ty, $emitted_types, true)) {
                        $emitted_types[] = $ty;
                    }
                }
            }
        }

        if (empty($valid_nodes)) {
            return [
                'compiled_jsonld' => null,
                'rendered_script' => null,
                'emitted_types' => [],
                'emitted_ids' => [],
                'errors' => $errors,
                'warnings' => $warnings,
            ];
        }

        $final_doc = [
            '@context' => 'https://schema.org',
            '@graph' => $valid_nodes,
        ];

        return [
            'compiled_jsonld' => $final_doc,
            'rendered_script' => self::render_safe_script($final_doc),
            'emitted_types' => $emitted_types,
            'emitted_ids' => $emitted_ids,
            'errors' => $errors,
            'warnings' => $warnings,
        ];
    }

    /**
     * @param array<string, mixed> $doc
     */
    public static function render_safe_script(array $doc): string
    {
        $flags = JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP;
        $json = json_encode($doc, $flags);
        if (!is_string($json) || $json === '') {
            throw new RuntimeException('Failed to encode JSON-LD document.');
        }
        // Escape JS line separators and CDATA/HTML break sequences defensively.
        $json = str_replace(
            ["\u{2028}", "\u{2029}", '<!--', ']]>'],
            ['\u2028', '\u2029', '\u003C!--', ']]\u003E'],
            $json
        );
        return "<script type=\"application/ld+json\">\n" . $json . "\n</script>";
    }

    /**
     * @param array<string, mixed> $doc
     * @param array<string, mixed> $rules
     * @param array<int, array<string, mixed>> $extra_diagnostics
     * @return array<int, array<string, mixed>>
     */
    private static function validate_graph(array $doc, array $rules, array $extra_diagnostics = []): array
    {
        $diagnostics = $extra_diagnostics;
        $nodes = isset($doc['@graph']) && is_array($doc['@graph']) ? $doc['@graph'] : [];

        $defined_ids = [];
        foreach ($nodes as $node) {
            if (is_array($node)) {
                self::collect_defined_ids($node, $defined_ids);
            }
        }

        foreach ($nodes as $node) {
            if (!is_array($node)) {
                $diagnostics[] = [
                    'layer' => 'schema_core',
                    'severity' => 'error',
                    'code' => 'INVALID_NODE',
                    'node_id' => null,
                    'field' => null,
                    'message' => 'Each @graph entry must be a JSON object',
                ];
                continue;
            }
            foreach (self::validate_single_node($node, $rules, $defined_ids) as $d) {
                $diagnostics[] = $d;
            }
        }

        return $diagnostics;
    }

    /**
     * @param array<string, mixed> $node
     * @param array<string, mixed> $rules
     * @param array<string, bool> $defined_ids
     * @return array<int, array<string, mixed>>
     */
    private static function validate_single_node(array $node, array $rules, array $defined_ids): array
    {
        $diagnostics = [];
        $node_id = isset($node['@id']) && is_string($node['@id']) ? $node['@id'] : null;
        $types = self::extract_types($node['@type'] ?? null);

        if ($node_id === null && !empty($types)) {
            $diagnostics[] = [
                'layer' => 'schema_core',
                'severity' => 'warning',
                'code' => 'MISSING_NODE_ID',
                'node_id' => null,
                'field' => '@id',
                'message' => 'Block (' . implode(', ', $types) . ') has no @id and cannot be referenced by other nodes',
            ];
        }

        if (empty($types)) {
            $diagnostics[] = [
                'layer' => 'schema_core',
                'severity' => 'error',
                'code' => 'MISSING_TYPE',
                'node_id' => $node_id,
                'field' => '@type',
                'message' => 'Node is missing @type',
            ];
        } else {
            foreach ($node as $key => $val) {
                if (str_starts_with((string) $key, '@')) {
                    continue;
                }
                self::validate_nested($val, $rules, $node_id, $types, (string) $key, $defined_ids, $diagnostics);
            }
        }

        self::check_type_rules($node, $types, $rules, $node_id, false, [], null, $diagnostics);
        self::check_price_sanity($node, $node_id, $diagnostics);
        self::check_rating_sanity($node, $node_id, $diagnostics);
        self::check_value_formats($node, $node_id, $diagnostics);

        return $diagnostics;
    }

    /**
     * @param array<string, bool> $out
     */
    private static function collect_defined_ids(mixed $val, array &$out): void
    {
        if (!is_array($val)) {
            return;
        }
        if (isset($val['@id']) && is_string($val['@id']) && isset($val['@type'])) {
            $out[$val['@id']] = true;
        }
        foreach ($val as $child) {
            self::collect_defined_ids($child, $out);
        }
    }

    /**
     * @param array<string, mixed> $obj
     * @param array<int, string> $types
     * @param array<string, mixed> $rules
     * @param array<int, string> $parent_types
     * @param array<int, array<string, mixed>> $diagnostics
     */
    private static function check_type_rules(
        array $obj,
        array $types,
        array $rules,
        ?string $node_id,
        bool $is_nested,
        array $parent_types,
        ?string $parent_field,
        array &$diagnostics
    ): void {
        $rule_map = isset($rules['types']) && is_array($rules['types']) ? $rules['types'] : [];
        $matched = [];

        foreach ($types as $ty) {
            if (!isset($rule_map[$ty]) || !is_array($rule_map[$ty])) {
                continue;
            }
            if (isset($matched[$ty])) {
                continue;
            }
            $matched[$ty] = true;
            $rule = $rule_map[$ty];

            $is_strict_nested = $ty === 'AggregateRating'
                || $ty === 'Rating'
                || (($ty === 'Offer' || $ty === 'AggregateOffer') && $parent_field === 'offers' && in_array('Product', $parent_types, true));

            if ($is_nested && $ty === 'Offer' && isset($obj['itemOffered']) && !$is_strict_nested) {
                continue;
            }

            $is_structure = ($rule['kind'] ?? 'rich_results') === 'schema_structure';
            $layer = $is_structure ? 'schema_core' : 'rich_results';
            $label = $is_structure ? 'Schema.org' : 'Google Rich Results';
            $severity = ($is_nested && !$is_strict_nested) ? 'warning' : 'error';
            $verb = $severity === 'error' ? 'requires' : 'recommends';
            $type_desc = $is_nested ? "nested type '{$ty}'" : "type '{$ty}'";

            foreach (($rule['required'] ?? []) as $req) {
                if (!array_key_exists($req, $obj)) {
                    $diagnostics[] = [
                        'layer' => $layer,
                        'severity' => $severity,
                        'code' => 'RR_MISSING_REQUIRED',
                        'node_id' => $node_id,
                        'field' => $req,
                        'message' => "{$label} {$verb} '{$req}' for {$type_desc}",
                    ];
                }
            }

            foreach (($rule['required_any_of'] ?? []) as $group) {
                if (!is_array($group) || empty($group)) {
                    continue;
                }
                $ok = false;
                foreach ($group as $field) {
                    if (array_key_exists($field, $obj)) {
                        $ok = true;
                        break;
                    }
                }
                if (!$ok) {
                    $diagnostics[] = [
                        'layer' => $layer,
                        'severity' => $severity,
                        'code' => 'RR_MISSING_REQUIRED',
                        'node_id' => $node_id,
                        'field' => $group[0],
                        'message' => "{$label} {$verb} at least one of [" . implode(', ', $group) . "] for {$type_desc}",
                    ];
                }
            }

            foreach (($rule['recommended'] ?? []) as $rec) {
                if (!array_key_exists($rec, $obj)) {
                    $diagnostics[] = [
                        'layer' => $layer,
                        'severity' => 'warning',
                        'code' => 'RR_MISSING_RECOMMENDED',
                        'node_id' => $node_id,
                        'field' => $rec,
                        'message' => "{$label} recommends '{$rec}' for type '{$ty}'",
                    ];
                }
            }
        }
    }

    /**
     * @param array<string, mixed> $rules
     * @param array<int, string> $parent_types
     * @param array<string, bool> $defined_ids
     * @param array<int, array<string, mixed>> $diagnostics
     */
    private static function validate_nested(
        mixed $val,
        array $rules,
        ?string $parent_node_id,
        array $parent_types,
        ?string $parent_field,
        array $defined_ids,
        array &$diagnostics
    ): void {
        if (!is_array($val)) {
            return;
        }
        if (array_is_list($val)) {
            foreach ($val as $item) {
                self::validate_nested($item, $rules, $parent_node_id, $parent_types, $parent_field, $defined_ids, $diagnostics);
            }
            return;
        }

        $types = self::extract_types($val['@type'] ?? null);
        if (empty($types)) {
            if (isset($val['@id']) && is_string($val['@id']) && !isset($defined_ids[$val['@id']])) {
                $diagnostics[] = [
                    'layer' => 'schema_core',
                    'severity' => 'warning',
                    'code' => 'DANGLING_ID_REF',
                    'node_id' => $parent_node_id,
                    'field' => $parent_field,
                    'message' => "Reference to @id '{$val['@id']}' has no matching node in @graph",
                ];
            }
            return;
        }

        foreach ($val as $k => $child) {
            if (str_starts_with((string) $k, '@')) {
                continue;
            }
            self::validate_nested($child, $rules, $parent_node_id, $types, (string) $k, $defined_ids, $diagnostics);
        }

        self::check_type_rules($val, $types, $rules, $parent_node_id, true, $parent_types, $parent_field, $diagnostics);
    }

    /**
     * @param array<int, array<string, mixed>> $diagnostics
     */
    private static function check_price_sanity(mixed $val, ?string $node_id, array &$diagnostics): void
    {
        if (!is_array($val)) {
            return;
        }
        if (!array_is_list($val) && array_key_exists('price', $val)) {
            $parsed = ASO_Schema_Normalizer::parse_price($val['price']);
            if ($parsed['kind'] === 'ambiguous') {
                $diagnostics[] = [
                    'layer' => 'security_sanity',
                    'severity' => 'error',
                    'code' => 'SANITY_AMBIGUOUS_PRICE',
                    'node_id' => $node_id,
                    'field' => 'price',
                    'message' => 'Ambiguous price format (single comma with 3 digits); use dot decimal format like 1299.00',
                ];
            } elseif ($parsed['kind'] === 'ambiguous_dot') {
                $diagnostics[] = [
                    'layer' => 'security_sanity',
                    'severity' => 'warning',
                    'code' => 'SANITY_AMBIGUOUS_PRICE',
                    'node_id' => $node_id,
                    'field' => 'price',
                    'message' => "Ambiguous price format ({$parsed['value']} has 3 digits after dot)",
                ];
                if ($parsed['value'] < 0) {
                    $diagnostics[] = [
                        'layer' => 'security_sanity',
                        'severity' => 'error',
                        'code' => 'SANITY_INVALID_PRICE',
                        'node_id' => $node_id,
                        'field' => 'price',
                        'message' => "Price must be >= 0, got {$parsed['value']}",
                    ];
                }
            } elseif ($parsed['kind'] === 'valid' && $parsed['value'] < 0) {
                $diagnostics[] = [
                    'layer' => 'security_sanity',
                    'severity' => 'error',
                    'code' => 'SANITY_INVALID_PRICE',
                    'node_id' => $node_id,
                    'field' => 'price',
                    'message' => "Price must be >= 0, got {$parsed['value']}",
                ];
            } elseif ($parsed['kind'] === 'invalid') {
                $diagnostics[] = [
                    'layer' => 'security_sanity',
                    'severity' => 'error',
                    'code' => 'SANITY_INVALID_PRICE',
                    'node_id' => $node_id,
                    'field' => 'price',
                    'message' => 'Price is not a valid number',
                ];
            }
        }
        foreach ($val as $child) {
            self::check_price_sanity($child, $node_id, $diagnostics);
        }
    }

    /**
     * @param array<int, array<string, mixed>> $diagnostics
     */
    private static function check_rating_sanity(mixed $val, ?string $node_id, array &$diagnostics): void
    {
        if (!is_array($val)) {
            return;
        }
        if (!array_is_list($val)) {
            $types = self::extract_types($val['@type'] ?? null);
            $is_rating = in_array('AggregateRating', $types, true) || in_array('Rating', $types, true);
            if ($is_rating && array_key_exists('ratingValue', $val)) {
                $rv = self::parse_finite_float($val['ratingValue']);
                if ($rv === null) {
                    $diagnostics[] = [
                        'layer' => 'security_sanity',
                        'severity' => 'error',
                        'code' => 'SANITY_INVALID_RATING',
                        'node_id' => $node_id,
                        'field' => 'ratingValue',
                        'message' => 'ratingValue must be a valid finite number',
                    ];
                } else {
                    $worst = isset($val['worstRating']) ? (self::parse_finite_float($val['worstRating']) ?? 1.0) : 1.0;
                    $best = isset($val['bestRating']) ? (self::parse_finite_float($val['bestRating']) ?? 5.0) : 5.0;
                    if ($rv < $worst || $rv > $best) {
                        $diagnostics[] = [
                            'layer' => 'security_sanity',
                            'severity' => 'error',
                            'code' => 'SANITY_RATING_OUT_OF_RANGE',
                            'node_id' => $node_id,
                            'field' => 'ratingValue',
                            'message' => "ratingValue {$rv} is outside scale [{$worst}, {$best}]",
                        ];
                    }
                }
            }
        }
        foreach ($val as $child) {
            self::check_rating_sanity($child, $node_id, $diagnostics);
        }
    }

    /**
     * @param array<int, array<string, mixed>> $diagnostics
     */
    private static function check_value_formats(mixed $val, ?string $node_id, array &$diagnostics): void
    {
        if (!is_array($val)) {
            return;
        }
        if (!array_is_list($val)) {
            if (array_key_exists('priceCurrency', $val)) {
                $ok = is_string($val['priceCurrency'])
                    && ASO_Schema_Normalizer::normalize_currency_iso4217($val['priceCurrency']) !== null;
                if (!$ok) {
                    $raw = is_string($val['priceCurrency']) ? $val['priceCurrency'] : (string) json_encode($val['priceCurrency']);
                    $diagnostics[] = [
                        'layer' => 'schema_core',
                        'severity' => 'error',
                        'code' => 'INVALID_CURRENCY',
                        'node_id' => $node_id,
                        'field' => 'priceCurrency',
                        'message' => "Invalid ISO 4217 currency code '{$raw}'; expected 3 uppercase Latin letters (e.g. UAH, USD, EUR)",
                    ];
                }
            }

            if (array_key_exists('availability', $val)) {
                $ok = is_string($val['availability'])
                    && ASO_Schema_Normalizer::is_valid_item_availability($val['availability']);
                if (!$ok) {
                    $raw = is_string($val['availability']) ? $val['availability'] : (string) json_encode($val['availability']);
                    $diagnostics[] = [
                        'layer' => 'schema_core',
                        'severity' => 'error',
                        'code' => 'INVALID_AVAILABILITY',
                        'node_id' => $node_id,
                        'field' => 'availability',
                        'message' => "Invalid availability '{$raw}'; expected Schema.org ItemAvailability",
                    ];
                }
            }

            if (isset($val['@id']) && is_string($val['@id']) && str_contains($val['@id'], ':')) {
                if (!ASO_Schema_Normalizer::is_valid_http_url($val['@id'])) {
                    $diagnostics[] = [
                        'layer' => 'security_sanity',
                        'severity' => 'error',
                        'code' => 'INVALID_URL',
                        'node_id' => $node_id,
                        'field' => '@id',
                        'message' => "Invalid URL '{$val['@id']}' for '@id'; only http:// and https:// URLs are allowed",
                    ];
                }
            }

            foreach ($val as $key => $child) {
                $k = (string) $key;
                if (!str_starts_with($k, '@') && in_array($k, self::URL_FIELD_KEYS, true)) {
                    self::validate_url_value($child, $k, $node_id, $diagnostics);
                }
                self::check_value_formats($child, $node_id, $diagnostics);
            }
            return;
        }

        foreach ($val as $item) {
            self::check_value_formats($item, $node_id, $diagnostics);
        }
    }

    /**
     * @param array<int, array<string, mixed>> $diagnostics
     */
    private static function validate_url_value(mixed $val, string $key, ?string $node_id, array &$diagnostics): void
    {
        if (is_string($val)) {
            if (!ASO_Schema_Normalizer::is_valid_http_url($val)) {
                $diagnostics[] = [
                    'layer' => 'security_sanity',
                    'severity' => 'error',
                    'code' => 'INVALID_URL',
                    'node_id' => $node_id,
                    'field' => $key,
                    'message' => "Invalid URL '{$val}' for '{$key}'; only http:// and https:// URLs are allowed",
                ];
            }
        } elseif (is_array($val) && array_is_list($val)) {
            foreach ($val as $item) {
                if (is_string($item) && !ASO_Schema_Normalizer::is_valid_http_url($item)) {
                    $diagnostics[] = [
                        'layer' => 'security_sanity',
                        'severity' => 'error',
                        'code' => 'INVALID_URL',
                        'node_id' => $node_id,
                        'field' => $key,
                        'message' => "Invalid URL '{$item}' for '{$key}'; only http:// and https:// URLs are allowed",
                    ];
                }
            }
        }
    }

    /**
     * @return array<int, string>
     */
    private static function extract_types(mixed $val): array
    {
        if (is_string($val)) {
            return [$val];
        }
        if (is_array($val)) {
            $out = [];
            foreach ($val as $item) {
                if (is_string($item)) {
                    $out[] = $item;
                }
            }
            return $out;
        }
        return [];
    }

    private static function parse_finite_float(mixed $val): ?float
    {
        if (is_int($val) || is_float($val)) {
            $f = (float) $val;
            return is_finite($f) ? $f : null;
        }
        if (is_string($val) && preg_match('/^-?[0-9]+(\.[0-9]+)?$/', trim($val))) {
            $f = (float) trim($val);
            return is_finite($f) ? $f : null;
        }
        return null;
    }
}
