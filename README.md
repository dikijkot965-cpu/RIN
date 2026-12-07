# RIN — Русская Императорская Нейросеть

**Рабочий адрес:** https://rin-ai.dikijkot965.workers.dev

Первая самостоятельная сборка: собственный адаптивный чат, серверный API и Cloudflare Workers AI.

## Модель
Основная модель — `@cf/google/gemma-4-26b-a4b-it` (Gemma 4 26B A4B Instruct). Это MoE-модель: 26B параметров всего, 4B активных на проход, контекст до 256K, vision и function calling. Проведён реальный тест inference через API Cloudflare. Важная настройка: `chat_template_kwargs.enable_thinking=false`, иначе короткий лимит токенов может уйти на reasoning и не оставить пользовательского ответа.

Cloudflare Workers AI Free предоставляет 10 000 Neurons в сутки на аккаунт. Дневная квота ограничивает фактическое использование; это не безлимитный GPU-сервер.

## Технологии
- Cloudflare Workers + Workers AI
- Cloudflare KV для best-effort per-IP rate limit
- Vanilla HTML/CSS/JS, адаптивный чат
- Локальная история диалогов в браузере
- OpenAI-compatible базовые маршруты `/v1/models` и `/v1/chat/completions`

## Локально
`npm install` → `npm test` → `npm run dev`

## Деплой
`npm run deploy`. Для GitHub Actions добавьте secrets `CLOUDFLARE_API_TOKEN` и `CLOUDFLARE_ACCOUNT_ID`.

KV namespace в wrangler.jsonc уже создан для текущего аккаунта. При переносе проекта замените namespace ID.

## API
- `GET /api/health`
- `GET /api/models`
- `POST /api/chat`
- `GET /v1/models`
- `POST /v1/chat/completions`

## Ограничения v0.1
Нет аккаунтов, серверной синхронизации истории, файлового UI и строгого атомарного rate limiting. Публичный endpoint может расходовать бесплатную дневную квоту. Перед широким публичным запуском нужны аутентификация, более строгая защита от злоупотреблений, серверная история с изоляцией пользователей и мониторинг.

Не храните API tokens в исходниках, браузере или Git.
