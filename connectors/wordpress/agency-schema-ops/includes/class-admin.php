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
    private ?ASO_Project_Store $project_store;
    private ?ASO_Error_Log $error_log;
    private ?ASO_Cache_Purger $purger;

    public function __construct(
        ASO_Config $config,
        ASO_Storage $storage,
        ASO_Collector $collector,
        ASO_Api_Client $client,
        ?ASO_Project_Store $project_store = null,
        ?ASO_Error_Log $error_log = null,
        ?ASO_Cache_Purger $purger = null
    ) {
        $this->config = $config;
        $this->storage = $storage;
        $this->collector = $collector;
        $this->client = $client;
        $this->project_store = $project_store;
        $this->error_log = $error_log;
        $this->purger = $purger;
    }

    public function register(): void
    {
        add_action('admin_menu', [$this, 'add_menu']);
        add_action('admin_notices', [$this, 'render_staging_notice']);
    }

    public function add_menu(): void
    {
        add_options_page(
            'Visual Schema Constructor',
            'Schema Constructor',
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
        echo '<div class="notice notice-warning"><p><strong>Visual Schema Constructor:</strong> '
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
                $notice = 'Настройки плагина сохранены.';
            } elseif ($action === 'generate_secret') {
                check_admin_referer('aso_generate_secret');
                $cfg = $this->config->get_all();
                $cfg['hmac_secret'] = bin2hex(random_bytes(32));
                $this->config->save($cfg);
                $notice = 'Сгенерирован новый HMAC-секрет.';
            } elseif ($action === 'upload_project') {
                check_admin_referer('aso_upload_project');
                if ($this->project_store === null) {
                    $notice = 'Хранилище проектов недоступно.';
                    $notice_type = 'error';
                } elseif (empty($_FILES['aso_project_file']['tmp_name'])) {
                    $notice = 'Выберите файл .schemaops.json для загрузки.';
                    $notice_type = 'error';
                } else {
                    $raw = file_get_contents((string) $_FILES['aso_project_file']['tmp_name']);
                    $saved = $this->project_store->save_project(is_string($raw) ? $raw : '', 'upload');
                    if (!$saved['ok']) {
                        $notice = 'Ошибка загрузки проекта: ' . ($saved['error'] ?? 'некорректный файл');
                        $notice_type = 'error';
                    } else {
                        $this->purger?->purge_all();
                        $notice = sprintf('Проект загружен и активирован (версия v%d).', (int) $saved['version']);
                    }
                }
            } elseif ($action === 'rollback_project') {
                check_admin_referer('aso_rollback_project');
                $version = isset($_POST['version']) ? (int) $_POST['version'] : 0;
                if ($this->project_store !== null && $this->project_store->rollback($version)) {
                    $this->purger?->purge_all();
                    $notice = sprintf('Выполнен откат проекта на версию v%d.', $version);
                } else {
                    $notice = 'Не удалось выполнить откат на указанную версию.';
                    $notice_type = 'error';
                }
            } elseif ($action === 'clear_error_log') {
                check_admin_referer('aso_clear_error_log');
                $this->error_log?->clear();
                $notice = 'Журнал ошибок сборки очищен.';
            } elseif ($action === 'delete_snapshot') {
                check_admin_referer('aso_delete_snapshot');
                $source_id = isset($_POST['source_id']) ? sanitize_text_field((string) $_POST['source_id']) : '';
                if ($source_id !== '') {
                    $this->storage->delete_by_source_id($source_id);
                    $this->purger?->purge_source($source_id);
                    $notice = sprintf('Старый снимок «%s» удалён.', $source_id);
                }
            } elseif ($action === 'delete_all_snapshots') {
                check_admin_referer('aso_delete_all_snapshots');
                $this->storage->delete_all();
                $this->purger?->purge_all();
                $notice = 'Все старые снимки удалены.';
            }
        }

        $cfg = $this->config->get_all();
        $guard = ASO_Security::check_staging_guard($this->config);
        $versions = $this->project_store !== null ? $this->project_store->list_versions() : [];
        $errors = $this->error_log !== null ? $this->error_log->list_entries() : [];
        $legacy_snapshots = $this->storage->list_all();
        $webhook_url = rest_url('schema-ops/v1/webhook');
        ?>
        <div class="wrap">
            <h1>Visual Schema Constructor <small>v<?php echo esc_html(ASO_VERSION); ?></small></h1>

            <?php if ($notice !== null): ?>
                <div class="notice notice-<?php echo esc_attr($notice_type); ?> is-dismissible">
                    <p><?php echo esc_html($notice); ?></p>
                </div>
            <?php endif; ?>

            <div class="card" style="max-width: 900px; padding: 16px; margin-top: 12px;">
                <h2 style="margin-top: 0;">Статус плагина и Webhook</h2>
                <p>
                    <strong>Домен:</strong> <code><?php echo esc_html($guard['current_host']); ?></code> &nbsp;|&nbsp;
                    <strong>Окружение:</strong> <code><?php echo esc_html($guard['env_type']); ?></code> &nbsp;|&nbsp;
                    <strong>Статус:</strong>
                    <?php if ($guard['ok']): ?>
                        <span style="color: #059669; font-weight: 600;">Активен</span>
                    <?php else: ?>
                        <span style="color: #dc2626; font-weight: 600;">На паузе — <?php echo esc_html($guard['reason']); ?></span>
                    <?php endif; ?>
                </p>
                <p><strong>Webhook URL:</strong> <code><?php echo esc_html($webhook_url); ?></code></p>
            </div>

            <div class="card" style="max-width: 900px; padding: 16px; margin-top: 16px;">
                <h2 style="margin-top: 0;">Проект и шаблоны (.schemaops.json)</h2>
                <form method="post" enctype="multipart/form-data" style="margin-bottom: 12px;">
                    <?php wp_nonce_field('aso_upload_project'); ?>
                    <input type="hidden" name="aso_action" value="upload_project" />
                    <input type="file" name="aso_project_file" accept=".json,application/json" required />
                    <?php submit_button('Загрузить проект', 'primary', 'submit', false); ?>
                </form>

                <?php if (!empty($versions)): ?>
                    <table class="widefat striped">
                        <thead>
                            <tr>
                                <th>Версия</th>
                                <th>Проект</th>
                                <th>Шаблонов</th>
                                <th>Источник</th>
                                <th>Дата</th>
                                <th>SHA-256</th>
                                <th>Действие</th>
                            </tr>
                        </thead>
                        <tbody>
                            <?php foreach ($versions as $v): ?>
                                <tr>
                                    <td><strong>v<?php echo (int) $v['version']; ?></strong><?php if ($v['active']): ?> <span style="color:#059669;">(активна)</span><?php endif; ?></td>
                                    <td><?php echo esc_html($v['name']); ?></td>
                                    <td><?php echo (int) $v['templates_count']; ?></td>
                                    <td><?php echo esc_html($v['source']); ?></td>
                                    <td><?php echo esc_html($v['created_at']); ?></td>
                                    <td><code><?php echo esc_html(substr($v['sha256'], 0, 10)); ?></code></td>
                                    <td>
                                        <?php if (!$v['active']): ?>
                                            <form method="post" style="display:inline;">
                                                <?php wp_nonce_field('aso_rollback_project'); ?>
                                                <input type="hidden" name="aso_action" value="rollback_project" />
                                                <input type="hidden" name="version" value="<?php echo (int) $v['version']; ?>" />
                                                <button type="submit" class="button button-small">Откатить</button>
                                            </form>
                                        <?php else: ?>
                                            —
                                        <?php endif; ?>
                                    </td>
                                </tr>
                            <?php endforeach; ?>
                        </tbody>
                    </table>
                <?php else: ?>
                    <p>Проект ещё не загружен.</p>
                <?php endif; ?>
            </div>

            <form method="post" style="max-width: 900px; margin-top: 16px;">
                <?php wp_nonce_field('aso_save_settings'); ?>
                <input type="hidden" name="aso_action" value="save_settings" />

                <table class="form-table" role="presentation">
                    <tr>
                        <th scope="row"><label for="aso_allowed_host">Allowed Host</label></th>
                        <td><input name="allowed_host" id="aso_allowed_host" type="text" class="regular-text code" value="<?php echo esc_attr((string) $cfg['allowed_host']); ?>" placeholder="shop.example.com" /></td>
                    </tr>
                    <tr>
                        <th scope="row"><label for="aso_hmac_secret">HMAC Secret</label></th>
                        <td>
                            <input name="hmac_secret" id="aso_hmac_secret" type="password" class="regular-text code" value="<?php echo esc_attr((string) $cfg['hmac_secret']); ?>" />
                        </td>
                    </tr>
                    <tr>
                        <th scope="row"><label for="aso_allowed_origins">Разрешённые Origin (CORS)</label></th>
                        <td>
                            <textarea name="allowed_origins" id="aso_allowed_origins" rows="3" class="large-text code" placeholder="https://dustgalaxy.github.io"><?php echo esc_textarea((string) $cfg['allowed_origins']); ?></textarea>
                            <p class="description">По одному адресу на строку. Если пусто — браузерные кросс-доменные запросы к webhook запрещены.</p>
                        </td>
                    </tr>
                    <tr>
                        <th scope="row"><label for="aso_gtin_meta_key">GTIN meta_key (резерв)</label></th>
                        <td><input name="gtin_meta_key" id="aso_gtin_meta_key" type="text" class="regular-text code" value="<?php echo esc_attr((string) $cfg['gtin_meta_key']); ?>" placeholder="_gtin" /></td>
                    </tr>
                    <tr>
                        <th scope="row"><label for="aso_brand_attribute">Атрибут бренда (резерв)</label></th>
                        <td><input name="brand_attribute" id="aso_brand_attribute" type="text" class="regular-text code" value="<?php echo esc_attr((string) $cfg['brand_attribute']); ?>" placeholder="pa_brand" /></td>
                    </tr>
                    <tr>
                        <th scope="row"><label for="aso_disabled_dedup_types">Не заменять типы (@type)</label></th>
                        <td>
                            <input name="disabled_dedup_types" id="aso_disabled_dedup_types" type="text" class="regular-text code" value="<?php echo esc_attr((string) $cfg['disabled_dedup_types']); ?>" placeholder="BreadcrumbList, Organization" />
                            <p class="description">Через запятую. Указанные типы не будут удаляться из Yoast/Rank Math/WooCommerce.</p>
                        </td>
                    </tr>
                    <tr>
                        <th scope="row">Точечная замена JSON-LD</th>
                        <td>
                            <label><input type="checkbox" name="suppress_yoast" value="1" <?php checked(!empty($cfg['suppress_yoast'])); ?> /> Yoast SEO (только совпадающие типы)</label><br />
                            <label><input type="checkbox" name="suppress_rankmath" value="1" <?php checked(!empty($cfg['suppress_rankmath'])); ?> /> Rank Math (только совпадающие типы)</label><br />
                            <label><input type="checkbox" name="suppress_wc" value="1" <?php checked(!empty($cfg['suppress_wc'])); ?> /> WooCommerce (только совпадающие типы)</label>
                        </td>
                    </tr>
                    <tr>
                        <th scope="row">Dev / Staging</th>
                        <td>
                            <label><input type="checkbox" name="allow_non_production" value="1" <?php checked(!empty($cfg['allow_non_production'])); ?> /> Разрешить webhook в non-production окружении при совпадении Allowed Host</label>
                        </td>
                    </tr>
                </table>

                <?php submit_button('Сохранить настройки'); ?>
            </form>

            <form method="post" style="max-width: 900px; margin-top: 8px;">
                <?php wp_nonce_field('aso_generate_secret'); ?>
                <input type="hidden" name="aso_action" value="generate_secret" />
                <?php submit_button('Сгенерировать новый HMAC-секрет', 'secondary', 'submit', false); ?>
            </form>

            <div class="card" style="max-width: 900px; padding: 16px; margin-top: 16px;">
                <h2 style="margin-top: 0;">Журнал ошибок сборки (30 дней)</h2>
                <?php if (!empty($errors)): ?>
                    <form method="post" style="margin-bottom: 10px;">
                        <?php wp_nonce_field('aso_clear_error_log'); ?>
                        <input type="hidden" name="aso_action" value="clear_error_log" />
                        <?php submit_button('Очистить журнал', 'secondary', 'submit', false); ?>
                    </form>
                    <table class="widefat striped">
                        <thead>
                            <tr><th>Время</th><th>URL</th><th>Узел</th><th>Поле</th><th>Код</th><th>Причина</th></tr>
                        </thead>
                        <tbody>
                            <?php foreach ($errors as $err): ?>
                                <tr>
                                    <td><?php echo esc_html((string) $err['updated_at']); ?></td>
                                    <td><code><?php echo esc_html((string) $err['url']); ?></code></td>
                                    <td><code><?php echo esc_html((string) $err['node_id']); ?></code></td>
                                    <td><code><?php echo esc_html((string) $err['field']); ?></code></td>
                                    <td><code><?php echo esc_html((string) $err['code']); ?></code></td>
                                    <td><?php echo esc_html((string) $err['reason']); ?></td>
                                </tr>
                            <?php endforeach; ?>
                        </tbody>
                    </table>
                <?php else: ?>
                    <p>Ошибок сборки нет.</p>
                <?php endif; ?>
            </div>

            <div class="card" style="max-width: 900px; padding: 16px; margin-top: 16px;">
                <h2 style="margin-top: 0;">Старые снимки (Legacy Snapshots)</h2>
                <p class="description">Используются только на страницах, для которых не подошёл ни один шаблон проекта.</p>
                <?php if (!empty($legacy_snapshots)): ?>
                    <form method="post" style="margin-bottom: 10px;">
                        <?php wp_nonce_field('aso_delete_all_snapshots'); ?>
                        <input type="hidden" name="aso_action" value="delete_all_snapshots" />
                        <?php submit_button('Удалить все старые снимки', 'delete', 'submit', false); ?>
                    </form>
                    <table class="widefat striped">
                        <thead>
                            <tr><th>Source ID</th><th>URL</th><th>Версия</th><th>Обновлён</th><th>Действие</th></tr>
                        </thead>
                        <tbody>
                            <?php foreach ($legacy_snapshots as $snap): ?>
                                <tr>
                                    <td><code><?php echo esc_html((string) $snap['source_id']); ?></code></td>
                                    <td><?php echo esc_html((string) $snap['canonical_url']); ?></td>
                                    <td>v<?php echo (int) $snap['version']; ?></td>
                                    <td><?php echo esc_html((string) $snap['updated_at']); ?></td>
                                    <td>
                                        <form method="post" style="display:inline;">
                                            <?php wp_nonce_field('aso_delete_snapshot'); ?>
                                            <input type="hidden" name="aso_action" value="delete_snapshot" />
                                            <input type="hidden" name="source_id" value="<?php echo esc_attr((string) $snap['source_id']); ?>" />
                                            <button type="submit" class="button button-small">Удалить</button>
                                        </form>
                                    </td>
                                </tr>
                            <?php endforeach; ?>
                        </tbody>
                    </table>
                <?php else: ?>
                    <p>Старых снимков нет.</p>
                <?php endif; ?>
            </div>
        </div>
        <?php
    }
}
