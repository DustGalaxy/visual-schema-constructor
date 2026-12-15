<?php

if (!defined('ABSPATH')) {
    exit;
}

final class ASO_Collector
{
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
                ['key' => 'wc.price', 'label' => 'Цена товара (WC)', 'source' => 'woocommerce', 'value_type' => 'number'],
                ['key' => 'wc.sale_price', 'label' => 'Цена со скидкой (WC)', 'source' => 'woocommerce', 'value_type' => 'number'],
                ['key' => 'wc.currency', 'label' => 'Валюта (ISO 4217)', 'source' => 'woocommerce', 'value_type' => 'string'],
                ['key' => 'wc.sku', 'label' => 'Артикул SKU', 'source' => 'woocommerce', 'value_type' => 'string'],
                ['key' => 'wc.stock_status', 'label' => 'Наличие (Schema URL)', 'source' => 'woocommerce', 'value_type' => 'url'],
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
                $fields['wc.title'] = $product->get_name();
                $fields['wc.price'] = $product->get_price() !== '' ? $product->get_price() : $product->get_regular_price();
                $fields['wc.sale_price'] = $product->get_sale_price();
                $fields['wc.currency'] = function_exists('get_woocommerce_currency') ? get_woocommerce_currency() : 'USD';
                $fields['wc.sku'] = $product->get_sku();
                $fields['wc.stock_status'] = $product->is_in_stock()
                    ? 'https://schema.org/InStock'
                    : 'https://schema.org/OutOfStock';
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
