<?php

if (!defined('ABSPATH')) {
    exit;
}

final class ASO_Hooks
{
    private ASO_Config $config;
    private ASO_Storage $storage;
    private ASO_Cache_Purger $purger;
    private ASO_Collector $collector;
    private ASO_Api_Client $client;

    /** @var array<string, bool> */
    private array $synced_in_request = [];

    public function __construct(
        ASO_Config $config,
        ASO_Storage $storage,
        ASO_Cache_Purger $purger,
        ASO_Collector $collector,
        ASO_Api_Client $client
    ) {
        $this->config = $config;
        $this->storage = $storage;
        $this->purger = $purger;
        $this->collector = $collector;
        $this->client = $client;
    }

    public function register(): void
    {
        add_action('save_post', [$this, 'on_save_post'], 20, 3);
        add_action('woocommerce_update_product', [$this, 'on_wc_update_product'], 20, 1);
        add_action('woocommerce_product_set_stock_status', [$this, 'on_wc_stock_change'], 20, 1);
        add_action('woocommerce_variation_set_stock_status', [$this, 'on_wc_stock_change'], 20, 1);
        add_action('woocommerce_scheduled_sales', [$this, 'on_wc_scheduled_sales'], 20);
        add_action('acf/save_post', [$this, 'on_acf_save_post'], 20, 1);
        add_action('edited_term', [$this, 'on_edited_term'], 20, 3);
        add_action('before_delete_post', [$this, 'on_delete_post'], 10, 1);
    }

    public function on_save_post(int $post_id, WP_Post $post, bool $update): void
    {
        if (wp_is_post_autosave($post_id) || wp_is_post_revision($post_id)) {
            return;
        }
        if ($post->post_status !== 'publish' || !is_post_type_viewable($post->post_type)) {
            return;
        }
        $this->purger->purge_post($post_id, (string) get_permalink($post_id));
        $this->sync_post($post);
    }

    public function on_wc_update_product(int $product_id): void
    {
        $this->purger->purge_post($product_id, (string) get_permalink($product_id));
        $post = get_post($product_id);
        if ($post instanceof WP_Post && $post->post_status === 'publish') {
            $this->sync_post($post);
        }
    }

    public function on_wc_stock_change(int $product_id): void
    {
        $parent_id = function_exists('wp_get_post_parent_id') ? (int) wp_get_post_parent_id($product_id) : 0;
        $target_id = $parent_id > 0 ? $parent_id : $product_id;
        $this->purger->purge_post($target_id, (string) get_permalink($target_id));
    }

    public function on_wc_scheduled_sales(): void
    {
        $this->purger->purge_all();
    }

    public function on_acf_save_post(mixed $post_id): void
    {
        if (!is_numeric($post_id)) {
            return;
        }
        $this->purger->purge_post((int) $post_id, (string) get_permalink((int) $post_id));
        $post = get_post((int) $post_id);
        if ($post instanceof WP_Post && $post->post_status === 'publish') {
            $this->sync_post($post);
        }
    }

    public function on_edited_term(int $term_id, int $tt_id, string $taxonomy): void
    {
        $term = get_term($term_id, $taxonomy);
        if (!$term instanceof WP_Term) {
            return;
        }
        $key = 'wp:term:' . $term->term_id;
        if (isset($this->synced_in_request[$key])) {
            return;
        }
        $this->synced_in_request[$key] = true;

        $payload = $this->collector->collect_term_payload($term);
        $this->ingest_and_store($payload);
    }

    public function on_delete_post(int $post_id): void
    {
        $source_id = 'wp:post:' . $post_id;
        $this->storage->delete_by_source_id($source_id);
        $this->purger->purge_source($source_id);
    }

    private function sync_post(WP_Post $post): void
    {
        if (!$this->config->is_configured()) {
            return;
        }
        $key = 'wp:post:' . $post->ID;
        if (isset($this->synced_in_request[$key])) {
            return;
        }
        $this->synced_in_request[$key] = true;

        $payload = $this->collector->collect_post_payload($post);
        $this->ingest_and_store($payload);
    }

    /**
     * @param array<string, mixed> $payload
     */
    private function ingest_and_store(array $payload): void
    {
        $res = $this->client->ingest_items([$payload]);
        if (is_wp_error($res) || empty($res['results']) || !is_array($res['results'])) {
            return;
        }

        foreach ($res['results'] as $item) {
            if (!is_array($item)) {
                continue;
            }
            $source_id = (string) ($item['source_id'] ?? '');
            $rendered_script = (string) ($item['rendered_script'] ?? '');
            $sha256 = (string) ($item['sha256'] ?? '');
            $version = (int) ($item['version'] ?? 1);
            $canonical_url = (string) ($payload['canonical_url'] ?? '');

            if ($source_id !== '' && $rendered_script !== '' && $sha256 !== '') {
                $safe_script = ASO_Security::sanitize_jsonld_script($rendered_script);
                if ($safe_script === null) {
                    continue;
                }
                $this->storage->upsert($source_id, $canonical_url, $version, $sha256, $safe_script);
                $this->purger->purge_source($source_id, $canonical_url);
            }
        }
    }
}
