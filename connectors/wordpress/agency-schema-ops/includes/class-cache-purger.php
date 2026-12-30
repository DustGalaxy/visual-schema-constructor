<?php

if (!defined('ABSPATH')) {
    exit;
}

final class ASO_Cache_Purger
{
    public function purge_source(string $source_id, string $url = ''): void
    {
        if (str_starts_with($source_id, 'wp:post:')) {
            $post_id = (int) substr($source_id, strlen('wp:post:'));
            if ($post_id > 0) {
                $this->purge_post($post_id, $url);
                return;
            }
        }

        if ($url !== '') {
            $this->purge_url($url);
        }
    }

    /**
     * Requirement Ф19: purge full site page cache on project publish or rollback.
     */
    public function purge_all(): void
    {
        if (function_exists('rocket_clean_domain')) {
            rocket_clean_domain();
        }
        if (has_action('litespeed_purge_all')) {
            do_action('litespeed_purge_all');
        }
        if (function_exists('w3tc_flush_all')) {
            w3tc_flush_all();
        }
        if (function_exists('wp_cache_clear_cache')) {
            wp_cache_clear_cache();
        }
        if (function_exists('sg_cachepress_purge_cache')) {
            sg_cachepress_purge_cache();
        }
    }

    public function purge_post(int $post_id, string $url = ''): void
    {
        clean_post_cache($post_id);

        if (function_exists('rocket_clean_post')) {
            rocket_clean_post($post_id);
        }
        if (has_action('litespeed_purge_post')) {
            do_action('litespeed_purge_post', $post_id);
        }
        if (function_exists('w3tc_flush_post')) {
            w3tc_flush_post($post_id);
        }
        if (function_exists('wp_cache_post_change')) {
            wp_cache_post_change($post_id);
        }
        if ($url !== '') {
            $this->purge_url($url);
        }
    }

    private function purge_url(string $url): void
    {
        if (function_exists('sg_cachepress_purge_cache')) {
            sg_cachepress_purge_cache($url);
        }
    }
}
