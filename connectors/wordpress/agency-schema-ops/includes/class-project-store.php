<?php
/**
 * Versioned project storage for .schemaops.json (keeps last 10 versions, strips preview vars).
 * Requirements: Ф1, Ф3, Ф4, Ф5.
 *
 * @package AgencySchemaOps
 */

if (!defined('ABSPATH') && !defined('ASO_PHP_TESTS')) {
    exit;
}

final class ASO_Project_Store
{
    public const OPTION_VERSIONS = 'aso_project_versions_v1';
    public const OPTION_ACTIVE_ID = 'aso_active_project_version';
    public const MAX_VERSIONS = 10;

    /** @var callable|null */
    private $reader;
    /** @var callable|null */
    private $writer;

    /**
     * Optional injectable getter/setter for standalone PHP unit tests without WordPress.
     */
    public function __construct(?callable $reader = null, ?callable $writer = null)
    {
        $this->reader = $reader;
        $this->writer = $writer;
    }

    /**
     * Validates a .schemaops.json envelope or raw project object and strips preview variables
     * (keeping only `global.*` and `site.url`).
     *
     * @param string|array<string, mixed> $input
     * @return array{ok: bool, error?: string, project?: array<string, mixed>}
     */
    public static function validate_and_sanitize(string|array $input): array
    {
        if (is_string($input)) {
            $decoded = json_decode($input, true);
            if (json_last_error() !== JSON_ERROR_NONE || !is_array($decoded)) {
                return ['ok' => false, 'error' => 'Некорректный JSON файла проекта: ' . json_last_error_msg()];
            }
        } else {
            $decoded = $input;
        }

        if (isset($decoded['format']) || isset($decoded['format_version'])) {
            if (($decoded['format'] ?? '') !== 'agency-schema-ops-project' || (int) ($decoded['format_version'] ?? 0) !== 1) {
                return ['ok' => false, 'error' => 'Неподдерживаемый формат файла (ожидается agency-schema-ops-project v1).'];
            }
            if (!isset($decoded['project']) || !is_array($decoded['project'])) {
                return ['ok' => false, 'error' => 'Отсутствует объект project в файле проекта.'];
            }
            $project = $decoded['project'];
        } else {
            $project = $decoded;
        }

        if (!self::is_valid_graph_doc($project['globalDoc'] ?? null)) {
            return ['ok' => false, 'error' => 'Поле globalDoc должно быть валидным GraphDocument с массивом nodes.'];
        }
        if (isset($project['overrideDoc']) && !self::is_valid_graph_doc($project['overrideDoc'])) {
            return ['ok' => false, 'error' => 'Поле overrideDoc должно быть валидным GraphDocument с массивом nodes.'];
        }
        if (!isset($project['templates']) || !is_array($project['templates']) || empty($project['templates'])) {
            return ['ok' => false, 'error' => 'Проект должен содержать хотя бы один шаблон в templates.'];
        }

        $clean_templates = [];
        foreach ($project['templates'] as $tpl) {
            if (
                !is_array($tpl)
                || !isset($tpl['id'], $tpl['name'])
                || !is_string($tpl['id'])
                || trim($tpl['id']) === ''
                || !is_string($tpl['name'])
                || trim($tpl['name']) === ''
                || !self::is_valid_graph_doc($tpl['doc'] ?? null)
            ) {
                return ['ok' => false, 'error' => 'Один из шаблонов в templates имеет некорректную структуру.'];
            }
            $clean_templates[] = [
                'id' => $tpl['id'],
                'name' => $tpl['name'],
                'matchRule' => isset($tpl['matchRule']) && is_string($tpl['matchRule']) ? trim($tpl['matchRule']) : '',
                'doc' => $tpl['doc'],
            ];
        }

        $raw_vars = isset($project['variables']) && is_array($project['variables']) ? $project['variables'] : [];
        $sanitized_vars = self::strip_runtime_preview_variables($raw_vars);

        return [
            'ok' => true,
            'project' => [
                'id' => isset($project['id']) && is_string($project['id']) ? $project['id'] : 'proj_local',
                'name' => isset($project['name']) && is_string($project['name']) ? $project['name'] : 'Проект',
                'allowed_host' => isset($project['allowed_host']) && is_string($project['allowed_host']) ? strtolower(trim($project['allowed_host'])) : '',
                'globalDoc' => $project['globalDoc'],
                'templates' => $clean_templates,
                'overrideDoc' => isset($project['overrideDoc']) && is_array($project['overrideDoc'])
                    ? $project['overrideDoc']
                    : ['ir_version' => 1, 'nodes' => []],
                'variables' => $sanitized_vars,
            ],
        ];
    }

    /**
     * Requirement Ф5: keeps ONLY `global.*` and `site.url` variables;
     * drops preview values for `wp.*`, `wc.*`, `acf.*`, `page.*`.
     *
     * @param array<string, mixed> $vars
     * @return array<string, mixed>
     */
    public static function strip_runtime_preview_variables(array $vars): array
    {
        $kept = [];
        foreach ($vars as $key => $val) {
            $k = (string) $key;
            if ($k === 'site.url' || $k === 'global' || str_starts_with($k, 'global.')) {
                $kept[$k] = $val;
            }
        }
        return $kept;
    }

    /**
     * @param string|array<string, mixed> $input
     * @return array{ok: bool, error?: string, version?: int, sha256?: string}
     */
    public function save_project(string|array $input, string $source = 'upload'): array
    {
        $validation = self::validate_and_sanitize($input);
        if (!$validation['ok'] || !isset($validation['project'])) {
            return ['ok' => false, 'error' => $validation['error'] ?? 'Некорректный проект.'];
        }

        $project = $validation['project'];
        $versions = $this->load_versions();
        $next_version = 1;
        foreach ($versions as $v) {
            $num = (int) ($v['version'] ?? 0);
            if ($num >= $next_version) {
                $next_version = $num + 1;
            }
        }

        $encoded = (string) json_encode($project, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        $entry = [
            'version' => $next_version,
            'sha256' => hash('sha256', $encoded),
            'source' => $source,
            'created_at' => gmdate('c'),
            'project' => $project,
        ];

        array_unshift($versions, $entry);
        if (count($versions) > self::MAX_VERSIONS) {
            $versions = array_slice($versions, 0, self::MAX_VERSIONS);
        }

        $this->persist_versions($versions);
        $this->persist_active_version($next_version);

        return [
            'ok' => true,
            'version' => $next_version,
            'sha256' => $entry['sha256'],
        ];
    }

    /**
     * @return array<string, mixed>|null
     */
    public function get_active_project(): ?array
    {
        $entry = $this->get_active_entry();
        return isset($entry['project']) && is_array($entry['project']) ? $entry['project'] : null;
    }

    /**
     * @return array<string, mixed>|null
     */
    public function get_active_entry(): ?array
    {
        $versions = $this->load_versions();
        if (empty($versions)) {
            return null;
        }
        $active_version = $this->load_active_version();
        if ($active_version !== null) {
            foreach ($versions as $v) {
                if ((int) ($v['version'] ?? 0) === $active_version) {
                    return $v;
                }
            }
        }
        return $versions[0];
    }

    /**
     * @return array<int, array{version: int, sha256: string, source: string, created_at: string, name: string, templates_count: int, active: bool}>
     */
    public function list_versions(): array
    {
        $versions = $this->load_versions();
        $active = $this->load_active_version();
        $out = [];
        foreach ($versions as $v) {
            $ver_num = (int) ($v['version'] ?? 0);
            $proj = isset($v['project']) && is_array($v['project']) ? $v['project'] : [];
            $tpls = isset($proj['templates']) && is_array($proj['templates']) ? $proj['templates'] : [];
            $out[] = [
                'version' => $ver_num,
                'sha256' => (string) ($v['sha256'] ?? ''),
                'source' => (string) ($v['source'] ?? 'upload'),
                'created_at' => (string) ($v['created_at'] ?? ''),
                'name' => (string) ($proj['name'] ?? 'Проект'),
                'templates_count' => count($tpls),
                'active' => $active !== null ? ($ver_num === $active) : ($ver_num === (int) ($versions[0]['version'] ?? 0)),
            ];
        }
        return $out;
    }

    public function rollback(int $version): bool
    {
        $versions = $this->load_versions();
        foreach ($versions as $v) {
            if ((int) ($v['version'] ?? 0) === $version) {
                $this->persist_active_version($version);
                return true;
            }
        }
        return false;
    }

    private static function is_valid_graph_doc(mixed $doc): bool
    {
        return is_array($doc) && isset($doc['nodes']) && is_array($doc['nodes']);
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    private function load_versions(): array
    {
        $raw = $this->reader !== null
            ? ($this->reader)(self::OPTION_VERSIONS, [])
            : get_option(self::OPTION_VERSIONS, []);
        return is_array($raw) ? array_values($raw) : [];
    }

    /**
     * @param array<int, array<string, mixed>> $versions
     */
    private function persist_versions(array $versions): void
    {
        if ($this->writer !== null) {
            ($this->writer)(self::OPTION_VERSIONS, $versions);
            return;
        }
        update_option(self::OPTION_VERSIONS, $versions, false);
    }

    private function load_active_version(): ?int
    {
        $raw = $this->reader !== null
            ? ($this->reader)(self::OPTION_ACTIVE_ID, null)
            : get_option(self::OPTION_ACTIVE_ID, null);
        return is_numeric($raw) ? (int) $raw : null;
    }

    private function persist_active_version(int $version): void
    {
        if ($this->writer !== null) {
            ($this->writer)(self::OPTION_ACTIVE_ID, $version);
            return;
        }
        update_option(self::OPTION_ACTIVE_ID, $version, false);
    }
}
