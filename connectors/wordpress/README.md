# Agency Schema Ops — WordPress Delivery Connector

Тонкий WordPress-плагин (`agency-schema-ops`) для zero-impact доставки скомпилированной разметки Schema.org.

## Принцип работы
1. **Zero-impact на хите**: на фронтенде плагин не обращается к внешнему API и ничего не компилирует — он лишь читает готовый `<script type="application/ld+json">` из локальной таблицы `{$wpdb->prefix}schema_ops_snapshots` по ключу `wp:post:{id}` (или `wp:term:{id}`) и выводит его в `wp_head`.
2. **Пагинация**: на страницах пагинации (`/page/2/`, `?page=2`) ищет ключ `{source_id}:paged`, чтобы не дублировать скрытые Rich-блоки (например, `FAQPage`) с 1-й страницы.
3. **Подавление дублей**: отключает стандартный вывод JSON-LD в Yoast SEO, Rank Math и WooCommerce **только на тех страницах, где есть активный снапшот Agency Schema Ops** (остальные страницы сохраняют свою разметку).
4. **Автосинхронизация**: при сохранении записи (`save_post`, `woocommerce_update_product`, `acf/save_post`, `edited_term`) отправляет публичные поля в `api-server`, получает актуальный LKG-снапшот и точечно сбрасывает кеш (WP Rocket, LiteSpeed, W3TC, SG Optimizer, WP Super Cache).
5. **Staging Guard**: блокирует любые исходящие запросы и входящие вебхуки, если `home_url()` не совпадает с `allowed_host` или `wp_get_environment_type() !== 'production'`.

## Установка и настройка
1. Скопируйте папку `connectors/wordpress/agency-schema-ops` в `wp-content/plugins/agency-schema-ops`.
2. Активируйте плагин **Agency Schema Ops Connector** в админке WordPress (при активации создаётся таблица `wp_schema_ops_snapshots`).
3. Откройте **Настройки → Agency Schema Ops**.
4. В Control Plane (вкладка **Релизы & LKG → Проект и ключи коннектора**) скопируйте и вставьте:
   - `API Server URL` (например `http://127.0.0.1:8080` или ваш прод-домен)
   - `Project ID`
   - `Allowed Host` (без `https://`, например `shop.example.com`)
   - `API Key`
   - `HMAC Secret`
5. Сохраните настройки и нажмите:
   - **Отправить Discovery** — передаст в Control Plane типы записей, таксономии и поля WP/WC/ACF.
   - **Синхронизировать снапшоты (Pull LKG)** — загрузит активные LKG-снапшоты в локальную БД.

## Протокол безопасности (HMAC-SHA256)
Все запросы между коннектором и `api-server` подписываются заголовками:
- `Authorization: Bearer <api_key>`
- `X-SchemaOps-Host: <current_host>`
- `X-SchemaOps-Timestamp: <unix_timestamp>` (окно защиты от replay: ±300 сек)
- `X-SchemaOps-Signature: <hex(hmac_sha256(hmac_secret, "{timestamp}.{raw_body}"))>`

Входящий webhook плагина: `POST /wp-json/schema-ops/v1/webhook` (поддерживает события `snapshot.upsert` и `snapshot.delete`).
