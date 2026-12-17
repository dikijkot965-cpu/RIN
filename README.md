# RIN — Русская Императорская Нейросеть

**Рабочий адрес:** https://rin-ai.dikijkot965.workers.dev

RIN — отдельное AI-приложение на Cloudflare Workers AI, которое также встраивается в мессенджер RIM. Пользовательская идентичность берётся из RIM ID; второй аккаунт RIN не создаётся.

## RIM embedded mode

When RIN is opened from inside RIM, it uses the authenticated RIM Supabase session handed to the iframe by the RIM bridge. The embedded page does not offer a second RIM ID login and does not persist the RIM bearer token in a RIN cookie or KV store. The Worker renders the embedded auth gate server-side and sends `no-store` cache headers so an older standalone login screen cannot be reused.

Standalone RIN access remains available through the RIM ID authorization-code flow with PKCE S256. That flow is separate from the embedded RIM experience.

RIM conversation access is explicit and on-demand:
- The dedicated direct RIN chat can respond to messages sent directly to RIN.
- Shared direct/group conversations are not processed unless the requesting user enables access for that specific chat.
- Optional background context capture can be enabled separately for up to 20 ordinary chats. While the authenticated RIM client is connected, Realtime sends message IDs to the Edge Function; the function rechecks membership, the requester's own read/background settings and E2E protection before storing plaintext context. Message bodies are never sent through the Realtime callback itself.
- Background capture stores context for up to 30 days (enforced by an hourly database cleanup job), does not call the model, does not generate replies and does not post messages. Disabling background capture or revoking access deletes that user's cached context for the chat.
- Separate consent from other participants is not required. The requesting user must explicitly enable access on their own account.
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

## Интерфейс доступа к чатам (2026-12-17)

- Управление доступом к перепискам открывается как отдельная панель с карточками чатов, поиском и фильтрами по состоянию разрешения.
- Разрешение на чтение и фоновое сохранение контекста показаны как два самостоятельных переключателя с отдельными пояснениями.
- Для каждого чата отдельно доступны анализ собственных сообщений и явный анализ всей переписки после включения чтения.
- Фоновый режим сохраняет новые сообщения в контекст, но не запускает автоматический анализ и не отправляет ответы. Он ограничен 20 обычными чатами и может быть отключён отдельно.
- Секретные и E2E-переписки по-прежнему исключены; API, RLS, consent-модель и схема базы данных не меняются.

## Возможности версии 0.3.2

- RIM ID login handoff для отдельного сайта и встроенного режима.
- Несколько диалогов, создание, переименование и удаление; удаление доступно прямо из строки истории.
- Редактирование пользовательских и ответных сообщений с сохранением редакций и восстановлением предыдущих версий. Серверные редакции используют production RPC `rim_rin_mutate_message_version`, применённый миграцией `20261217040059_rim_rin_message_versions_atomic_rpc.sql`.
- Мобильная история закрывается нажатием на затемнение или свайпом; плавающая кнопка переключает переход к последнему сообщению и к началу переписки.
- Строка ввода отображается без общего дисклеймера под ней.
- Экспорт текущего диалога в Markdown (`.md`) прямо из браузера; экспорт включает только видимые сообщения пользователя и РИН и не требует серверных прав или дополнительных API.
- Копирование отдельного ответа РИН одной кнопкой с fallback для браузеров без Clipboard API.
- Два режима хранения: браузер и сервер. История браузерного режима хранится локально; серверный режим синхронизируется через Supabase.
- Персонализация: характер, тон, длина ответов и дополнительные инструкции.
- Стиль по умолчанию: немного нагловатый, ироничный, сдержанно циничный, с оттенком Печорина и заданной монархической оптикой; факты и мнения должны различаться.
- Базовые квоты: 30 генераций/сутки при браузерном хранении и 10 при серверном; значения меняются суперадминистратором.
- Системный диалог РИН в списке чатов RIM.
- Раздельные разрешения на чтение и фоновое сохранение контекста обычных чатов. Достаточно разрешения пользователя, который подключает RIN; разрешение собеседников не требуется. Фоновое чтение не вызывает автоматический анализ или ответы.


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

- For ordinary non-secret chats, the requesting user may explicitly enable read access without requiring separate consent from other participants.
- On-demand shared-conversation analysis runs only after a separate user request. A single-user analysis endpoint fetches only messages authored by the requesting user.
- Optional background context capture is a separate per-chat setting. It stores newly arriving plaintext messages for up to 30 days while RIM is open and connected, and it does not invoke model analysis or send replies. Up to 20 chats can be connected. Turning it off or revoking access deletes the requester's cached context for that chat.
- The bridge sends only message IDs from Realtime events; the Edge Function verifies membership, consent and encryption state before fetching the message body. Secret and E2E conversations remain excluded.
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

- Production Cloudflare Worker `rin-ai` обновлён и опубликован; сохранены AI, KV и secret bindings. Supabase Edge Function `rim-rin` активна, версия 16. Миграции для серверной истории редакций и realtime-контекста применены. Полный интерактивный smoke-тест с реальным авторизованным RIM-пользователем ещё требуется.
- RIN не получает доступ к секретным/E2E-перепискам.
- Доступ к обычному групповому или личному чату включается самим пользователем для своего аккаунта. Отдельное разрешение других участников не запрашивается. Фоновый режим работает только при активном соединении RIM; после закрытия приложения новые сообщения не захватываются.
- Встроенный RIM login handoff передаёт Supabase access token через `postMessage` с проверкой origin; токен хранится только в памяти iframe и передаётся в `Authorization`. Старый `POST /api/auth/session` возвращает `410 Gone`; существующие записи старого формата истекают по прежнему KV TTL (12 часов). Standalone PKCE/OIDC flow RIM ID хранит access/refresh tokens и PKCE verifier в AES-256-GCM envelopes с HKDF-derived key и per-record AAD. Старые plaintext records остаются читаемыми до истечения TTL; после refresh они записываются уже в зашифрованном виде.
- Серверные диалоги отделены от переписок RIM.
- Бесплатная квота Workers AI остаётся ограниченной; лимиты RIN не увеличивают квоту Cloudflare.



### Required Worker secret

Before deploying source version 0.2.2, add a Cloudflare Worker secret named `RIN_SESSION_ENCRYPTION_KEY` with at least 32 cryptographically random characters (prefer 32 random bytes encoded as base64url). Never put this value in `wrangler.jsonc`, Git, or a plain `vars` entry. The Worker refuses new PKCE sessions with HTTP 503 when the secret is missing. The same key must be retained across deployments; rotating it invalidates encrypted sessions and requires users to sign in again.
