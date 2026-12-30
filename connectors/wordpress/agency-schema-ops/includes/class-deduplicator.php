<?php
/**
 * Selective deduplicator for Yoast SEO, Rank Math, and WooCommerce JSON-LD.
 * Requirements Ф17, Ф18, Ф28: removes ONLY nodes whose @type was emitted by VSC on
 * the current page, honors per-type disable settings, and remaps @id references
 * inside surviving third-party nodes so no dangling references remain.
 *
 * @package AgencySchemaOps
 */

if (!defined('ABSPATH') && !defined('ASO_PHP_TESTS')) {
    exit;
}

final class ASO_Deduplicator
{
    private ASO_Config $config;
    private ?ASO_Renderer $renderer;

    public function __construct(ASO_Config $config, ?ASO_Renderer $renderer = null)
    {
        $this->config = $config;
        $this->renderer = $renderer;
    }

    public function register(): void
    {
        if ($this->config->get('suppress_yoast', true)) {
            add_filter('wpseo_schema_graph', [$this, 'filter_third_party_graph'], 99, 1);
            add_filter('wpseo_json_ld_output', [$this, 'filter_yoast_json_ld'], 99, 1);
        }

        if ($this->config->get('suppress_rankmath', true)) {
            add_filter('rank_math/json_ld', [$this, 'filter_third_party_graph'], 99, 1);
        }

        if ($this->config->get('suppress_wc', true)) {
            add_filter('woocommerce_structured_data_product', [$this, 'filter_wc_product'], 99, 1);
            add_filter('woocommerce_structured_data_breadcrumblist', [$this, 'filter_wc_breadcrumbs'], 99, 1);
            add_filter('woocommerce_structured_data_review', [$this, 'filter_wc_review'], 99, 1);
        }
    }

    /**
     * Pure helper (testable without WordPress) that removes ONLY nodes matching
     * `$replace_types` and remaps `@id` references pointing at removed nodes to
     * matching VSC `@id`s (by `@type`).
     *
     * @param array<int|string, mixed> $graph
     * @param array<int, string> $emitted_types
     * @param array<int, string> $emitted_ids
     * @param array<int, string> $disabled_types
     * @return array<int|string, mixed>
     */
    public static function filter_graph_selective(
        array $graph,
        array $emitted_types,
        array $emitted_ids = [],
        array $disabled_types = []
    ): array {
        if (empty($emitted_types) || empty($graph)) {
            return $graph;
        }

        $disabled_lower = array_map('strtolower', $disabled_types);
        $replace_types = [];
        foreach ($emitted_types as $ty) {
            if (!in_array(strtolower($ty), $disabled_lower, true)) {
                $replace_types[strtolower($ty)] = $ty;
            }
        }
        if (empty($replace_types)) {
            return $graph;
        }

        // Map removed third-party @id -> replacement VSC @id (best-effort by fragment/type).
        $id_by_type = [];
        foreach ($emitted_ids as $vsc_id) {
            $frag = strtolower((string) (parse_url($vsc_id, PHP_URL_FRAGMENT) ?? ''));
            if ($frag !== '') {
                $clean = preg_replace('/[^a-z]/', '', $frag) ?? '';
                if ($clean !== '') {
                    $id_by_type[$clean] = $vsc_id;
                }
            }
        }

        $kept = [];
        $id_remap = [];

        foreach ($graph as $key => $node) {
            if (!is_array($node)) {
                $kept[$key] = $node;
                continue;
            }
            $node_types = self::extract_types($node['@type'] ?? null);
            $matched_type = null;
            foreach ($node_types as $nt) {
                if (isset($replace_types[strtolower($nt)])) {
                    $matched_type = strtolower($nt);
                    break;
                }
            }
            if ($matched_type !== null) {
                if (isset($node['@id']) && is_string($node['@id']) && isset($id_by_type[$matched_type])) {
                    $id_remap[$node['@id']] = $id_by_type[$matched_type];
                }
                continue;
            }
            $kept[$key] = $node;
        }

        if (!empty($id_remap)) {
            $kept = self::remap_ids_recursive($kept, $id_remap);
        }

        return array_is_list($graph) ? array_values($kept) : $kept;
    }

    /**
     * @param mixed $data
     * @return mixed
     */
    public function filter_third_party_graph(mixed $data): mixed
    {
        if (!is_array($data) || $this->renderer === null || !$this->renderer->has_active_output_for_current_request()) {
            return $data;
        }

        return self::filter_graph_selective(
            $data,
            $this->renderer->get_emitted_types(),
            $this->renderer->get_emitted_ids(),
            $this->config->get_disabled_dedup_types()
        );
    }

    /**
     * Legacy Yoast hook fallback: only disable entirely if we have a legacy snapshot without selective graph hook.
     */
    public function filter_yoast_json_ld(mixed $data): mixed
    {
        if ($this->renderer === null || !$this->renderer->has_active_output_for_current_request()) {
            return $data;
        }
        return $this->renderer->is_legacy_snapshot() ? false : $data;
    }

    public function filter_wc_product(mixed $data): mixed
    {
        return $this->should_suppress_type('Product') || $this->should_suppress_type('ProductGroup') ? [] : $data;
    }

    public function filter_wc_breadcrumbs(mixed $data): mixed
    {
        return $this->should_suppress_type('BreadcrumbList') ? [] : $data;
    }

    public function filter_wc_review(mixed $data): mixed
    {
        return $this->should_suppress_type('Review') ? [] : $data;
    }

    private function should_suppress_type(string $type): bool
    {
        if ($this->renderer === null || !$this->renderer->has_active_output_for_current_request()) {
            return false;
        }
        $disabled = array_map('strtolower', $this->config->get_disabled_dedup_types());
        if (in_array(strtolower($type), $disabled, true)) {
            return false;
        }
        $emitted = array_map('strtolower', $this->renderer->get_emitted_types());
        return in_array(strtolower($type), $emitted, true);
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
            return array_values(array_filter($val, 'is_string'));
        }
        return [];
    }

    /**
     * @param array<string, string> $remap
     */
    private static function remap_ids_recursive(mixed $value, array $remap): mixed
    {
        if (!is_array($value)) {
            return $value;
        }
        foreach ($value as $k => $v) {
            if ($k === '@id' && is_string($v) && isset($remap[$v])) {
                $value[$k] = $remap[$v];
            } elseif (is_array($v)) {
                $value[$k] = self::remap_ids_recursive($v, $remap);
            }
        }
        return $value;
    }
}
