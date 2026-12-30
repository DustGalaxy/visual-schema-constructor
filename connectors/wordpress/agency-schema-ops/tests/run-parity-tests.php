<?php
/**
 * Standalone CLI test runner for shared Rust/PHP parity fixtures and PHP unit tests.
 * Usage: php connectors/wordpress/agency-schema-ops/tests/run-parity-tests.php
 *
 * @package AgencySchemaOps
 */

declare(strict_types=1);

define('ASO_PHP_TESTS', true);

$plugin_dir = dirname(__DIR__);
require_once $plugin_dir . '/includes/class-schema-normalizer.php';
require_once $plugin_dir . '/includes/class-schema-compiler.php';
require_once $plugin_dir . '/includes/class-schema-validator.php';

function canonicalize_json(mixed $value): mixed
{
    if (!is_array($value)) {
        // Normalize integer-valued floats so JSON 199 and 199.0 compare equal where appropriate.
        if (is_float($value) && floor($value) === $value && abs($value) < 1e15) {
            return (int) $value;
        }
        return $value;
    }
    if (array_is_list($value)) {
        return array_map('canonicalize_json', $value);
    }
    ksort($value);
    foreach ($value as $k => $v) {
        $value[$k] = canonicalize_json($v);
    }
    return $value;
}

$fixtures_dir = dirname(__DIR__, 4) . '/data/parity-tests';
$files = glob($fixtures_dir . '/*.json');
if (!is_array($files) || empty($files)) {
    fwrite(STDERR, "ERROR: No parity fixtures found in {$fixtures_dir}\n");
    exit(1);
}
sort($files);

$passed = 0;
$failed = 0;

foreach ($files as $file) {
    $raw = file_get_contents($file);
    $fixture = is_string($raw) ? json_decode($raw, true) : null;
    if (!is_array($fixture)) {
        fwrite(STDERR, "FAIL: Invalid JSON fixture {$file}\n");
        $failed++;
        continue;
    }

    $name = (string) ($fixture['name'] ?? basename($file));
    $res = ASO_Schema_Validator::compile_and_validate($fixture['input']);

    $errors = [];
    if ($res['status'] !== $fixture['expected_status']) {
        $errors[] = "status mismatch: expected '{$fixture['expected_status']}', got '{$res['status']}'";
    }

    $actual_canon = json_encode(canonicalize_json($res['compiled_jsonld']), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    $expected_canon = json_encode(canonicalize_json($fixture['expected_jsonld']), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if ($actual_canon !== $expected_canon) {
        $errors[] = "jsonld mismatch:\n  expected: {$expected_canon}\n  actual:   {$actual_canon}";
    }

    $actual_codes = array_map(static fn (array $d): string => (string) ($d['code'] ?? ''), $res['diagnostics']);
    foreach (($fixture['expected_diagnostic_codes'] ?? []) as $code) {
        if (!in_array($code, $actual_codes, true)) {
            $errors[] = "missing expected diagnostic '{$code}'; got [" . implode(', ', $actual_codes) . ']';
        }
    }

    if ($res['rendered_script'] !== null) {
        $inner = preg_replace('/^<script[^>]*>\n|\n<\/script>$/', '', $res['rendered_script']) ?? $res['rendered_script'];
        if (stripos($inner, '</script') !== false || str_contains($inner, '<!--') || str_contains($inner, ']]>')) {
            $errors[] = 'rendered script leaked unescaped HTML/JS break sequence';
        }
    }

    if (empty($errors)) {
        echo "PASS parity: {$name}\n";
        $passed++;
    } else {
        fwrite(STDERR, "FAIL parity: {$name}\n  - " . implode("\n  - ", $errors) . "\n");
        $failed++;
    }
}

// Test requirement Ф10: compile_for_page drops ONLY invalid nodes and keeps valid siblings.
$partial = ASO_Schema_Validator::compile_for_page([
    'global' => [
        'ir_version' => 1,
        'nodes' => [
            [
                'id' => 'org',
                '@id' => 'https://example.com/#org',
                '@type' => 'Organization',
                'fields' => ['name' => 'Good Org'],
            ],
        ],
    ],
    'template' => [
        'ir_version' => 1,
        'nodes' => [
            [
                'id' => 'bad_prod',
                '@id' => 'https://example.com/bad/#product',
                '@type' => 'Product',
                'fields' => [
                    'name' => 'Broken Product',
                    'offers' => [
                        '@type' => 'Offer',
                        'price' => -10,
                        'priceCurrency' => 'UAH',
                    ],
                ],
            ],
        ],
    ],
    'variables' => [],
    'base_host' => 'example.com',
]);

if (
    $partial['compiled_jsonld'] !== null
    && count($partial['compiled_jsonld']['@graph']) === 1
    && $partial['emitted_types'] === ['Organization']
    && count($partial['errors']) >= 1
) {
    echo "PASS unit: compile_for_page drops invalid Product and keeps Organization (Ф10)\n";
    $passed++;
} else {
    fwrite(STDERR, "FAIL unit: compile_for_page did not drop only invalid Product\n");
    $failed++;
}

// Optional extra unit tests (loaded once Stage 3 classes exist).
$extra_tests = $plugin_dir . '/tests/run-plugin-unit-tests.php';
if (is_readable($extra_tests)) {
    require_once $extra_tests;
    [$extra_passed, $extra_failed] = run_plugin_unit_tests($plugin_dir);
    $passed += $extra_passed;
    $failed += $extra_failed;
}

echo "\nSummary: {$passed} passed, {$failed} failed\n";
exit($failed > 0 ? 1 : 0);
