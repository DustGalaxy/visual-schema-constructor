# Agency Schema Ops — Standalone (без API-сервера)

Полностью автономная браузерная версия конструктора JSON-LD разметки (`Global → Template → URL Override`) на базе Rust/WASM. Не требует бэкенда, базы данных или установки для конечных пользователей.

## Как выложить ссылку для не-разработчиков

### Вариант 1: Мгновенно за 10 секунд (Drag-and-Drop, без CI)
1. Соберите папку `dist/` (или возьмите уже собранную):
   ```powershell
   cd apps/web-standalone
   npm ci
   npm run build
   ```
2. Перетащите папку `apps/web-standalone/dist/` в:
   - **Netlify Drop** (`https://app.netlify.com/drop`), или
   - **Cloudflare Pages → Direct Upload**.
3. Сразу получите публичную HTTPS-ссылку — её можно отправлять клиентам и коллегам.

### Вариант 2: Автодеплой через GitHub Pages
1. Запушьте ветку `standalone-local` в репозиторий на GitHub.
2. Откройте **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Воркфлоу [`.github/workflows/deploy-standalone-pages.yml`](../../.github/workflows/deploy-standalone-pages.yml) автоматически прогонит тесты, соберёт `dist/` (готовый `.wasm` уже лежит в `src/wasm/pkg/`) и опубликует сайт.

### Вариант 3: Cloudflare Pages (из Git)
- **Branch:** `standalone-local`
- **Root directory:** `apps/web-standalone`
- **Build command:** `npm run build`
- **Build output directory:** `dist`
- Заголовки кэширования и `Content-Type: application/wasm` подтянутся автоматически из `public/_headers`.

## Как работать пользователю
- **Автосохранение:** проекты, слои, шаблоны, переменные и история релизов (`LKG`) хранятся локально в браузере (`localStorage`).
- **Перенос проекта:** кнопки **«Файл»** и **«Открыть»** сохраняют и загружают весь проект одним файлом `.schemaops.json` (без секретов).
- **Ручная выгрузка:** кнопки **Copy** (`<script>`), **.html** и **«Сохранить релиз»**.
- **Опциональный Push в WordPress:** во вкладке **«Релизы & LKG» → «Push в WordPress (опционально)»** доступны два режима:
  - **Через плагин (HMAC):** Webhook URL + HMAC Secret (подпись HMAC-SHA256 считается прямо в браузере).
  - **Без плагина (REST):** Site URL + логин WP + Application Password (обновляет блок `<!-- agency-schema-ops:start/end -->` в записи).
  - Все введённые данные доступа живут **только в памяти вкладки до 15 минут** и никогда не сохраняются в браузер или `.schemaops.json`.
