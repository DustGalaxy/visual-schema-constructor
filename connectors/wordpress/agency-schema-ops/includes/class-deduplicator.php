<?php

if (!defined('ABSPATH')) {
    exit;
}

final class ASO_Deduplicator
{
    private ASO_Config $config;

    public function __construct(ASO_Config $config)
    {
        $this->config = $config;
    }

    public function register(): void
    {
        if ($this->config->get('suppress_yoast', true)) {
            add_filter('wpseo_json_ld_output', '__return_false', 99);
        }

        if ($this->config->get('suppress_rankmath', true)) {
            add_filter('rank_math/json_ld', '__return_empty_array', 99);
        }

        if ($this->config->get('suppress_wc', true)) {
            add_filter('woocommerce_structured_data_product', '__return_empty_array', 99);
            add_filter('woocommerce_structured_data_breadcrumblist', '__return_empty_array', 99);
            add_filter('woocommerce_structured_data_review', '__return_empty_array', 99);
            add_filter('woocommerce_structured_data_order', '__return_empty_array', 99);
        }
    }
}
