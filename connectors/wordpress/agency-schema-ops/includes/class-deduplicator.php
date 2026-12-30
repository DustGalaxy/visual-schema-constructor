<?php

if (!defined('ABSPATH')) {
    exit;
}

final class ASO_Deduplicator
{
    private ASO_Config $config;
    private ASO_Renderer $renderer;

    public function __construct(ASO_Config $config, ASO_Renderer $renderer)
    {
        $this->config = $config;
        $this->renderer = $renderer;
    }

    public function register(): void
    {
        if ($this->config->get('suppress_yoast', true)) {
            add_filter('wpseo_json_ld_output', [$this, 'filter_yoast_json_ld'], 99);
        }

        if ($this->config->get('suppress_rankmath', true)) {
            add_filter('rank_math/json_ld', [$this, 'filter_empty_array'], 99);
        }

        if ($this->config->get('suppress_wc', true)) {
            add_filter('woocommerce_structured_data_product', [$this, 'filter_empty_array'], 99);
            add_filter('woocommerce_structured_data_breadcrumblist', [$this, 'filter_empty_array'], 99);
            add_filter('woocommerce_structured_data_review', [$this, 'filter_empty_array'], 99);
            add_filter('woocommerce_structured_data_order', [$this, 'filter_empty_array'], 99);
        }
    }

    /**
     * Suppresses Yoast JSON-LD only on pages where Agency Schema Ops has an active snapshot.
     */
    public function filter_yoast_json_ld(mixed $data): mixed
    {
        return $this->renderer->has_active_snapshot_for_current_request() ? false : $data;
    }

    /**
     * Suppresses Rank Math / WooCommerce JSON-LD only on pages where Agency Schema Ops has an active snapshot.
     */
    public function filter_empty_array(mixed $data): mixed
    {
        return $this->renderer->has_active_snapshot_for_current_request() ? [] : $data;
    }
}
