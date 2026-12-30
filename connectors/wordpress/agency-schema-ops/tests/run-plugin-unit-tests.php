<?php
/**
 * Unit tests for Stage 3 WordPress plugin modules (no WordPress runtime required).
 *
 * @package AgencySchemaOps
 */

declare(strict_types=1);

/**
 * @return array{0: int, 1: int} [passed, failed]
 */
function run_plugin_unit_tests(string $plugin_dir): array
{
    require_once $plugin_dir . '/includes/class-config.php';
    require_once $plugin_dir . '/includes/class-security.php';
    require_once $plugin_dir . '/includes/class-project-store.php';
    require_once $plugin_dir . '/includes/class-template-matcher.php';
    require_once $plugin_dir . '/includes/class-error-log.php';
    require_once $plugin_dir . '/includes/class-deduplicator.php';

    $passed = 0;
    $failed = 0;

    $assert = static function (bool $cond, string $label) use (&$passed, &$failed): void {
        if ($cond) {
            echo "PASS unit: {$label}\n";
            $passed++;
        } else {
            fwrite(STDERR, "FAIL unit: {$label}\n");
            $failed++;
        }
    };

    // 1. ASO_Project_Store: validation, stripping preview vars (Ф5), 10-version cap & rollback (Ф4).
    $mem = [];
    $store = new ASO_Project_Store(
        static function (string $k, mixed $d) use (&$mem): mixed {
            return $mem[$k] ?? $d;
        },
        static function (string $k, mixed $v) use (&$mem): void {
            $mem[$k] = $v;
        }
    );

    $bad = $store->save_project('{bad json');
    $assert($bad['ok'] === false, 'Project store rejects corrupt JSON (Ф3)');

    $bad_ver = $store->save_project(['format' => 'agency-schema-ops-project', 'format_version' => 99, 'project' => []]);
    $assert($bad_ver['ok'] === false, 'Project store rejects unsupported format version (Ф3)');

    $valid_envelope = [
        'format' => 'agency-schema-ops-project',
        'format_version' => 1,
        'project' => [
            'id' => 'proj_1',
            'name' => 'Shop v1',
            'allowed_host' => 'shop.example.com',
            'globalDoc' => ['ir_version' => 1, 'nodes' => []],
            'overrideDoc' => ['ir_version' => 1, 'nodes' => []],
            'templates' => [
                ['id' => 'tpl_prod', 'name' => 'Product', 'matchRule' => 'post_type = product', 'doc' => ['ir_version' => 1, 'nodes' => []]],
            ],
            'variables' => [
                'site.url' => 'https://shop.example.com',
                'global.brand_name' => 'Acme',
                'wp.post_title' => 'Preview Title',
                'wc.price' => '999',
                'acf.faq' => [],
                'page.url' => '/preview/',
            ],
        ],
    ];

    $saved1 = $store->save_project($valid_envelope, 'webhook');
    $assert($saved1['ok'] === true && $saved1['version'] === 1, 'Project store accepts valid .schemaops.json v1 (Ф1)');

    $active = $store->get_active_project();
    $assert(
        is_array($active)
        && isset($active['variables']['global.brand_name'], $active['variables']['site.url'])
        && !isset($active['variables']['wp.post_title'])
        && !isset($active['variables']['wc.price'])
        && !isset($active['variables']['page.url']),
        'Project store strips preview wp/wc/acf/page vars and keeps global/site.url (Ф5)'
    );

    for ($i = 2; $i <= 12; $i++) {
        $valid_envelope['project']['name'] = "Shop v{$i}";
        $store->save_project($valid_envelope, 'upload');
    }
    $list = $store->list_versions();
    $assert(count($list) === 10 && $list[0]['version'] === 12 && $list[9]['version'] === 3, 'Project store retains last 10 versions (Ф4)');

    $rb_ok = $store->rollback(5);
    $assert($rb_ok === true && ($store->get_active_project()['name'] ?? '') === 'Shop v5', 'Project store rolls back to v5 (Ф4)');
    $assert($store->rollback(1) === false, 'Project store refuses rollback to evicted v1');

    // 2. ASO_Template_Matcher: priority order URL > front_page > taxonomy > post_type, tie-break by order (Ф6, Ф7).
    $templates = [
        ['id' => 't_post', 'matchRule' => 'post_type = product'],
        ['id' => 't_post_dup', 'matchRule' => 'post_type = product'],
        ['id' => 't_tax', 'matchRule' => 'taxonomy = product_cat'],
        ['id' => 't_front', 'matchRule' => 'is_front_page'],
        ['id' => 't_url', 'matchRule' => '/promo/*'],
    ];

    $assert((ASO_Template_Matcher::match($templates, ['url_path' => '/promo/sale/', 'post_type' => 'product', 'taxonomies' => ['product_cat']])['id'] ?? '') === 't_url', 'Matcher prioritizes URL over taxonomy and post_type (Ф7)');
    $assert((ASO_Template_Matcher::match($templates, ['url_path' => '/', 'is_front_page' => true, 'post_type' => 'page'])['id'] ?? '') === 't_front', 'Matcher prioritizes front page over post_type (Ф7)');
    $assert((ASO_Template_Matcher::match($templates, ['url_path' => '/cat/', 'taxonomies' => ['product_cat'], 'post_type' => 'product'])['id'] ?? '') === 't_tax', 'Matcher prioritizes taxonomy over post_type (Ф7)');
    $assert((ASO_Template_Matcher::match($templates, ['url_path' => '/item/', 'post_type' => 'product'])['id'] ?? '') === 't_post', 'Matcher breaks ties by first in list (Ф7)');

    // 3. ASO_Error_Log: deduplication and 30-day retention (Ф22).
    $log_mem = [];
    $log = new ASO_Error_Log(
        static function (string $k, mixed $d) use (&$log_mem): mixed {
            return $log_mem[$k] ?? $d;
        },
        static function (string $k, mixed $v) use (&$log_mem): void {
            $log_mem[$k] = $v;
        }
    );
    $t0 = 1700000000;
    $log->record('https://shop.example.com/p1', 'prod', 'price', 'SANITY_INVALID_PRICE', 'old reason', $t0);
    $log->record('https://shop.example.com/p1', 'prod', 'price', 'SANITY_INVALID_PRICE', 'new reason', $t0 + 60);
    $log->record('https://shop.example.com/p2', 'prod', 'price', 'SANITY_INVALID_PRICE', 'expired', $t0 - (31 * 86400));
    $entries = $log->list_entries($t0 + 120);
    $assert(count($entries) === 1 && $entries[0]['reason'] === 'new reason', 'Error log deduplicates and prunes entries older than 30 days (Ф22)');

    // 4. ASO_Deduplicator: selective removal of emitted types + @id remapping (Ф17, Ф18).
    $third_party_graph = [
        ['@id' => 'https://shop.example.com/#org-yoast', '@type' => 'Organization', 'name' => 'Yoast Org'],
        ['@id' => 'https://shop.example.com/#webpage', '@type' => 'WebPage', 'publisher' => ['@id' => 'https://shop.example.com/#org-yoast']],
        ['@id' => 'https://shop.example.com/#bc', '@type' => 'BreadcrumbList', 'itemListElement' => []],
    ];
    $filtered = ASO_Deduplicator::filter_graph_selective(
        $third_party_graph,
        ['Organization', 'BreadcrumbList'],
        ['https://shop.example.com/#organization'],
        ['BreadcrumbList']
    );
    $types_left = array_map(static fn (array $n): string => (string) $n['@type'], $filtered);
    $assert($types_left === ['WebPage', 'BreadcrumbList'], 'Deduplicator removes only emitted non-disabled types (Ф17)');
    $assert(($filtered[0]['publisher']['@id'] ?? '') === 'https://shop.example.com/#organization', 'Deduplicator remaps @id references to VSC node (Ф18)');

    // 5. ASO_Security: anti-replay (Н2) and CORS allowlist (Н3).
    $replay_mem = [];
    $r1 = ASO_Security::check_and_record_request_id(
        'req-1',
        static fn (string $k, mixed $d): mixed => $replay_mem[$k] ?? $d,
        static function (string $k, mixed $v) use (&$replay_mem): void {
            $replay_mem[$k] = $v;
        },
        $t0
    );
    $r2 = ASO_Security::check_and_record_request_id(
        'req-1',
        static fn (string $k, mixed $d): mixed => $replay_mem[$k] ?? $d,
        static function (string $k, mixed $v) use (&$replay_mem): void {
            $replay_mem[$k] = $v;
        },
        $t0 + 10
    );
    $r3 = ASO_Security::check_and_record_request_id(
        'req-1',
        static fn (string $k, mixed $d): mixed => $replay_mem[$k] ?? $d,
        static function (string $k, mixed $v) use (&$replay_mem): void {
            $replay_mem[$k] = $v;
        },
        $t0 + 601
    );
    $assert($r1 === true && $r2 === false && $r3 === true, 'Anti-replay blocks duplicate request ID within 10 min (Н2)');

    $assert(ASO_Security::resolve_allowed_cors_origin('https://dustgalaxy.github.io', ['https://dustgalaxy.github.io']) === 'https://dustgalaxy.github.io', 'CORS allowlist permits configured origin (Н3)');
    $assert(ASO_Security::resolve_allowed_cors_origin('https://evil.example', ['https://dustgalaxy.github.io']) === null, 'CORS allowlist blocks unknown origin (Н3)');
    $assert(ASO_Security::resolve_allowed_cors_origin('https://dustgalaxy.github.io', []) === null, 'CORS blocks all origins when allowlist empty (Н3)');

    $sig = ASO_Security::sign_request('secret', $t0, '{"a":1}');
    $assert(ASO_Security::verify_signature('secret', $t0, '{"a":1}', $sig, 300, $t0 + 100) === true, 'HMAC signature verifies within 300s skew (Н2)');
    $assert(ASO_Security::verify_signature('secret', $t0, '{"a":1}', $sig, 300, $t0 + 301) === false, 'HMAC signature rejects expired request (Н2)');

    return [$passed, $failed];
}
