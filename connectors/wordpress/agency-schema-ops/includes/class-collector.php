<?php

if (!defined('ABSPATH')) {
    exit;
}

final class ASO_Collector
{
    private ?ASO_Config $config;

    public function __construct(?ASO_Config $config = null)
    {
        $this->config = $config;
    }

    /**
     * Builds WP/WC/ACF Discovery catalog for the Control Plane variable picker.
     *
     * @return array<string, mixed>
     */
    public function build_discovery(): array
    {
        $post_types = [];
        foreach (get_post_types(['public' => true], 'objects') as $pt) {
            if (!$pt instanceof WP_Post_Type) {
                continue;
            }
            $post_types[] = [
                'slug' => $pt->name,
                'label' => $pt->label !== '' ? $pt->label : $pt->name,
                'has_archive' => (bool) $pt->has_archive,
            ];
        }

        $taxonomies = [];
        foreach (get_taxonomies(['public' => true], 'objects') as $tax) {
            if (!$tax instanceof WP_Taxonomy) {
                continue;
            }
            $taxonomies[] = [
                'slug' => $tax->name,
                'label' => $tax->label !== '' ? $tax->label : $tax->name,
                'object_types' => array_values((array) $tax->object_type),
            ];
        }

        $fields = [
            ['key' => 'wp.post_title', 'label' => 'Заголовок записи', 'source' => 'wordpress', 'value_type' => 'string'],
            ['key' => 'wp.post_excerpt', 'label' => 'Краткое описание (Excerpt)', 'source' => 'wordpress', 'value_type' => 'string'],
            ['key' => 'wp.featured_image', 'label' => 'Главное изображение', 'source' => 'wordpress', 'value_type' => 'url'],
            ['key' => 'wp.date_published', 'label' => 'Дата публикации', 'source' => 'wordpress', 'value_type' => 'date'],
            ['key' => 'wp.date_modified', 'label' => 'Дата обновления', 'source' => 'wordpress', 'value_type' => 'date'],
            ['key' => 'wp.author_name', 'label' => 'Имя автора', 'source' => 'wordpress', 'value_type' => 'string'],
            ['key' => 'page.url', 'label' => 'Canonical URL страницы', 'source' => 'wordpress', 'value_type' => 'url'],
            ['key' => 'site.url', 'label' => 'URL сайта', 'source' => 'wordpress', 'value_type' => 'url'],
        ];

        if (class_exists('WooCommerce')) {
            $fields = array_merge($fields, [
                ['key' => 'wc.title', 'label' => 'Название товара (WC)', 'source' => 'woocommerce', 'value_type' => 'string'],
                ['key' => 'wc.price', 'label' => 'Действующая цена для гостя (WC)', 'source' => 'woocommerce', 'value_type' => 'number'],
                ['key' => 'wc.sale_price', 'label' => 'Активная цена со скидкой (WC)', 'source' => 'woocommerce', 'value_type' => 'number'],
                ['key' => 'wc.currency', 'label' => 'Валюта (ISO 4217)', 'source' => 'woocommerce', 'value_type' => 'string'],
                ['key' => 'wc.sku', 'label' => 'Артикул SKU', 'source' => 'woocommerce', 'value_type' => 'string'],
                ['key' => 'wc.gtin', 'label' => 'GTIN / штрихкод', 'source' => 'woocommerce', 'value_type' => 'string'],
                ['key' => 'wc.brand', 'label' => 'Бренд товара', 'source' => 'woocommerce', 'value_type' => 'string'],
                ['key' => 'wc.stock_status', 'label' => 'Наличие (InStock/OutOfStock/BackOrder)', 'source' => 'woocommerce', 'value_type' => 'string'],
                ['key' => 'wc.images', 'label' => 'Галерея изображений (массив URL)', 'source' => 'woocommerce', 'value_type' => 'array'],
                ['key' => 'wc.rating_value', 'label' => 'Средний рейтинг', 'source' => 'woocommerce', 'value_type' => 'number'],
                ['key' => 'wc.review_count', 'label' => 'Число отзывов', 'source' => 'woocommerce', 'value_type' => 'number'],
                ['key' => 'wc.variations', 'label' => 'Вариации товара (массив)', 'source' => 'woocommerce', 'value_type' => 'array'],
            ]);
        }

        if (function_exists('acf_get_field_groups') && function_exists('acf_get_fields')) {
            $groups = acf_get_field_groups();
            if (is_array($groups)) {
                foreach ($groups as $group) {
                    $group_fields = acf_get_fields($group);
                    if (!is_array($group_fields)) {
                        continue;
                    }
                    foreach ($group_fields as $acf_field) {
                        if (!is_array($acf_field) || empty($acf_field['name'])) {
                            continue;
                        }
                        $type = (string) ($acf_field['type'] ?? 'text');
                        $value_type = match ($type) {
                            'number', 'range' => 'number',
                            'image', 'file', 'url' => 'url',
                            'repeater', 'gallery' => 'array',
                            default => 'string',
                        };
                        $fields[] = [
                            'key' => 'acf.' . (string) $acf_field['name'],
                            'label' => (string) ($acf_field['label'] ?? $acf_field['name']),
                            'source' => 'acf',
                            'value_type' => $value_type,
                        ];
                    }
                }
            }
        }

        return [
            'site_url' => home_url('/'),
            'wp_version' => (string) get_bloginfo('version'),
            'env_type' => function_exists('wp_get_environment_type')
                ? (string) wp_get_environment_type()
                : 'production',
            'webhook_url' => rest_url('schema-ops/v1/webhook'),
            'post_types' => $post_types,
            'taxonomies' => $taxonomies,
            'fields' => $fields,
        ];
    }

    /**
     * Collects public fields for the blog posts front page when no static page is set.
     *
     * @return array<string, mixed>
     */
    public function collect_front_page_payload(): array
    {
        $home = home_url('/');
        return [
            'source_id' => 'wp:front_page',
            'canonical_url' => $home,
            'entity_type' => 'front_page',
            'locale' => $this->normalize_locale(get_locale()),
            'is_paginated' => false,
            'fields' => [
                'site.url' => $home,
                'page.url' => $home,
                'wp.post_title' => (string) get_bloginfo('name'),
                'wp.post_excerpt' => (string) get_bloginfo('description'),
            ],
        ];
    }

    /**
     * Collects all published viewable posts/pages/products (plus front page) for bulk sync.
     *
     * @return array<int, array<string, mixed>>
     */
    public function collect_all_public_payloads(int $limit = 100): array
    {
        $items = [];
        if (get_option('show_on_front') !== 'page') {
            $items[] = $this->collect_front_page_payload();
        }

        $public_types = get_post_types(['public' => true], 'names');
        unset($public_types['attachment']);
        if (!empty($public_types)) {
            $posts = get_posts([
                'post_type' => array_values($public_types),
                'post_status' => 'publish',
                'numberposts' => $limit,
                'orderby' => 'ID',
                'order' => 'ASC',
            ]);
            foreach ($posts as $post) {
                if ($post instanceof WP_Post && is_post_type_viewable($post->post_type)) {
                    $items[] = $this->collect_post_payload($post);
                }
            }
        }

        return $items;
    }

    /**
     * Requirements Ф20, Н6: collects published sample pages filtered to only the fields requested by templates.
     *
     * @param array<int, string> $used_fields
     * @param array<int, array<string, mixed>> $templates
     * @return array<int, array<string, mixed>>
     */
    public function collect_sample_pages(int $limit = 20, array $used_fields = [], array $templates = []): array
    {
        $safe_limit = max(1, min(50, $limit));
        $payloads = $this->collect_all_public_payloads($safe_limit);
        $results = [];

        foreach ($payloads as $item) {
            $url = (string) ($item['canonical_url'] ?? home_url('/'));
            $path = parse_url($url, PHP_URL_PATH);
            $url_path = is_string($path) && $path !== '' ? $path : '/';
            $entity_type = (string) ($item['entity_type'] ?? '');
            $is_front = $entity_type === 'front_page' || $url_path === '/';
            $context = [
                'url_path' => $url_path,
                'is_front_page' => $is_front,
                'post_type' => $is_front && $entity_type === 'front_page' ? '' : $entity_type,
                'taxonomies' => [],
            ];
            $matched = !empty($templates) ? ASO_Template_Matcher::match($templates, $context) : null;

            $fields = isset($item['fields']) && is_array($item['fields']) ? $item['fields'] : [];
            if (!empty($used_fields)) {
                $filtered = [];
                foreach ($used_fields as $key) {
                    if (array_key_exists($key, $fields)) {
                        $filtered[$key] = $fields[$key];
                    }
                }
                // Always retain site.url and page.url for canonical @id resolution.
                foreach (['site.url', 'page.url'] as $always_key) {
                    if (array_key_exists($always_key, $fields)) {
                        $filtered[$always_key] = $fields[$always_key];
                    }
                }
                $fields = $filtered;
            }

            $results[] = [
                'url' => $url,
                'entity_type' => $entity_type,
                'matched_template_id' => is_array($matched) ? ($matched['id'] ?? null) : null,
                'matched_template_name' => is_array($matched) ? ($matched['name'] ?? null) : null,
                'fields' => $fields,
            ];
        }

        return $results;
    }

    /**
     * Collects public fields for a post/page/product (no private PII).
     *
     * @return array<string, mixed>
     */
    public function collect_post_payload(WP_Post $post): array
    {
        $permalink = get_permalink($post);
        $canonical_url = is_string($permalink) ? $permalink : home_url('/');

        $excerpt = $post->post_excerpt !== ''
            ? wp_strip_all_tags($post->post_excerpt)
            : wp_trim_words(wp_strip_all_tags(strip_shortcodes($post->post_content)), 32, '...');

        $thumb = get_the_post_thumbnail_url($post, 'full');
        $author_name = get_the_author_meta('display_name', (int) $post->post_author);

        $fields = [
            'site.url' => home_url('/'),
            'page.url' => $canonical_url,
            'wp.post_title' => get_the_title($post),
            'wp.post_excerpt' => $excerpt,
            'wp.featured_image' => is_string($thumb) ? $thumb : '',
            'wp.date_published' => (string) get_the_date('c', $post),
            'wp.date_modified' => (string) get_the_modified_date('c', $post),
            'wp.author_name' => is_string($author_name) ? $author_name : '',
        ];

        if ($post->post_type === 'product' && function_exists('wc_get_product')) {
            $product = wc_get_product($post->ID);
            if ($product) {
                $fields = array_merge($fields, $this->collect_woocommerce_fields($product));
            }
        }

        if (function_exists('get_fields')) {
            $acf_values = get_fields($post->ID);
            if (is_array($acf_values)) {
                foreach ($acf_values as $k => $v) {
                    if (is_string($k) && (is_scalar($v) || is_array($v))) {
                        $fields['acf.' . $k] = $v;
                    }
                }
            }
        }

        return [
            'source_id' => 'wp:post:' . $post->ID,
            'canonical_url' => $canonical_url,
            'entity_type' => $post->post_type,
            'locale' => $this->detect_post_locale($post->ID),
            'is_paginated' => false,
            'fields' => $fields,
        ];
    }

    /**
     * Collects live WooCommerce fields matching requirements Ф12–Ф16.
     *
     * @param WC_Product $product
     * @return array<string, mixed>
     */
    private function collect_woocommerce_fields($product): array
    {
        $fields = [
            'wc.title' => (string) $product->get_name(),
            'wc.currency' => function_exists('get_woocommerce_currency') ? (string) get_woocommerce_currency() : 'USD',
            'wc.sku' => (string) $product->get_sku(),
            'wc.stock_status' => $this->map_stock_status($product->get_stock_status()),
        ];

        // Ф12: guest display price respecting tax display settings.
        // Guard against wc_get_price_to_display() casting empty price "" to 0.0.
        $raw_price = $product->get_price();
        if ($raw_price !== '' && is_numeric($raw_price) && (float) $raw_price >= 0) {
            $guest_price = function_exists('wc_get_price_to_display')
                ? wc_get_price_to_display($product, ['price' => $raw_price])
                : $raw_price;
            if ($guest_price !== '' && is_numeric($guest_price) && (float) $guest_price >= 0) {
                $fields['wc.price'] = (string) round((float) $guest_price, 2);
            }
        }

        // Ф13: sale price ONLY when sale is currently active (respects schedule dates).
        if ($this->is_sale_currently_active($product)) {
            $raw_sale = $product->get_sale_price();
            $sale_display = function_exists('wc_get_price_to_display')
                ? wc_get_price_to_display($product, ['price' => $raw_sale])
                : $raw_sale;
            if ($sale_display !== '' && is_numeric($sale_display) && (float) $sale_display >= 0) {
                $fields['wc.sale_price'] = (string) round((float) $sale_display, 2);
            }
        } else {
            $fields['wc.sale_price'] = '';
        }

        // Ф16: GTIN from WooCommerce global_unique_id or configured meta key.
        $gtin = '';
        if (method_exists($product, 'get_global_unique_id')) {
            $gtin = trim((string) $product->get_global_unique_id());
        }
        if ($gtin === '' && $this->config !== null) {
            $meta_key = trim((string) $this->config->get('gtin_meta_key', ''));
            if ($meta_key !== '') {
                $gtin = trim((string) get_post_meta($product->get_id(), $meta_key, true));
            }
        }
        if ($gtin !== '') {
            $fields['wc.gtin'] = $gtin;
        }

        // Ф16: Brand from WooCommerce product_brand taxonomy or configured attribute.
        $brand = $this->resolve_product_brand($product);
        if ($brand !== '') {
            $fields['wc.brand'] = $brand;
        }

        // Ф16: Gallery images (featured image first, then gallery in shop order).
        $images = [];
        $main_img_id = (int) $product->get_image_id();
        if ($main_img_id > 0) {
            $url = wp_get_attachment_image_url($main_img_id, 'full');
            if (is_string($url) && $url !== '') {
                $images[] = $url;
            }
        }
        if (method_exists($product, 'get_gallery_image_ids')) {
            foreach ((array) $product->get_gallery_image_ids() as $img_id) {
                $url = wp_get_attachment_image_url((int) $img_id, 'full');
                if (is_string($url) && $url !== '' && !in_array($url, $images, true)) {
                    $images[] = $url;
                }
            }
        }
        if (!empty($images)) {
            $fields['wc.images'] = $images;
        }

        // Ф16: Aggregate rating (omitted when 0 approved reviews).
        $review_count = (int) $product->get_review_count();
        $rating_value = (float) $product->get_average_rating();
        if ($review_count > 0 && $rating_value > 0) {
            $fields['wc.rating_value'] = (string) round($rating_value, 2);
            $fields['wc.review_count'] = $review_count;
        }

        // Ф15: Variable product variations for ProductGroup.
        if ($product->is_type('variable') && method_exists($product, 'get_children')) {
            $variations = [];
            $parent_url = (string) get_permalink($product->get_id());
            foreach ((array) $product->get_children() as $child_id) {
                $variation = wc_get_product((int) $child_id);
                if (!$variation || !$variation->exists() || !$variation->is_purchasable()) {
                    continue;
                }
                $var_price = function_exists('wc_get_price_to_display')
                    ? wc_get_price_to_display($variation)
                    : $variation->get_price();
                if ($var_price === '' || !is_numeric($var_price) || (float) $var_price <= 0) {
                    continue;
                }
                $attrs = method_exists($variation, 'get_variation_attributes')
                    ? (array) $variation->get_variation_attributes()
                    : [];
                $var_url = !empty($attrs) ? add_query_arg($attrs, $parent_url) : $parent_url;

                $var_entry = [
                    'name' => (string) $variation->get_name(),
                    'sku' => (string) $variation->get_sku(),
                    'url' => (string) $var_url,
                    'price' => (string) round((float) $var_price, 2),
                    'stock_status' => $this->map_stock_status($variation->get_stock_status()),
                ];
                if (method_exists($variation, 'get_global_unique_id')) {
                    $v_gtin = trim((string) $variation->get_global_unique_id());
                    if ($v_gtin !== '') {
                        $var_entry['gtin'] = $v_gtin;
                    }
                }
                $variations[] = $var_entry;
            }
            if (!empty($variations)) {
                $fields['wc.variations'] = $variations;
            }
        }

        return $fields;
    }

    /**
     * Requirement Ф14: 3-state stock status mapping.
     */
    public function map_stock_status(string $wc_status): string
    {
        return match (strtolower(trim($wc_status))) {
            'outofstock' => 'OutOfStock',
            'onbackorder' => 'BackOrder',
            default => 'InStock',
        };
    }

    /**
     * Requirement Ф13: checks sale_price dates in site timezone.
     *
     * @param WC_Product $product
     */
    private function is_sale_currently_active($product): bool
    {
        $sale = $product->get_sale_price();
        if ($sale === '' || !is_numeric($sale)) {
            return false;
        }
        $now = time();
        $from = method_exists($product, 'get_date_on_sale_from') ? $product->get_date_on_sale_from() : null;
        if ($from && method_exists($from, 'getTimestamp') && $from->getTimestamp() > $now) {
            return false;
        }
        $to = method_exists($product, 'get_date_on_sale_to') ? $product->get_date_on_sale_to() : null;
        if ($to && method_exists($to, 'getTimestamp') && $to->getTimestamp() < $now) {
            return false;
        }
        return true;
    }

    /**
     * @param WC_Product $product
     */
    private function resolve_product_brand($product): string
    {
        if (taxonomy_exists('product_brand')) {
            $terms = get_the_terms($product->get_id(), 'product_brand');
            if (is_array($terms) && !empty($terms) && isset($terms[0]->name)) {
                return (string) $terms[0]->name;
            }
        }
        if ($this->config !== null) {
            $attr = trim((string) $this->config->get('brand_attribute', ''));
            if ($attr !== '') {
                $val = $product->get_attribute($attr);
                if (is_string($val) && trim($val) !== '') {
                    return trim($val);
                }
            }
        }
        return '';
    }

    /**
     * Collects public fields for a taxonomy term.
     *
     * @return array<string, mixed>
     */
    public function collect_term_payload(WP_Term $term): array
    {
        $term_link = get_term_link($term);
        $canonical_url = is_string($term_link) ? $term_link : home_url('/');

        return [
            'source_id' => 'wp:term:' . $term->term_id,
            'canonical_url' => $canonical_url,
            'entity_type' => $term->taxonomy,
            'locale' => $this->normalize_locale(get_locale()),
            'is_paginated' => false,
            'fields' => [
                'site.url' => home_url('/'),
                'page.url' => $canonical_url,
                'wp.post_title' => $term->name,
                'wp.post_excerpt' => wp_strip_all_tags($term->description),
            ],
        ];
    }

    private function detect_post_locale(int $post_id): string
    {
        $wpml = apply_filters('wpml_post_language_details', null, $post_id);
        if (is_array($wpml) && !empty($wpml['language_code'])) {
            return $this->normalize_locale((string) $wpml['language_code']);
        }

        if (function_exists('pll_get_post_language')) {
            $pll = pll_get_post_language($post_id, 'slug');
            if (is_string($pll) && $pll !== '') {
                return $this->normalize_locale($pll);
            }
        }

        return $this->normalize_locale(get_locale());
    }

    private function normalize_locale(string $raw): string
    {
        $clean = strtolower(str_replace('_', '-', trim($raw)));
        if ($clean === '') {
            return 'en';
        }
        $parts = explode('-', $clean);
        return $parts[0] !== '' ? $parts[0] : 'en';
    }
}
