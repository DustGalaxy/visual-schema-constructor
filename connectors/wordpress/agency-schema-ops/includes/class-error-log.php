<?php
/**
 * Deduplicated 30-day build error log (requirement Ф22).
 *
 * @package AgencySchemaOps
 */

if (!defined('ABSPATH') && !defined('ASO_PHP_TESTS')) {
    exit;
}

final class ASO_Error_Log
{
    public const OPTION_KEY = 'aso_build_error_log_v1';
    public const RETENTION_SECONDS = 2592000; // 30 days
    public const MAX_ENTRIES = 200;

    /** @var callable|null */
    private $reader;
    /** @var callable|null */
    private $writer;

    public function __construct(?callable $reader = null, ?callable $writer = null)
    {
        $this->reader = $reader;
        $this->writer = $writer;
    }

    /**
     * Records a build error deduplicated by (url, node_id, field, code).
     */
    public function record(string $url, ?string $node_id, ?string $field, string $code, string $reason, ?int $now = null): void
    {
        $ts = $now ?? time();
        $entries = $this->prune($this->load(), $ts);
        $hash = hash('sha256', $url . '|' . ($node_id ?? '') . '|' . ($field ?? '') . '|' . $code);

        $entries[$hash] = [
            'url' => $url,
            'node_id' => $node_id ?? '',
            'field' => $field ?? '',
            'code' => $code,
            'reason' => $reason,
            'timestamp' => $ts,
            'updated_at' => gmdate('c', $ts),
        ];

        // Sort newest first and cap size.
        uasort($entries, static fn (array $a, array $b): int => ((int) ($b['timestamp'] ?? 0)) <=> ((int) ($a['timestamp'] ?? 0)));
        if (count($entries) > self::MAX_ENTRIES) {
            $entries = array_slice($entries, 0, self::MAX_ENTRIES, true);
        }

        $this->persist($entries);
    }

    /**
     * @return array<int, array{url: string, node_id: string, field: string, code: string, reason: string, timestamp: int, updated_at: string}>
     */
    public function list_entries(?int $now = null): array
    {
        $ts = $now ?? time();
        $entries = $this->prune($this->load(), $ts);
        return array_values($entries);
    }

    public function clear(): void
    {
        $this->persist([]);
    }

    /**
     * @param array<string, array<string, mixed>> $entries
     * @return array<string, array<string, mixed>>
     */
    private function prune(array $entries, int $now): array
    {
        $cutoff = $now - self::RETENTION_SECONDS;
        $kept = [];
        foreach ($entries as $key => $entry) {
            if (is_array($entry) && (int) ($entry['timestamp'] ?? 0) >= $cutoff) {
                $kept[$key] = $entry;
            }
        }
        return $kept;
    }

    /**
     * @return array<string, array<string, mixed>>
     */
    private function load(): array
    {
        $raw = $this->reader !== null
            ? ($this->reader)(self::OPTION_KEY, [])
            : get_option(self::OPTION_KEY, []);
        return is_array($raw) ? $raw : [];
    }

    /**
     * @param array<string, array<string, mixed>> $entries
     */
    private function persist(array $entries): void
    {
        if ($this->writer !== null) {
            ($this->writer)(self::OPTION_KEY, $entries);
            return;
        }
        update_option(self::OPTION_KEY, $entries, false);
    }
}
