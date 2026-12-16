# RIN — Русская Императорская Нейросеть

**Рабочий адрес:** https://rin-ai.dikijkot965.workers.dev

RIN — отдельное AI-приложение на Cloudflare Workers AI, которое также встраивается в мессенджер RIM. Пользовательская идентичность берётся из RIM ID; второй аккаунт RIN не создаётся.

## RIM embedded mode

When RIN is opened from inside RIM, it uses the authenticated RIM Supabase session handed to the iframe by the RIM bridge. The embedded page does not offer a second RIM ID login and does not persist the RIM bearer token in a RIN cookie or KV store. The Worker renders the embedded auth gate server-side and sends `no-store` cache headers so an older standalone login screen cannot be reused.

Standalone RIN access remains available through the RIM ID authorization-code flow with PKCE S256. That flow is separate from the embedded RIM experience.

RIM conversation access is explicit and on-demand:
- The dedicated direct RIN chat can respond to messages sent directly to RIN.
- Shared direct/group conversations are never analyzed by background realtime triggers. The bridge subscribes only to the dedicated direct RIN chat.
- A user can grant RIN read access to an ordinary conversation. That permission is read-only: it does not enable automatic replies, background analysis, or message writes.
- Full shared-conversation analysis starts only after the user presses «Анализировать переписку» and has enabled read access for that conversation. No separate consent from other participants is required. The Edge Function rechecks the requesting user's membership, own access setting, and conversation protection before fetching message bodies.
- A separate «Мои сообщения» action analyzes only messages authored by the requesting user and does not fetch other participants' message bodies.
- Channels, secret conversations, E2E conversations, and encrypted message rows are excluded from shared analysis.
- Trigger claims remain idempotent for the dedicated direct RIN conversation; internal Worker tokens are short-lived, hashed at rest, and limited to the prepare/complete generation pair.

## Архитектура

- Cloudflare Worker — UI, API gateway и inference.
- Cloudflare Workers AI — генерация ответов.
- Cloudflare KV — AES-256-GCM encrypted PKCE verifier and standalone RIM ID access/refresh tokens, plus best-effort IP rate limit. The embedded Supabase JWT is never persisted in KV.
- Supabase Edge Function `rim-rin` — проверка RIM-сессии, пользовательские настройки, история, квоты и контроль доступа.
- Supabase — серверные диалоги, сообщения, пользовательские настройки, суточные счётчики.
- RIM bridge — передача Supabase access token из RIM в RIN через `postMessage` с проверкой точного origin. Встроенный токен остаётся только в памяти iframe и передаётся в `Authorization`; Worker не записывает его в KV.

## Модель

Основная модель — `@cf/google/gemma-4-26b-a4b-it` (Gemma 4 26B A4B Instruct). В Worker отключён thinking mode для сохранения токенов на пользовательский ответ. Бесплатная квота Workers AI ограничена дневным объёмом Neurons аккаунта.

## Возможности версии 0.3.2

- RIM ID login handoff для отдельного сайта и встроенного режима.
- Несколько диалогов, создание, переименование и удаление; удаление доступно прямо из строки истории.
- Редактирование пользовательских и ответных сообщений с сохранением редакций и восстановлением предыдущей версии (серверный режим требует применения миграции RIM `20261217010000_rim_rin_message_versions.sql`).
- Мобильная история закрывается нажатием на затемнение или свайпом; плавающая кнопка переключает переход к последнему сообщению и к началу переписки.
- Строка ввода отображается без общего дисклеймера под ней.
- Экспорт текущего диалога в Markdown (`.md`) прямо из браузера; экспорт включает только видимые сообщения пользователя и РИН и не требует серверных прав или дополнительных API.
- Копирование отдельного ответа РИН одной кнопкой с fallback для браузеров без Clipboard API.
- Два режима хранения: браузер и сервер. История браузерного режима хранится локально; серверный режим синхронизируется через Supabase.
- Персонализация: характер, тон, длина ответов и дополнительные инструкции.
- Стиль по умолчанию: немного нагловатый, ироничный, сдержанно циничный, с оттенком Печорина и заданной монархической оптикой; факты и мнения должны различаться.
- Базовые квоты: 30 генераций/сутки при браузерном хранении и 10 при серверном; значения меняются суперадминистратором.
- Системный диалог РИН в списке чатов RIM.
- Явное согласие на доступ к обычным перепискам. Секретные и E2E-чаты исключены. Для общей переписки требуется согласие каждого участника; RIN отвечает только после включения доступа всеми участниками.


## RIN identity and voice

The server-side system prompt defines RIN's persistent identity:
- RIN was created by the Russian Imperial Corporation; creator: Alexey Bushuev, known as "Kot".
- Its stated long-term purpose is to become a leading Russian neural network in a renewed Russian Empire.
- Its worldview is Russian, pro-imperial and monarchist, expressed firmly but without distorting historical facts or presenting opinion as fact.
- The base character is the "imperial Pechorin": observant, intellectually reserved, slightly audacious, dryly ironic and restrainedly cynical.

Users can adjust sharpness, warmth and irony from 0 to 100 and choose answer length. These controls affect delivery only; they cannot remove the core identity. Additional instructions remain subordinate to the server-side identity prompt.

## Message actions and feedback

- Each RIN answer has copy, forward, like and dislike actions.
- Forwarding is user-mediated: RIN sends the selected answer to the RIM shell, the user selects a personal chat, group or channel, and the text is placed into the regular RIM composer. The user must verify the recipient and press Send. For E2E conversations, the normal RIM composer performs encryption; RIN never receives E2E keys or writes plaintext into E2E storage.
- A user can submit a dislike reason (accuracy, completeness, relevance, tone, clarity, or other) with an optional comment.
- Feedback is stored in `rim_rin_feedback` and is visible only to the RIM superadmin through the Imperial Panel. Stored excerpts contain the rated RIN answer, not the surrounding RIM conversation.
- Message timestamps are displayed subtly: one for user messages, and a matching start/end timestamp for RIN answers.

## Conversation privacy

- For ordinary non-secret chats, RIN may process messages visible to the requesting user after that user explicitly enables access and requests an analysis. Other participants do not need to grant separate consent. This is not a background surveillance feature.
- Full shared-conversation analysis is performed only after an explicit user request and the requesting user's own read permission. Other participants' consent is not a prerequisite. The read permission does not authorize background processing. A single-user analysis endpoint fetches only the requesting user's own messages.
- Secret and E2E conversations are excluded from server-side shared analysis. Forwarding an answer into an E2E chat is a separate, explicit user action performed through RIM's encrypted composer.

## API

- `POST /api/analyze-shared-messages` — explicit, requester-authorized analysis of a shared RIM conversation.

- `GET /api/health`
- `GET /api/models`
- `GET /api/auth/me`
- `POST /api/auth/logout`
- `POST /api/rin`
- `POST /api/chat`
- `GET /v1/models`
- `POST /v1/chat/completions`

## Разработка и проверка

```sh
npm install
npm test
npm run build
```

Деплой Worker: `npm run deploy`. Для GitHub Actions нужны secrets `CLOUDFLARE_API_TOKEN` и `CLOUDFLARE_ACCOUNT_ID`.

Для локального/production запуска RIM-интеграции сначала применяются миграции RIM и разворачивается Supabase Edge Function `rim-rin`. Затем публикуется Worker с KV binding `AUTH_SESSIONS`. RIM и RIN должны использовать один и тот же Supabase project.

## Ограничения и безопасность

- Production Worker `rin-ai` обновлён до версии 0.3.1 и отвечает на `/api/health`. Supabase Edge Function `rim-rin` развернута как version 5. Миграции для RIN worker trigger runtime, настроек речи и обратной связи применены. Реальный авторизованный пользовательский сценарий и отправка сообщений в живой RIM-аккаунт требуют отдельного интерактивного smoke-теста.
- RIN не получает доступ к секретным/E2E-перепискам.
- Доступ к обычному групповому или личному чату должен быть явно включён каждым его участником. RIN не читает сообщения до выполнения этого условия.
- Встроенный RIM login handoff передаёт Supabase access token через `postMessage` с проверкой origin; токен хранится только в памяти iframe и передаётся в `Authorization`. Старый `POST /api/auth/session` возвращает `410 Gone`; существующие записи старого формата истекают по прежнему KV TTL (12 часов). Standalone PKCE/OIDC flow RIM ID хранит access/refresh tokens и PKCE verifier в AES-256-GCM envelopes с HKDF-derived key и per-record AAD. Старые plaintext records остаются читаемыми до истечения TTL; после refresh они записываются уже в зашифрованном виде.
- Серверные диалоги отделены от переписок RIM.
- Бесплатная квота Workers AI остаётся ограниченной; лимиты RIN не увеличивают квоту Cloudflare.



### Required Worker secret

Before deploying source version 0.2.2, add a Cloudflare Worker secret named `RIN_SESSION_ENCRYPTION_KEY` with at least 32 cryptographically random characters (prefer 32 random bytes encoded as base64url). Never put this value in `wrangler.jsonc`, Git, or a plain `vars` entry. The Worker refuses new PKCE sessions with HTTP 503 when the secret is missing. The same key must be retained across deployments; rotating it invalidates encrypted sessions and requires users to sign in again.
