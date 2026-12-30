<?php

if (!defined('ABSPATH')) {
    exit;
}

final class ASO_Renderer
{
    private ASO_Storage $storage;
    private bool $snapshot_resolved = false;

    /** @var array{version: int, sha256: string, rendered_script: string}|null */
    private ?array $resolved_snapshot = null;

    public function __construct(ASO_Storage $storage)
    {
        $this->storage = $storage;
    }

    public function register(): void
    {
        add_action('wp_head', [$this, 'render_head_schema'], 1);
    }

    public function has_active_snapshot_for_current_request(): bool
    {
        return $this->get_current_snapshot() !== null;
    }

    /**
     * @return array{version: int, sha256: string, rendered_script: string}|null
     */
    public function get_current_snapshot(): ?array
    {
        if (is_admin() || is_feed() || is_robots() || is_trackback()) {
            return null;
        }

        // Wait until WordPress has resolved the main query before caching a result.
        if (function_exists('did_action') && did_action('wp') === 0) {
            return null;
        }

        if ($this->snapshot_resolved) {
            return $this->resolved_snapshot;
        }

        $this->snapshot_resolved = true;
        $this->resolved_snapshot = null;

        $source_id = $this->resolve_current_source_id();
        if ($source_id === null) {
            return null;
        }

        $is_paged = is_paged()
            || (int) get_query_var('paged') > 1
            || (int) get_query_var('page') > 1;

        if ($is_paged) {
            // Paginated pages use a dedicated safe snapshot (without page-1-only FAQ/Rich blocks).
            $snapshot = $this->storage->get_by_source_id($source_id . ':paged');
        } else {
            $snapshot = $this->storage->get_by_source_id($source_id);
        }

        if ($snapshot === null) {
            return null;
        }

        $script = trim((string) $snapshot['rendered_script']);
        if ($script === '' || !str_starts_with($script, '<script')) {
            return null;
        }

        $snapshot['rendered_script'] = $script;
        $this->resolved_snapshot = $snapshot;
        return $this->resolved_snapshot;
    }

    public function render_head_schema(): void
    {
        $snapshot = $this->get_current_snapshot();
        if ($snapshot === null) {
            return;
        }

        $short_hash = substr($snapshot['sha256'], 0, 8);
        echo "\n<!-- Agency Schema Ops v" . (int) $snapshot['version'] . ' sha256:' . esc_html($short_hash) . " -->\n";
        // $script is pre-validated and XSS-escaped by schema-core SafeScriptTag on the server.
        echo $snapshot['rendered_script'] . "\n";
    }

    private function resolve_current_source_id(): ?string
    {
        if (is_front_page()) {
            $front_id = (int) get_option('page_on_front');
            if ($front_id > 0) {
                return 'wp:post:' . $front_id;
            }
            return 'wp:front_page';
        }

        if (is_home()) {
            $blog_id = (int) get_option('page_for_posts');
            if ($blog_id > 0) {
                return 'wp:post:' . $blog_id;
            }
            return 'wp:posts_index';
        }

        if (is_singular()) {
            $post_id = (int) get_queried_object_id();
            return $post_id > 0 ? 'wp:post:' . $post_id : null;
        }

        if (is_category() || is_tag() || is_tax()) {
            $term_id = (int) get_queried_object_id();
            return $term_id > 0 ? 'wp:term:' . $term_id : null;
        }

        return null;
    }
}
