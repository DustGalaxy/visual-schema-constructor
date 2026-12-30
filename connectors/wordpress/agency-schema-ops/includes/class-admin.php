<?php

if (!defined('ABSPATH')) {
    exit;
}

final class ASO_Admin
{
    private ASO_Config $config;
    private ASO_Storage $storage;
    private ASO_Collector $collector;
    private ASO_Api_Client $client;

    public function __construct(
        ASO_Config $config,
        ASO_Storage $storage,
        ASO_Collector $collector,
        ASO_Api_Client $client
    ) {
        $this->config = $config;
        $this->storage = $storage;
        $this->collector = $collector;
        $this->client = $client;
    }

    public function register(): void
    {
        add_action('admin_menu', [$this, 'add_menu']);
        add_action('admin_notices', [$this, 'render_staging_notice']);
    }

    public function add_menu(): void
    {
        add_options_page(
            'Agency Schema Ops',
            'Agency Schema Ops',
            'manage_options',
            'agency-schema-ops',
            [$this, 'render_page']
        );
    }

    public function render_staging_notice(): void
    {
        if (!current_user_can('manage_options') || !$this->config->is_configured()) {
            return;
        }
        $guard = ASO_Security::check_staging_guard($this->config);
        if ($guard['ok']) {
            return;
        }
        echo '<div class="notice notice-warning"><p><strong>Agency Schema Ops:</strong> '
            . esc_html($guard['reason'])
            . '</p></div>';
    }

    public function render_page(): void
    {
        if (!current_user_can('manage_options')) {
            return;
        }

        $notice = null;
        $notice_type = 'success';

        if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['aso_action'])) {
            $action = sanitize_text_field((string) $_POST['aso_action']);

            if ($action === 'save_settings') {
                check_admin_referer('aso_save_settings');
                $this->config->save($_POST);
                $notice = 'Настройки коннектора сохранены.';
            } elseif ($action === 'send_discovery') {
                check_admin_referer('aso_send_discovery');
                $res = $this->client->send_discovery($this->collector->build_discovery());
                if (is_wp_error($res)) {
                    $notice = 'Ошибка Discovery: ' . $res->get_error_message();
                    $notice_type = 'error';
                } else {
                    $notice = 'Discovery успешно отправлен в Agency Schema Ops.';
                }
            } elseif ($action === 'pull_snapshots') {
                check_admin_referer('aso_pull_snapshots');
                $res = $this->client->pull_snapshots();
                if (is_wp_error($res)) {
                    $notice = 'Ошибка синхронизации: ' . $res->get_error_message();
                    $notice_type = 'error';
                } else {
                    $items = isset($res['items']) && is_array($res['items']) ? $res['items'] : [];
                    $count = 0;
                    foreach ($items as $item) {
                        if (!is_array($item)) {
                            continue;
                        }
                        $source_id = (string) ($item['source_id'] ?? '');
                        $script = (string) ($item['rendered_script'] ?? '');
                        $sha = (string) ($item['sha256'] ?? '');
                        if ($source_id !== '' && $script !== '' && $sha !== '') {
                            $safe_script = ASO_Security::sanitize_jsonld_script($script);
                            if ($safe_script === null) {
                                continue;
                            }
                            $this->storage->upsert(
                                $source_id,
                                (string) ($item['canonical_url'] ?? ''),
                                (int) ($item['version'] ?? 1),
                                $sha,
                                $safe_script
                            );
                            $count++;
                        }
                    }
                    $notice = sprintf('Синхронизировано LKG-снапшотов: %d.', $count);
                }
            } elseif ($action === 'sync_all_posts') {
                check_admin_referer('aso_sync_all_posts');
                $items = $this->collector->collect_all_public_payloads();
                $res = $this->client->ingest_items($items);
                if (is_wp_error($res)) {
                    $notice = 'Ошибка массовой синхронизации: ' . $res->get_error_message();
                    $notice_type = 'error';
                } else {
                    $url_by_source = [];
                    foreach ($items as $it) {
                        if (isset($it['source_id'], $it['canonical_url'])) {
                            $url_by_source[(string) $it['source_id']] = (string) $it['canonical_url'];
                        }
                    }
                    $results = isset($res['results']) && is_array($res['results']) ? $res['results'] : [];
                    $saved = 0;
                    foreach ($results as $item) {
                        if (!is_array($item)) {
                            continue;
                        }
                        $source_id = (string) ($item['source_id'] ?? '');
                        $script = (string) ($item['rendered_script'] ?? '');
                        $sha = (string) ($item['sha256'] ?? '');
                        if ($source_id !== '' && $script !== '' && $sha !== '') {
                            $safe_script = ASO_Security::sanitize_jsonld_script($script);
                            if ($safe_script === null) {
                                continue;
                            }
                            $this->storage->upsert(
                                $source_id,
                                $url_by_source[$source_id] ?? home_url('/'),
                                (int) ($item['version'] ?? 1),
                                $sha,
                                $safe_script
                            );
                            $saved++;
                        }
                    }
                    $notice = sprintf('Отправлено записей: %d, сохранено снапшотов в WP: %d.', count($items), $saved);
                }
            }
        }

        $cfg = $this->config->get_all();
        $guard = ASO_Security::check_staging_guard($this->config);
        $stats = $this->storage->get_stats();
        $webhook_url = rest_url('schema-ops/v1/webhook');
        ?>
        <div class="wrap">
            <h1>Agency Schema Ops Connector <small>v<?php echo esc_html(ASO_VERSION); ?></small></h1>

            <?php if ($notice !== null): ?>
                <div class="notice notice-<?php echo esc_attr($notice_type); ?> is-dismissible">
                    <p><?php echo esc_html($notice); ?></p>
                </div>
            <?php endif; ?>

            <div class="card" style="max-width: 820px; padding: 16px; margin-top: 12px;">
                <h2 style="margin-top: 0;">Статус Staging Guard и Webhook</h2>
                <p>
                    <strong>Текущий домен:</strong> <code><?php echo esc_html($guard['current_host']); ?></code> &nbsp;|&nbsp;
                    <strong>Окружение:</strong> <code><?php echo esc_html($guard['env_type']); ?></code> &nbsp;|&nbsp;
                    <strong>Статус:</strong>
                    <?php if ($guard['ok']): ?>
                        <span style="color: #059669; font-weight: 600;">Активен (Production)</span>
                    <?php else: ?>
                        <span style="color: #dc2626; font-weight: 600;">На паузе — <?php echo esc_html($guard['reason']); ?></span>
                    <?php endif; ?>
                </p>
                <p><strong>Webhook URL (для Control Plane):</strong> <code><?php echo esc_html($webhook_url); ?></code></p>
            </div>

            <form method="post" style="max-width: 820px; margin-top: 16px;">
                <?php wp_nonce_field('aso_save_settings'); ?>
                <input type="hidden" name="aso_action" value="save_settings" />

                <table class="form-table" role="presentation">
                    <tr>
                        <th scope="row"><label for="aso_api_url">API Server URL</label></th>
                        <td><input name="api_url" id="aso_api_url" type="url" class="regular-text code" value="<?php echo esc_attr((string) $cfg['api_url']); ?>" placeholder="http://127.0.0.1:8080" /></td>
                    </tr>
                    <tr>
                        <th scope="row"><label for="aso_project_id">Project ID</label></th>
                        <td><input name="project_id" id="aso_project_id" type="text" class="regular-text code" value="<?php echo esc_attr((string) $cfg['project_id']); ?>" /></td>
                    </tr>
                    <tr>
                        <th scope="row"><label for="aso_allowed_host">Allowed Host</label></th>
                        <td><input name="allowed_host" id="aso_allowed_host" type="text" class="regular-text code" value="<?php echo esc_attr((string) $cfg['allowed_host']); ?>" placeholder="shop.example.com" /></td>
                    </tr>
                    <tr>
                        <th scope="row"><label for="aso_api_key">API Key</label></th>
                        <td><input name="api_key" id="aso_api_key" type="password" class="regular-text code" value="<?php echo esc_attr((string) $cfg['api_key']); ?>" /></td>
                    </tr>
                    <tr>
                        <th scope="row"><label for="aso_hmac_secret">HMAC Secret</label></th>
                        <td><input name="hmac_secret" id="aso_hmac_secret" type="password" class="regular-text code" value="<?php echo esc_attr((string) $cfg['hmac_secret']); ?>" /></td>
                    </tr>
                    <tr>
                        <th scope="row">Подавление дублей JSON-LD</th>
                        <td>
                            <label><input type="checkbox" name="suppress_yoast" value="1" <?php checked(!empty($cfg['suppress_yoast'])); ?> /> Отключить JSON-LD от Yoast SEO</label><br />
                            <label><input type="checkbox" name="suppress_rankmath" value="1" <?php checked(!empty($cfg['suppress_rankmath'])); ?> /> Отключить JSON-LD от Rank Math</label><br />
                            <label><input type="checkbox" name="suppress_wc" value="1" <?php checked(!empty($cfg['suppress_wc'])); ?> /> Отключить стандартный JSON-LD WooCommerce</label>
                            <p class="description">Сторонняя разметка отключается только на страницах, для которых есть активный снапшот Agency Schema Ops.</p>
                        </td>
                    </tr>
                    <tr>
                        <th scope="row">Dev / Local режим</th>
                        <td>
                            <label><input type="checkbox" name="allow_non_production" value="1" <?php checked(!empty($cfg['allow_non_production'])); ?> /> Разрешить синк в non-production окружении (только при совпадении allowed_host)</label>
                        </td>
                    </tr>
                </table>

                <?php submit_button('Сохранить настройки'); ?>
            </form>

            <div style="display: flex; gap: 12px; margin-top: 12px;">
                <form method="post">
                    <?php wp_nonce_field('aso_send_discovery'); ?>
                    <input type="hidden" name="aso_action" value="send_discovery" />
                    <?php submit_button('Отправить Discovery (типы записей и поля)', 'secondary', 'submit', false); ?>
                </form>

                <form method="post">
                    <?php wp_nonce_field('aso_pull_snapshots'); ?>
                    <input type="hidden" name="aso_action" value="pull_snapshots" />
                    <?php submit_button('Синхронизировать снапшоты (Pull LKG)', 'secondary', 'submit', false); ?>
                </form>

                <form method="post">
                    <?php wp_nonce_field('aso_sync_all_posts'); ?>
                    <input type="hidden" name="aso_action" value="sync_all_posts" />
                    <?php submit_button('Синхронизировать все записи (Push to API)', 'secondary', 'submit', false); ?>
                </form>
            </div>

            <h2 style="margin-top: 24px;">Локальный кеш снапшотов (<?php echo (int) $stats['count']; ?>)</h2>
            <table class="widefat striped" style="max-width: 960px;">
                <thead>
                    <tr>
                        <th>Source ID</th>
                        <th>Canonical URL</th>
                        <th>Версия</th>
                        <th>SHA-256</th>
                        <th>Обновлено (UTC)</th>
                    </tr>
                </thead>
                <tbody>
                    <?php if (empty($stats['recent'])): ?>
                        <tr><td colspan="5">Снапшотов пока нет. Нажмите «Синхронизировать снапшоты» или сохраните запись.</td></tr>
                    <?php else: ?>
                        <?php foreach ($stats['recent'] as $row): ?>
                            <tr>
                                <td><code><?php echo esc_html((string) $row['source_id']); ?></code></td>
                                <td><?php echo esc_html((string) $row['canonical_url']); ?></td>
                                <td><strong>v<?php echo (int) $row['version']; ?></strong></td>
                                <td><code><?php echo esc_html(substr((string) $row['sha256'], 0, 12)); ?></code></td>
                                <td><?php echo esc_html((string) $row['updated_at']); ?></td>
                            </tr>
                        <?php endforeach; ?>
                    <?php endif; ?>
                </tbody>
            </table>
        </div>
        <?php
    }
}
