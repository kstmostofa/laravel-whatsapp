# Changelog

All notable changes to `kstmostofa/laravel-whatsapp` are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.3.2] - 2026-12-30

Group events: know who joined or left a group, and who added or removed
them.

### Upgrading
- Run `composer update`, then restart the sidecar (`whatsapp:sidecar:stop`,
  then `whatsapp:sidecar:start`) and `whatsapp:web:listen` to get the group
  events.
- If you set `web.events` yourself in a published config, the four new
  entries are merged in for you.
- No migrations and no view changes.

### Added
- Group events from the Web sidecar: `Events\Web\GroupJoined`,
  `Events\Web\GroupLeft`, `Events\Web\GroupAdminChanged` and
  `Events\Web\GroupUpdated`. A join says who was added and by whom
  (`participants()`, `addedBy()`), a leave says who removed them
  (`removedBy()`). All four broadcast on the session channel.
- The sidecar now emits `group_admin_changed` (made admin, admin removed).

### Changed
- `group_join`, `group_leave` and `group_update` on the sidecar event stream
  now have a fixed body with plain string IDs. Before, they were the raw
  whatsapp-web.js object, where `id` was an object and `recipientIds` could
  hold objects.
- The chat screen's Livewire component is split into smaller traits. Same
  component name, route and UI. Contributed by
  [django23](https://github.com/django23).

## [1.3.1] - 2026-11-25

Fixes for the admin UI: buttons that did nothing when clicked, chat
scrolling and the chat header name. Contributed by
[django23](https://github.com/django23).

### Upgrading
- Run `composer update`. The sidecar and `whatsapp:web:listen` don't need a
  restart.
- If you published the package views (`laravel-whatsapp-views`), re-publish
  them with `--force` or copy the fixes into your versions. Published copies
  keep working, but they keep the bugs below.
- No migrations, no config changes and no sidecar changes.

### Fixed
- **Edit message** in the chat screen and **Manage**, **Leave**, **Make admin**,
  **Remove admin** and **Remove from group** on the groups screen did nothing
  when clicked. Their arguments used `@js()` inside Flux component attributes,
  where Blade leaves it as text, so Livewire threw a syntax error.
- Opening a chat from the list showed the oldest loaded messages instead of
  the newest, and sending a message didn't scroll down to it.
- Searching the chat list replaced the open chat's name in the header with
  its raw ID when the search hid that chat.

## [1.3.0] - 2026-11-25

New Web backend features: contact cards, mentions, and chat, contact and
group admin actions. The sidecar moves to whatsapp-web.js 1.34.8, and the
PHP code now declares `strict_types` and passes PHPStan at level 8.
Contributed by [django23](https://github.com/django23).

### Upgrading
- Run `composer update`, then re-run `php artisan whatsapp:sidecar:install`
  and restart the sidecar. If you run a published copy of the sidecar,
  re-publish it with `--force`.
- If you extend `MessageRouter` and override `sendText()` or
  `resolveBackend()`, widen the backend parameter from `?string` to
  `Backend|string|null`. PHP rejects the narrower override.
- No migrations and no config changes.

### Added
- **Web contact cards**: `WhatsApp::web($id)->messages()->sendContacts($to, $contactIds)`
  sends one or more vCards. Received messages carry a `vCards` field.
- **Web mentions**: `sendText()`, `reply()` and the captions of `sendImage()`,
  `sendVideo()` and `sendDocument()` on `WhatsApp::web($id)->messages()`
  take `options: ['mentions' => [...], 'groupMentions' => [...]]` to tag users
  and groups. Received messages carry `mentionedIds` and `groupMentions`.
- **Mute chats** on the Web backend: `WhatsApp::web('main')->muteChat($chatId, $until)`
  (forever when `$until` is null) and `unmuteChat($chatId)`.
- **Block contacts** on the Web backend: `contacts()->block($contactId)` and
  `contacts()->unblock($contactId)`.
- **Set the profile About text** on the Web backend:
  `WhatsApp::web('main')->setAbout($text)`. Named `setAbout` because
  `status()` already posts to Status / Stories.
- **Group settings** on the Web backend: `groups()->restrictMessagesToAdmins()`,
  `openMessagesToAll()`, `restrictInfoToAdmins()` and `openInfoToAll()`.
- **Join a group by invite** on the Web backend: `groups()->join($invite)` takes
  the invite code or the full `https://chat.whatsapp.com/…` link.
- **`WhatsApp::assertRequested()`** on the fake checks calls that change
  state without sending a message, by HTTP method, sidecar path and
  optionally the JSON body.
- `Backend`, `Direction` and `WebhookStatus` enums. `WhatsApp::send()`,
  `MessageRouter::sendText()` and `resolveBackend()` accept
  `Backend::Cloud` / `Backend::Web` as well as the strings.

### Changed
- The sidecar now pins whatsapp-web.js to exactly `1.34.8` (was `^1.23.0`,
  locked at 1.34.7). Its fixes for current WhatsApp Web include the
  `id._serialized` to `id.$1` rename, duplicate `ready` events on page
  re-injection, large media downloads and block / unblock. An exact pin keeps
  `npm install` (without the lockfile) from picking up an untested release.
- Every PHP file declares `strict_types`. Config values that reach typed
  parameters are cast first, so Cloud IDs written as integers in a
  published config (`'phone_number_id' => 123456789012345`), a numeric
  webhook `app_secret` and a numeric `ui.default_session` keep working.
- The media and avatar proxies resolve their HTTP client from a
  package-owned `laravel-whatsapp.proxy-http` binding instead of
  `GuzzleHttp\Client`, so an app's own Guzzle binding no longer changes
  requests that carry the sidecar token.
- `WhatsApp::fake()` answers Web calls with `['ok' => true, 'success' => true]`,
  the shape the sidecar returns. Cloud calls still get `['success' => true]`.
- The standalone stylesheet (`dist/laravel-whatsapp.css`) is rebuilt for
  Flux 2.22.

### Removed
- The sidecar's media send patch (`media-patch.js`). whatsapp-web.js 1.34.8
  fixes the same "Data passed to getter must include an id property" error
  itself by dropping `__x_id` from the outgoing message.

### Fixed
- `whatsapp:health --json` printed invalid JSON when a value held bad UTF-8.
- Compose sent `"caption": null` for image and document sends without a
  caption. The key is now left out.

## [1.2.2] - 2026-11-01

Fixes the four Web sidecar features listed as known issues in 1.2.1. Each
was verified on a paired account against WhatsApp Web 2.3000.105x with
whatsapp-web.js 1.34.7.

### Upgrading
- Run `composer update`, then restart **both** the sidecar and
  `whatsapp:web:listen` (or their Supervisor programs). The listener needs
  the restart to pick up the new `message_edit` event mapping.
- If you run a published copy of the sidecar, re-publish it with `--force`.
- No migrations, no config changes, no new npm dependencies.

### Fixed
- **Editing messages** failed inside whatsapp-web.js. React, edit, forward,
  delete and media download now run directly against WhatsApp Web's own
  modules, skipping whatsapp-web.js's message serializer, which throws on
  current builds. Message IDs stored before 1.2.1's `_out` / `_in` suffix
  still resolve.
- **Forwarding** failed because whatsapp-web.js calls a module WhatsApp Web
  now only loads with the forward dialog. The sidecar loads it on demand.
- **Sending images, video, audio and documents** failed with "Data passed to
  getter must include an id property". whatsapp-web.js spreads WhatsApp's
  live media model into the outgoing message; the sidecar now hands it the
  plain `toJSON()` data. Status and Channel media are unchanged.
- **Media downloads** (the admin UI's media proxy) failed for images: current
  builds reject decryption without the message's mimetype.
- **Reaction events** now arrive: the reaction send itself was failing
  before, so there was nothing to report.
- **Edits made on the phone or another device** were never reported:
  whatsapp-web.js registers `'change:body change:caption'` as one
  space-separated event name, which WhatsApp Web's emitter doesn't split.
  The sidecar registers them separately (and drops duplicates).

### Changed
- Delete-for-everyone now returns `409` when WhatsApp no longer allows it
  (too old, or in "Message yourself", where WhatsApp never offers it).
  whatsapp-web.js silently deleted the message for you only instead.
- Editing a message outside WhatsApp's edit window returns `409` with a clear
  message.

### Added
- `Events\Web\MessageEdited` (`message_edit`, broadcast as
  `message.edited`). With persistence on, the stored body is updated and the
  bubble shows an "edited" label.

## [1.2.1] - 2026-11-01

### Upgrading
- Run `composer update`, then **restart the sidecar**
  (`php artisan whatsapp:sidecar:stop && php artisan whatsapp:sidecar:start`,
  or restart its Supervisor program) so the Node fixes take effect.
- If you published the sidecar (`--tag=laravel-whatsapp-sidecar`) and run
  it from that copy, publish it again with `--force` first. No new npm
  dependencies.
- No migrations and no config changes.
- Message IDs from current WhatsApp Web now carry a direction suffix
  (`…_out` / `…_in`). Rows stored before upgrading keep their old IDs, so
  acks or reactions for those older messages won't match them.

### Fixed
- The package couldn't be installed into a new Laravel 13 app: the Laravel
  13 skeleton ships Guzzle 8, but the package required Guzzle `^7.5`, so
  `composer require` failed to resolve. Guzzle 8 is now allowed alongside 7.
  CI tests Laravel 13 with both majors.
- **The admin UI was unusable in standalone CSS mode with current Flux.**
  `dist/laravel-whatsapp.css` had been compiled against the Flux release
  of May 2026 and lacked the classes Flux 2.21 renders: cards and tables
  drew black borders with no padding, and the card's border layer, missing
  `pointer-events: none`, covered its contents so buttons and inputs
  inside cards couldn't be clicked. The stylesheet is rebuilt against Flux
  2.21 and the package's current views (~40 KB gzipped). The build now
  compiles only the package's and Flux's sources, not the host app's.
  A new test fails whenever the UI renders a class the shipped stylesheet
  doesn't contain, so the next Flux change is caught in CI.
- **Live-tested against WhatsApp Web 2.3000.105x with whatsapp-web.js
  1.34.7 (the latest stable).** Fixes found pairing a real account:
  - Chat and group listing failed: `getChats()` throws `r`, and the 1.0.3
    fallback read `window.Store`, which whatsapp-web.js 1.30+ no longer
    creates. The fallback now also reads `WAWebCollections`.
  - History import failed the same way. `GET …/chats/:chatId/messages`
    now falls back to reading the in-page message store, and resolves a
    phone-number chat ID to its `@lid` key: most chats on current accounts
    are keyed by `@lid`, including "Message yourself".
  - Sessions could stay at `authenticated` forever: whatsapp-web.js never
    emitted `ready` when a step of its startup failed silently. A watchdog
    now finishes the startup 30 seconds after `authenticated` once the page
    is connected, attaching the event listeners exactly once.
  - Sends returned no message ID (`sendMessage()` resolves to `undefined`),
    so callers couldn't quote, react to, edit or delete what they sent. The
    sidecar now recovers the ID from the matching `message_create` event.
  - Message IDs were rebuilt without the direction suffix current builds
    use (`…_out`), so `getMessageById()` never found them. The full
    serialized key is used verbatim when present.
  - The contacts endpoint returned each contact several times (1367 entries
    for 672 contacts); it now returns one entry per ID, and
    `whatsapp:contacts:sync` counts unique contacts.
  - Stopping or destroying a session now emits `disconnected`, so
    `wa_sessions` no longer shows a stale status.

### Known issues
- With whatsapp-web.js 1.34.7 on current WhatsApp Web, **editing,
  forwarding and sending media fail inside whatsapp-web.js** (`r`, or
  "Data passed to getter must include an id property" for media), and
  reaction events don't arrive. Sending text, quoted replies, reacting,
  receiving messages and acks, chat and group listing, history import and
  contact sync work. These need fixes in whatsapp-web.js or further
  in-page fallbacks.

## [1.2.0] - 2026-11-01

### Upgrading
- No new migrations and no required config changes. Run `composer update`.
- If you published `config/laravel-whatsapp.php`, new nested settings are
  now filled in automatically (see Fixed). You don't need to re-publish.

### Added
- **Names instead of numbers in the UI.** With persistence on, the
  sender's own WhatsApp display name is saved to `wa_contacts` from every
  incoming message (`notifyName` on Web, the webhook's contact profile on
  Cloud). The dashboard, Webhooks log, group member list and quoted replies
  show names, preferring the name saved on the paired phone. Group messages
  in the chat now show who sent them. `Support\ContactNames` resolves names
  for your own views.
- **Interactive Cloud helpers:** `sendButtons()`, `sendList()`,
  `sendCtaUrl()`, `sendLocationRequest()`, `sendProduct()`,
  `sendProductList()` and `sendFlow()`, with WhatsApp's limits checked
  before sending.
- `InteractiveReplied::flowResponse()` / `isFlowResponse()`, and
  `WhatsApp::router()->onFlow()` for completed WhatsApp Flows.
- **Inbound router.** `WhatsApp::router()` routes incoming messages from
  both backends to handlers: `hears()` for exact text (with `|`
  alternatives) or regex (captures become arguments), `onButton()`,
  `onType()`, `fallback()`, and middleware. Handlers get an
  `IncomingMessage` with `reply()` (same chat, same number or session,
  quoting the original), `react()` and `markRead()`. Your own messages,
  status updates and, unless `allowGroups()`, group chats are ignored.
  Handler exceptions are reported instead of breaking the webhook or
  listener.
- `WhatsAppMessage::replyTo($messageId)` quotes a message, for text and
  media on both backends.
- `whatsapp:web:listen --all` subscribes to every Web session on one stream,
  including sessions started later, so one supervised process replaces one
  per session. Backed by a new sidecar `GET /events` stream.
- **Several Cloud API numbers.** Named accounts under
  `laravel-whatsapp.accounts` inherit any key they leave out from the default.
  Use them with `WhatsApp::cloud('sales')`, `WhatsAppMessage::fromAccount()`
  for notifications and bulk sends, and `$event->account()` on Cloud events
  to reply from the number a webhook arrived on. `WhatsApp::fake()` records
  named-account sends with their own phone number ID.

### Fixed
- Apps that published the config file before 1.1 never got settings added
  since: their `web` array hid the new event mappings, so messages sent from
  the phone, delete-for-everyone and reactions were silently not delivered,
  and private broadcast channels were never authorized. The package config
  is now merged recursively, so new nested keys fill in while your values
  still win.
- Incoming group messages stored the group as `from_id`. They now store the
  member who sent the message; `chat_id` is still the group.

## [1.1.0] - 2026-11-01

### Upgrading
- Requires Laravel 12 or 13 (see Removed).
- Two new migrations. If you published the package migrations, publish them
  again — existing files are left alone — and migrate:
  `php artisan vendor:publish --tag=laravel-whatsapp-migrations && php artisan migrate`.
- **Known issue, fixed in 1.2.0:** if you published the config file
  before 1.1, add `message_create`, `message_revoke` and `message_reaction`
  to `web.events` (copy them from the package config), or upgrade to 1.2.0.
  Otherwise those events are never dispatched.

### Removed
- **Laravel 11 support.** Laravel 11 stopped receiving security fixes in
  March 2026, and several framework advisories since then (including an API
  token authentication bypass) are only fixed in 12.x and 13.x. Recent
  Composer versions refuse to install the affected releases. Upgrade to
  Laravel 12 or 13 to use this version; 1.0.x keeps working on Laravel 11.

### Added
- **Reply, react and forward in the chat UI.** Every message gets a menu
  with WhatsApp's quick-reaction row, Reply (with a reply bar above the
  composer and the quote shown in the sent bubble, for text and attachments)
  and Forward (pick a chat). Reactions from everyone show as a chip under the
  bubble.
- `Events\Web\MessageReaction` for the sidecar's new `message_reaction`
  event, broadcast as `message.reaction`. With persistence on, current
  reactions are kept in `payload.reactions`, one per person.
- `messages()->forward()`, and `quotedMessageId` on Web media sends.
  Sidecar messages carry a `quoted` field with the quoted text and sender.
- **Group management.** `groups()->promoteParticipants()`,
  `demoteParticipants()`, `inviteLink()`, `revokeInvite()` and
  `setDescription()`, and a Manage panel on the Groups page with the member
  list and roles, promote / demote / remove, add by phone number, editing the
  name and description, and the invite link. Admin tools are hidden when the
  paired account isn't a group admin.
- **Media persistence.** With `WHATSAPP_MEDIA_STORE=true`, every media
  message queues a `StoreMessageMedia` job that copies the file to
  `WHATSAPP_MEDIA_DISK` (Web from the sidecar, inbound Cloud from Meta) and
  records `media_path`, `media_mime` and `media_size`. The UI's media proxy
  serves the stored copy first. `whatsapp:media:prune` deletes old copies.
  New migration adds the three columns to `wa_messages`.
- **Webhook log and replay.** With `WHATSAPP_WEBHOOK_LOG=true`, every
  verified delivery is stored in the new `wa_webhook_events` table and marked
  `processed` or `failed`. Listener failures return 200 instead of 500 while
  logging is on, since the delivery can be replayed with
  `whatsapp:webhooks:replay` or from the new **Raw events** view on the
  Webhooks page, which also shows each payload. Rows are pruned by
  `model:prune` after `WHATSAPP_WEBHOOK_LOG_RETENTION_DAYS`.
- `WebSession::downloadMedia()` and `WebClient::download()` for binary
  sidecar endpoints.
- **Live UI updates.** With `WHATSAPP_BROADCAST=true`, the conversations,
  sessions and dashboard pages subscribe to the session channel through
  Livewire's Echo support and update as events arrive. Polling drops to a
  60-second safety net (`WHATSAPP_UI_POLL_INTERVAL_BROADCASTING`). A fresh QR
  replaces the one in an open pairing modal.
- `SessionReady` and `Disconnected` now broadcast (`session.ready`,
  `session.disconnected`).
- Private session channels are authorized automatically through the
  `manage-whatsapp` Gate ability (`WHATSAPP_BROADCAST_ABILITY`).
- `WHATSAPP_UI_SCRIPTS` adds script tags to the UI layout, for loading Echo
  in standalone CSS mode.
- `Broadcasting\SessionChannel` names the per-session channel in one place.
- **Template builder in Compose.** Pick an approved template, fill one input
  per placeholder (text and media headers, body, URL buttons, copy-code
  buttons, positional and named parameters), see a live preview, and send.
  Empty fields block the send. Backed by `Templates\TemplateCatalog`, cached
  for `WHATSAPP_UI_TEMPLATES_CACHE_SECONDS` and cleared by template status
  webhooks, and `Templates\TemplateDefinition`, which builds the
  `components` payload in code too.
- **Bulk sending.** `WhatsApp::bulk($recipients, $message)` queues one
  `SendBulkMessage` job per recipient, rate limited per sender through the
  `whatsapp-bulk` limiter (configurable per backend). Recipients are
  de-duplicated, `except()` skips an opt-out list, `routeUsing()` and a
  message closure allow per-recipient content, Web sends are spaced out by a
  random delay, and `dispatchAsBatch()` returns a Laravel job batch.
  Permanent Meta errors fail without retrying.
- **History import.** `whatsapp:web:sync` and an "Import recent history"
  button on empty conversations copy recent messages from WhatsApp into
  `wa_messages`, without duplicates and without firing app events. Backed by
  `WebSession::history()` and a new sidecar endpoint.
- Sidecar messages include the `ack` level, so imported and live outbound
  messages show the right ticks.
- `CloudApiException::isPermanent()`.
- **Notification channel.** Add `'whatsapp'` to a notification's `via()` and
  return a string or a `WhatsAppMessage` from `toWhatsApp()`. Supports text,
  templates, image / video / document by URL, per-message recipient and
  backend overrides, and on-demand routing.
- **`WhatsApp::fake()`** for tests. Records every send from both backends —
  facade, `WhatsApp::send()`, the `SendMessage` job, and notifications — with
  `assertSent`, `assertSentTo`, `assertNotSent`, `assertNotSentTo`,
  `assertNothingSent`, `assertSentCount` and `assertTemplateSent`.
- `Events\MessageSent`, fired after every successful Cloud API send.
- `whatsapp:contacts:sync [session] [--all]` fills `wa_contacts` from the
  Web sidecar.
- Cloud persistence: with `WHATSAPP_PERSIST_INCOMING=true`, outbound Cloud
  sends are stored, delivery statuses update `status` and `ack` (never moving
  backwards on late webhooks), and inbound media and button replies are
  stored alongside text messages.
- New docs pages: Notifications and Testing.
- `Events\Web\MessageCreated` for the sidecar's `message_create` event, so
  messages sent from the paired phone reach Laravel. With persistence on they
  are stored as outbound and show up in the conversations UI.
- `Events\Web\MessageRevoked` for delete-for-everyone. With persistence on the
  row is kept and marked deleted, so the UI shows "This message was deleted".
- `PersistSessionState` listener that writes Web session lifecycle (status,
  pairing time, phone number, push name, disconnect reason) to `wa_sessions`.
  Controlled by `WHATSAPP_PERSIST_SESSIONS`, which defaults to the value of
  `WHATSAPP_PERSIST_INCOMING`.
- `whatsapp:sidecar:start --foreground` for Supervisor / systemd. Forwards
  SIGTERM and SIGINT to Node when `pcntl` is available.
- `WebSession::markChatSeen()` and `POST /sessions/:id/chats/:chatId/seen`.
  Opening a chat in the UI now marks it read and clears its unread badge.
- `SessionReady` now carries the paired account (`wid()`, `phone()`,
  `pushname()`).
- Sidecar messages include `mimetype`, `filename` and `hasQuotedMsg`.
- Accessors the docs already described: `MediaReceived::mimeType()`,
  `InteractiveReplied::buttonId()` / `buttonText()`,
  `MessageStatusUpdate::recipientId()` / `errors()`, `QrGenerated::qr()`, and
  `to()`, `messageId()`, `chatId()` on Web `MessageReceived`.

### Fixed
- "Edit message" only appeared for messages sent from the UI itself, not
  for outbound messages stored from WhatsApp.
- Re-saving a message from a fresh WhatsApp copy (edits, replays, history
  imports) dropped package-maintained payload keys such as the filename.
- The Groups page's Leave button built its JavaScript arguments with
  `addslashes()`, which broke on some group names.
- `WhatsApp::send()` ignored `WHATSAPP_UI_DEFAULT_SESSION` and always used
  `main` for Web sends.
- Outbound messages were stored with the sender as `chat_id`, so they landed
  in the wrong conversation.
- Sending from the UI when the sidecar returned no message ID could overwrite
  another ID-less row.
- Document bubbles always said "Document" — the filename is now kept.
- Starting a session that had disconnected or failed did nothing. It is now
  torn down and booted again.
- The admin UI no longer registers when Livewire is installed without Flux,
  where every page crashed.
- Compose with the Web backend and the Template type silently sent an empty
  text. It now shows an error.
- `whatsapp:web:listen` could hang forever on a half-open connection. The
  sidecar now sends a heartbeat every 20s and the listener reconnects after
  60s of silence. It also stops cleanly on SIGTERM / SIGINT.

### Security
- The sidecar rejects session IDs outside `A-Z a-z 0-9 _ -` (max 64). Before,
  `DELETE /sessions/:id` built a filesystem path from the raw ID.
- The sidecar logs a warning at boot when `SIDECAR_TOKEN` is empty.

### Development
- Larastan at level 6 (`composer analyse`) and Laravel Pint (`composer lint`,
  `composer format`), with `composer check` running both plus PHPUnit. A new
  Quality workflow runs them in CI along with the sidecar's Node tests, which
  CI never ran before.
- The codebase was reformatted with Pint in one formatting-only commit, listed
  in `.git-blame-ignore-revs`.

### Docs
- Corrected `whatsapp:health --json` (was `--format=json`), the `/whatsapp/status`
  page (was `/whatsapp/health`), the sidecar `/health` path and auth, the group
  create body (`name`), the status post body, SSE payload shapes, and removed
  references to a non-existent `->queue()` method.

## [1.0.3] - 2026-09-05

Resilience release for the web sidecar — both fixes are for WhatsApp Web
minifying its own internals out from under `whatsapp-web.js`.

### Fixed
- Sidecar messages no longer arrive with `id: null`. Recent (minified) WhatsApp
  Web builds don't expose `_serialized` on message keys, so the sidecar now
  rebuilds the canonical `fromMe_remote_id[_participant]` string from the key's
  own parts — chat, contact and participant IDs get the same treatment.
  `PersistIncomingMessage` also inserts (rather than upserts) messages that
  still arrive without an ID, so they can't overwrite each other's row. (#6)
- Loading chats no longer 500s with `{"error": "r"}` when WhatsApp Web's
  minified internals drift out from under `whatsapp-web.js`'s `getChats()`. The
  sidecar now falls back to reading the in-page chat store itself, so `/chats`
  and `/groups` keep serving. (#5)

### Added
- `npm test` script for the sidecar, covering the ID helpers and the chat-store
  fallback (17 tests).
- Troubleshooting entry for the `{"error": "r"}` symptom and the fallback log
  line.

## [1.0.2] - 2026-07-04

### Added
- **Auto-start persisted sessions** — paired `session-*` auth folders reconnect
  automatically when the sidecar boots, so a restart no longer leaves sessions
  dormant until each is started by hand. Opt out with
  `WHATSAPP_WEB_AUTO_START_SESSIONS=false`. (#1, thanks @huzaifaarain)

## [1.0.1] - 2026-07-04

### Added
- `web.sidecar.chrome_path` (`WHATSAPP_WEB_CHROME_PATH`, falling back to
  `PUPPETEER_EXECUTABLE_PATH`) is now actually read and forwarded to the
  sidecar, so `--skip-chromium` installs can run against a system Chrome
  instead of downloading ~600 MB of Chromium.

### Fixed
- Windows support for the sidecar lifecycle commands: `which` replaced with
  Symfony's `ExecutableFinder` (so `node`/`npm` resolve via `PATHEXT`), `rm -rf`
  replaced with a pure-PHP recursive delete.
- Windows `whatsapp:sidecar:start` no longer times out with "no PID written" —
  the PID file is seeded from `proc_get_status()` immediately instead of waiting
  for Node to finish loading `whatsapp-web.js`.

## [1.0.0] - 2026-05-23

Initial public release.

### Added
- **Cloud API backend** — pure-PHP client for Meta's WhatsApp Business Cloud API.
  Templates, media, business profile, phone-number management, webhook receiver
  with HMAC SHA-256 signature verification.
- **Web sidecar backend** — bundled ~300 LOC Node service wrapping
  `whatsapp-web.js` for the features Cloud API doesn't expose: personal-number
  QR pairing, groups, status/stories, free-form messages anytime, contact lookup.
- **Unified `WhatsApp::` facade** with `WhatsApp::send()` one-line shortcut that
  routes to the right backend based on recipient shape.
- **Bundled Livewire + Flux admin UI** at `/whatsapp` — Dashboard, Sessions+QR,
  Compose, Conversations (chat-bubble UI, lazy avatars, media previews, edit/
  delete/react, ack ticks, sound notifications, smart auto-scroll, search),
  Groups, Contacts, Webhooks log, Health/Status page. Light + dark mode.
- **Three CSS install modes** — Tailwind v4 (full theming), pre-compiled
  standalone CSS (~32 KB gz, works with any framework or none), or headless.
- **Eloquent models** `WaSession`, `WaMessage`, `WaContact` with optional
  separate DB connection (`WHATSAPP_DB_CONNECTION`) + table prefix
  (`WHATSAPP_DB_PREFIX`). Migrations honor both at migration time.
- **Queued send job** `SendMessage` with smart retry semantics (no retry on
  permanent Meta error codes like recipient-not-on-WhatsApp).
- **Broadcasting** — Web events implement `ShouldBroadcast` for live UI updates
  via Reverb / Pusher / Ably.
- **Health monitoring** — `php artisan whatsapp:health` + in-UI status page.
- **CLI lifecycle** — `whatsapp:sidecar:install / :start / :stop / :status`,
  `whatsapp:web:listen`, `whatsapp:health`.
- **VitePress documentation site** at <https://kstmostofa.github.io/laravel-whatsapp/>.

### Security
- Webhook receiver verifies Meta's `X-Hub-Signature-256` HMAC by default; fails
  closed with `503 service misconfigured` when `WHATSAPP_APP_SECRET` is unset.
- Sidecar protected by bearer-token authentication via `WHATSAPP_WEB_TOKEN`.
- Production environments without auth middleware on the UI now log a warning
  at service-provider boot.
- All Livewire components carry `#[Validate]` rules on user-bound properties;
  session IDs are regex-restricted (path traversal safe).
- Sidecar binds to `127.0.0.1` by default — explicit opt-in to expose.

### Verified
- **46 phpunit tests passing, 133 assertions** on all supported combinations.
- End-to-end on Laravel 12.60 / PHP 8.2 / sqlite + macOS Chromium.
- Test suite green on Laravel 13.11 / PHPUnit 12.5 / PHP 8.5.
- Supports Laravel 11.x / 12.x / 13.x, Livewire 3.x / 4.x.
- PHP minimum varies by Laravel version:
  - Laravel 11 / 12 → PHP 8.2+
  - Laravel 13 → PHP 8.4+ (Symfony 8 is pulled in transitively and requires 8.4)

[Unreleased]: https://github.com/kstmostofa/laravel-whatsapp/compare/v1.3.2...HEAD
[1.3.2]: https://github.com/kstmostofa/laravel-whatsapp/compare/v1.3.1...v1.3.2
[1.3.1]: https://github.com/kstmostofa/laravel-whatsapp/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/kstmostofa/laravel-whatsapp/compare/v1.2.2...v1.3.0
[1.2.2]: https://github.com/kstmostofa/laravel-whatsapp/compare/v1.2.1...v1.2.2
[1.2.1]: https://github.com/kstmostofa/laravel-whatsapp/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/kstmostofa/laravel-whatsapp/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/kstmostofa/laravel-whatsapp/compare/v1.0.3...v1.1.0
[1.0.3]: https://github.com/kstmostofa/laravel-whatsapp/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/kstmostofa/laravel-whatsapp/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/kstmostofa/laravel-whatsapp/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/kstmostofa/laravel-whatsapp/releases/tag/v1.0.0
