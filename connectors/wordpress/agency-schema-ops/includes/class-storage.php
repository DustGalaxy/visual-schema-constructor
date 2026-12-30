<?php

if (!defined('ABSPATH')) {
    exit;
}

final class ASO_Storage
{
    public static function table_name(): string
    {
        global $wpdb;
        return $wpdb->prefix . 'schema_ops_snapshots';
    }

    public static function install(): void
    {
        global $wpdb;
        $table = self::table_name();
        $charset_collate = $wpdb->get_charset_collate();

        $sql = "CREATE TABLE {$table} (
            source_id VARCHAR(191) NOT NULL,
            canonical_url TEXT NOT NULL,
            version INT UNSIGNED NOT NULL DEFAULT 1,
            sha256 CHAR(64) NOT NULL,
            rendered_script LONGTEXT NOT NULL,
            updated_at DATETIME NOT NULL,
            PRIMARY KEY  (source_id)
        ) {$charset_collate};";

        require_once ABSPATH . 'wp-admin/includes/upgrade.php';
        dbDelta($sql);
    }

    /**
     * @return array{source_id: string, canonical_url: string, version: int, sha256: string, rendered_script: string, updated_at: string}|null
     */
    public function get_by_source_id(string $source_id): ?array
    {
        global $wpdb;
        $table = self::table_name();

        $row = $wpdb->get_row(
            $wpdb->prepare(
                "SELECT source_id, canonical_url, version, sha256, rendered_script, updated_at FROM {$table} WHERE source_id = %s LIMIT 1",
                $source_id
            ),
            ARRAY_A
        );

        if (!is_array($row)) {
            return null;
        }

        return [
            'source_id' => (string) $row['source_id'],
            'canonical_url' => (string) $row['canonical_url'],
            'version' => (int) $row['version'],
            'sha256' => (string) $row['sha256'],
            'rendered_script' => (string) $row['rendered_script'],
            'updated_at' => (string) $row['updated_at'],
        ];
    }

    public function upsert(
        string $source_id,
        string $canonical_url,
        int $version,
        string $sha256,
        string $rendered_script
    ): bool {
        global $wpdb;
        $table = self::table_name();
        $now = current_time('mysql', true);

        $result = $wpdb->query(
            $wpdb->prepare(
                "INSERT INTO {$table} (source_id, canonical_url, version, sha256, rendered_script, updated_at)
                 VALUES (%s, %s, %d, %s, %s, %s)
                 ON DUPLICATE KEY UPDATE
                    canonical_url = VALUES(canonical_url),
                    version = VALUES(version),
                    sha256 = VALUES(sha256),
                    rendered_script = VALUES(rendered_script),
                    updated_at = VALUES(updated_at)",
                $source_id,
                $canonical_url,
                max(1, $version),
                $sha256,
                $rendered_script,
                $now
            )
        );

        return $result !== false;
    }

    public function delete_by_source_id(string $source_id): bool
    {
        global $wpdb;
        $table = self::table_name();
        $deleted = $wpdb->delete($table, ['source_id' => $source_id], ['%s']);
        return $deleted !== false;
    }

    /**
     * Requirement Ф29: delete all legacy snapshots.
     */
    public function delete_all(): bool
    {
        global $wpdb;
        $table = self::table_name();
        return $wpdb->query("DELETE FROM {$table}") !== false;
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    public function list_all(int $limit = 100): array
    {
        global $wpdb;
        $table = self::table_name();
        $rows = $wpdb->get_results(
            $wpdb->prepare(
                "SELECT source_id, canonical_url, version, sha256, updated_at FROM {$table} ORDER BY updated_at DESC LIMIT %d",
                $limit
            ),
            ARRAY_A
        );
        return is_array($rows) ? $rows : [];
    }

    /**
     * @return array{count: int, recent: array<int, array<string, mixed>>}
     */
    public function get_stats(int $limit = 20): array
    {
        global $wpdb;
        $table = self::table_name();

        $count = (int) $wpdb->get_var("SELECT COUNT(*) FROM {$table}");
        $recent = $wpdb->get_results(
            $wpdb->prepare(
                "SELECT source_id, canonical_url, version, sha256, updated_at FROM {$table} ORDER BY updated_at DESC LIMIT %d",
                $limit
            ),
            ARRAY_A
        );

        return [
            'count' => $count,
            'recent' => is_array($recent) ? $recent : [],
        ];
    }
}
