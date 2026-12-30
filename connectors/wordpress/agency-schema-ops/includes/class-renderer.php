<?php
/**
 * On-the-fly JSON-LD renderer (requirements Ф9–Ф11, Н8, Н11).
 * Compiles matched project template with live site data, logs errors,
 * fails safe leaving third-party markup untouched, and falls back to legacy
 * snapshots only when no template matched.
 *
 * @package AgencySchemaOps
 */

if (!defined('ABSPATH')) {
    exit;
}

final class ASO_Renderer
{
    private ASO_Storage $storage;
    private ?ASO_Project_Store $project_store;
    private ?ASO_Collector $collector;
    private ?ASO_Error_Log $error_log;

    private bool $resolved = false;
    private ?string $rendered_script = null;
    private string $comment_label = '';
    /** @var array<int, string> */
    private array $emitted_types = [];
    /** @var array<int, string> */
    private array $emitted_ids = [];
    private bool $is_legacy_snapshot = false;

    public function __construct(
        ASO_Storage $storage,
        ?ASO_Project_Store $project_store = null,
        ?ASO_Collector $collector = null,
        ?ASO_Error_Log $error_log = null
    ) {
        $this->storage = $storage;
        $this->project_store = $project_store;
        $this->collector = $collector;
        $this->error_log = $error_log;
    }

    public function register(): void
    {
        add_action('wp_head', [$this, 'render_head_schema'], 1);
    }

    public function has_active_output_for_current_request(): bool
    {
        $this->resolve_current();
        return $this->rendered_script !== null;
    }

    public function has_active_snapshot_for_current_request(): bool
    {
        return $this->has_active_output_for_current_request();
    }

    public function is_legacy_snapshot(): bool
    {
        $this->resolve_current();
        return $this->is_legacy_snapshot;
    }

    /**
     * @return array<int, string>
     */
    public function get_emitted_types(): array
    {
        $this->resolve_current();
        return $this->emitted_types;
    }

    /**
     * @return array<int, string>
     */
    public function get_emitted_ids(): array
    {
        $this->resolve_current();
        return $this->emitted_ids;
    }

    public function render_head_schema(): void
    {
        $this->resolve_current();
        if ($this->rendered_script === null) {
            return;
        }
        if ($this->comment_label !== '') {
            echo "\n<!-- " . esc_html($this->comment_label) . " -->\n";
        }
        echo $this->rendered_script . "\n";
    }

    private function resolve_current(): void
    {
        if (is_admin() || is_feed() || is_robots() || is_trackback()) {
            return;
        }
        if (function_exists('did_action') && did_action('wp') === 0) {
            return;
        }
        if ($this->resolved) {
            return;
        }

        $this->resolved = true;
        $this->rendered_script = null;
        $this->emitted_types = [];
        $this->emitted_ids = [];
        $this->is_legacy_snapshot = false;

        // 1. Try compiling from active project templates first (Ф6–Ф11).
        if ($this->project_store !== null && $this->collector !== null) {
            $entry = $this->project_store->get_active_entry();
            $project = is_array($entry['project'] ?? null) ? $entry['project'] : null;

            if ($project !== null && !empty($project['templates']) && is_array($project['templates'])) {
                $context = $this->build_request_context();
                $matched = ASO_Template_Matcher::match($project['templates'], $context);

                if ($matched !== null) {
                    // Requirement Ф11: matched template owns this page. If compilation throws,
                    // output nothing, do NOT fall back to legacy snapshot, and leave third-party JSON-LD intact.
                    try {
                        $payload = $this->collect_current_payload();
                        $vars = array_merge(
                            isset($project['variables']) && is_array($project['variables']) ? $project['variables'] : [],
                            isset($payload['fields']) && is_array($payload['fields']) ? $payload['fields'] : []
                        );
                        $base_host = ASO_Security::current_host();
                        if ($base_host === '' && isset($project['allowed_host'])) {
                            $base_host = (string) $project['allowed_host'];
                        }

                        $is_paged = is_paged()
                            || (int) get_query_var('paged') > 1
                            || (int) get_query_var('page') > 1;

                        $result = ASO_Schema_Validator::compile_for_page([
                            'global' => $project['globalDoc'] ?? null,
                            'template' => $matched['doc'] ?? null,
                            'override_doc' => $project['overrideDoc'] ?? null,
                            'variables' => $vars,
                            'base_host' => $base_host !== '' ? $base_host : null,
                            'is_paginated' => $is_paged,
                        ]);

                        if ($this->error_log !== null && !empty($result['errors'])) {
                            $current_url = (string) ($payload['canonical_url'] ?? home_url('/'));
                            foreach ($result['errors'] as $err) {
                                $this->error_log->record(
                                    $current_url,
                                    isset($err['node_id']) ? (string) $err['node_id'] : null,
                                    isset($err['field']) ? (string) $err['field'] : null,
                                    (string) ($err['code'] ?? 'BUILD_ERROR'),
                                    (string) ($err['message'] ?? 'Unknown build error')
                                );
                            }
                        }

                        if ($result['rendered_script'] !== null) {
                            $ver = (int) ($entry['version'] ?? 1);
                            $this->rendered_script = $result['rendered_script'];
                            $this->emitted_types = $result['emitted_types'];
                            $this->emitted_ids = $result['emitted_ids'];
                            $this->comment_label = 'Visual Schema Constructor project v' . $ver . ' tpl:' . (string) ($matched['id'] ?? 'unknown');
                        }
                    } catch (\Throwable $e) {
                        if ($this->error_log !== null) {
                            $this->error_log->record(
                                home_url((string) ($context['url_path'] ?? '/')),
                                null,
                                null,
                                'COMPILE_EXCEPTION',
                                $e->getMessage()
                            );
                        }
                    }
                    return;
                }
            }
        }

        // 2. Fallback to legacy snapshot ONLY when no template matched (requirement Н11).
        $source_id = $this->resolve_current_source_id();
        if ($source_id === null) {
            return;
        }
        $is_paged = is_paged()
            || (int) get_query_var('paged') > 1
            || (int) get_query_var('page') > 1;
        $snapshot = $this->storage->get_by_source_id($is_paged ? $source_id . ':paged' : $source_id);
        if ($snapshot === null) {
            return;
        }
        $script = trim((string) $snapshot['rendered_script']);
        if ($script === '' || !str_starts_with($script, '<script')) {
            return;
        }

        $this->rendered_script = $script;
        $this->is_legacy_snapshot = true;
        $short_hash = substr($snapshot['sha256'], 0, 8);
        $this->comment_label = 'Agency Schema Ops legacy v' . (int) $snapshot['version'] . ' sha256:' . $short_hash;
        $this->extract_metadata_from_script($script);
    }

    /**
     * @return array{url_path: string, is_front_page: bool, taxonomies: array<int, string>, post_type: string}
     */
    private function build_request_context(): array
    {
        $req_uri = isset($_SERVER['REQUEST_URI']) ? (string) $_SERVER['REQUEST_URI'] : '/';
        $path = parse_url($req_uri, PHP_URL_PATH);
        $url_path = is_string($path) && $path !== '' ? $path : '/';

        $taxonomies = [];
        $post_type = '';

        if (is_singular()) {
            $post_id = (int) get_queried_object_id();
            $pt = get_post_type($post_id);
            if (is_string($pt)) {
                $post_type = $pt;
            }
        } elseif (is_category() || is_tag() || is_tax()) {
            $term = get_queried_object();
            if ($term instanceof WP_Term) {
                $taxonomies[] = $term->taxonomy;
            }
        }

        return [
            'url_path' => $url_path,
            'is_front_page' => is_front_page(),
            'taxonomies' => $taxonomies,
            'post_type' => $post_type,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function collect_current_payload(): array
    {
        if (is_singular()) {
            $post = get_post((int) get_queried_object_id());
            if ($post instanceof WP_Post) {
                return $this->collector->collect_post_payload($post);
            }
        }
        if (is_category() || is_tag() || is_tax()) {
            $term = get_queried_object();
            if ($term instanceof WP_Term) {
                return $this->collector->collect_term_payload($term);
            }
        }
        return $this->collector->collect_front_page_payload();
    }

    private function extract_metadata_from_script(string $script): void
    {
        if (!preg_match('/<script[^>]*>(.*)<\/script>/is', $script, $m)) {
            return;
        }
        $decoded = json_decode(trim($m[1]), true);
        if (!is_array($decoded)) {
            return;
        }
        $nodes = isset($decoded['@graph']) && is_array($decoded['@graph']) ? $decoded['@graph'] : [$decoded];
        foreach ($nodes as $node) {
            if (!is_array($node)) {
                continue;
            }
            if (isset($node['@id']) && is_string($node['@id'])) {
                $this->emitted_ids[] = $node['@id'];
            }
            if (isset($node['@type'])) {
                $types = is_array($node['@type']) ? $node['@type'] : [$node['@type']];
                foreach ($types as $t) {
                    if (is_string($t) && !in_array($t, $this->emitted_types, true)) {
                        $this->emitted_types[] = $t;
                    }
                }
            }
        }
    }

    private function resolve_current_source_id(): ?string
    {
        if (is_front_page()) {
            $front_id = (int) get_option('page_on_front');
            return $front_id > 0 ? 'wp:post:' . $front_id : 'wp:front_page';
        }
        if (is_home()) {
            $blog_id = (int) get_option('page_for_posts');
            return $blog_id > 0 ? 'wp:post:' . $blog_id : 'wp:posts_index';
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
