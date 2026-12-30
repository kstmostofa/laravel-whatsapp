/**
 * laravel-wa sidecar
 *
 * Tiny HTTP service wrapping whatsapp-web.js. Managed by the Laravel package
 * via Artisan commands (`php artisan whatsapp:sidecar:*`). Not intended to be
 * run by hand in production.
 *
 * All endpoints expect a Bearer token matching SIDECAR_TOKEN. PHP sets this on
 * every request and the same value is shared via the laravel-wa config.
 */

const express = require('express');
const qrcode = require('qrcode');
const path = require('path');
const fs = require('fs');
const { Client, LocalAuth, MessageMedia, Location } = require('whatsapp-web.js');
const { discoverPersistedSessions, isValidSessionId } = require('./session-store');
const { normalizeWaId, serializeMessageId, serializeWid } = require('./wa-id');
const { readChatsFromStore, readMessagesFromStore } = require('./chat-store');
const { checkStuckSession, defaultCreateInfo } = require('./ready-watchdog');
const { dedupeContacts, contactCardIds } = require('./contacts');
const { sendAndCapture, bodyMatcher, contactCardMatcher } = require('./send-capture');
const { runMessageAction } = require('./page-actions');
const { ensureEditHook, editDeduper } = require('./edit-hook');
const { mentionOptions, serializeMentions } = require('./mentions');
const { unmuteDateFrom, parseInviteCode } = require('./chat-admin');
const { serializeGroupNotification } = require('./group-events');

const PORT = parseInt(process.env.PORT || '3000', 10);
const HOST = process.env.HOST || '127.0.0.1';
const TOKEN = process.env.SIDECAR_TOKEN || '';
const SESSION_DIR = process.env.SESSION_DIR || path.join(__dirname, 'sessions');
const PID_FILE = process.env.SIDECAR_PID_FILE || '';
const AUTO_START_SESSIONS = !['0', 'false', 'no', 'off'].includes(
  String(process.env.AUTO_START_SESSIONS ?? 'true').toLowerCase(),
);
// SSE comment sent on idle streams so proxies don't close them and the PHP
// listener can tell a quiet stream from a dead one.
const SSE_HEARTBEAT_MS = 20000;

// whatsapp-web.js can leave a connected session at `authenticated` without
// ever emitting `ready` (see ready-watchdog.js). Check after this long, then
// every READY_RECHECK_MS, up to READY_MAX_CHECKS times.
const READY_GRACE_MS = 30000;
const READY_RECHECK_MS = 15000;
const READY_MAX_CHECKS = 12;
const createClientInfo = defaultCreateInfo();

// Sessions in these states hold a dead client — /start should replace them.
const DEAD_STATUSES = new Set(['disconnected', 'auth_failure', 'error']);

if (!fs.existsSync(SESSION_DIR)) fs.mkdirSync(SESSION_DIR, { recursive: true });

// Write our true PID overwriting whatever the launcher captured. macOS `nohup`
// forks rather than execs, so the shell's $! is the wrapper, not us — without
// this, `whatsapp:sidecar:stop` would kill the wrapper and leave us orphaned.
if (PID_FILE) {
  try {
    fs.mkdirSync(path.dirname(PID_FILE), { recursive: true });
    fs.writeFileSync(PID_FILE, String(process.pid));
  } catch (e) {
    console.error(`[laravel-wa-sidecar] failed to write PID file ${PID_FILE}: ${e.message}`);
  }
}

/** sessionId → { client, status, qrDataUri, subscribers: Set<res> } */
const sessions = new Map();

function auth(req, res, next) {
  if (!TOKEN) return next();
  const header = req.headers.authorization || '';
  if (header !== `Bearer ${TOKEN}`) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  next();
}

function getSession(sessionId) {
  const session = sessions.get(sessionId);
  if (!session) throw Object.assign(new Error('session not found'), { http: 404 });
  return session;
}

function requireReady(session) {
  if (session.status !== 'ready') {
    throw Object.assign(new Error(`session not ready (status: ${session.status})`), { http: 409 });
  }
}

/** Subscribers to GET /events — every session's events on one stream. */
const globalSubscribers = new Set();

function broadcast(sessionId, event, data) {
  const line = `event: ${event}\ndata: ${JSON.stringify({ sessionId, ...data })}\n\n`;
  const session = sessions.get(sessionId);
  const targets = session ? [...session.subscribers, ...globalSubscribers] : [...globalSubscribers];
  for (const res of targets) {
    try { res.write(line); } catch (_) { /* subscriber gone */ }
  }
}

// Open an SSE response with a heartbeat; returns a cleanup function.
function openEventStream(req, res, hello) {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write(`event: hello\ndata: ${JSON.stringify(hello)}\n\n`);
  const heartbeat = setInterval(() => {
    try { res.write(': ping\n\n'); } catch (_) { /* subscriber gone */ }
  }, SSE_HEARTBEAT_MS);
  return () => clearInterval(heartbeat);
}

function serializeMessage(m) {
  if (!m) return null;
  const data = m._data || {};
  return {
    // Never read `m.id._serialized` directly — minified WhatsApp Web builds
    // drop that key and every message would come through with `id: null`.
    id: serializeMessageId(m.id),
    from: serializeWid(m.from),
    to: serializeWid(m.to),
    body: m.body,
    type: m.type,
    timestamp: m.timestamp,
    hasMedia: m.hasMedia,
    isForwarded: m.isForwarded,
    isStatus: m.isStatus,
    isStarred: m.isStarred,
    fromMe: m.fromMe,
    author: serializeWid(m.author),
    // The sender's WhatsApp display name, as they set it on their phone.
    notifyName: data.notifyName ?? null,
    deviceType: m.deviceType,
    mimetype: data.mimetype ?? null,
    filename: data.filename ?? null,
    hasQuotedMsg: !!m.hasQuotedMsg,
    quoted: serializeQuote(m, data),
    ack: typeof m.ack === 'number' ? m.ack : null,
    // Raw vCard text of each contact card in a `vcard` / `multi_vcard` message.
    vCards: Array.isArray(m.vCards) ? m.vCards : [],
    ...serializeMentions(m),
  };
}

// Enough of the quoted message to draw the reply preview without a lookup.
// whatsapp-web.js keeps it under `_data.quotedMsg` + `_data.quotedStanzaID`.
function serializeQuote(m, data) {
  if (!m.hasQuotedMsg || !data.quotedMsg) return null;
  const q = data.quotedMsg;
  return {
    stanzaId: data.quotedStanzaID ?? null,
    body: q.body ?? q.caption ?? null,
    type: q.type ?? null,
    from: serializeWid(data.quotedParticipant),
  };
}

function normalizeChat(c) {
  return {
    id: serializeWid(c.id),
    name: c.name ?? null,
    isGroup: !!c.isGroup,
    unreadCount: c.unreadCount ?? 0,
    timestamp: c.timestamp ?? null,
    description: c.description ?? null,
    participants: (c.participants || []).map((p) => ({
      id: serializeWid(p.id),
      isAdmin: !!p.isAdmin,
      isSuperAdmin: !!p.isSuperAdmin,
    })),
    lastMessage: c.lastMessage ? serializeMessage(c.lastMessage) : null,
  };
}

/**
 * Every chat the session can see, as one normalized shape that /chats and
 * /groups each project a subset of.
 *
 * `client.getChats()` is the richest source but also the most brittle: it
 * touches a lot of minified WhatsApp Web internals and throws unhelpful errors
 * (`Evaluation failed: r`) when WhatsApp moves them around. When it does, fall
 * back to reading the in-page chat store directly rather than failing the
 * request.
 */
async function listChats(session) {
  try {
    return (await session.client.getChats()).map(normalizeChat);
  } catch (e) {
    console.warn(`[laravel-wa-sidecar] client.getChats() failed (${e.message}); reading the in-page chat store instead`);

    return await readChatsFromStore(session.client.pupPage);
  }
}

async function bootSession(sessionId) {
  const existing = sessions.get(sessionId);
  if (existing && !DEAD_STATUSES.has(existing.status)) return existing;

  // A disconnected / failed client can't recover on its own — tear it down and
  // boot a fresh one so /start actually restarts the session. Subscribers stay
  // attached so the SSE bridge sees the new QR / ready events.
  const subscribers = existing ? existing.subscribers : new Set();
  if (existing) {
    try { await existing.client.destroy(); } catch (_) { /* already gone */ }
    sessions.delete(sessionId);
  }

  // Reuse a system Chrome/Chromium when PUPPETEER_EXECUTABLE_PATH is set
  // (e.g. installed with --skip-chromium). Falls back to Puppeteer's bundled
  // Chromium when unset.
  const executablePath = process.env.PUPPETEER_EXECUTABLE_PATH || undefined;

  const client = new Client({
    authStrategy: new LocalAuth({ clientId: sessionId, dataPath: SESSION_DIR }),
    puppeteer: {
      headless: true,
      executablePath,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    },
  });

  const session = { client, status: 'initializing', qrDataUri: null, subscribers };
  sessions.set(sessionId, session);

  client.on('qr', async (qr) => {
    session.qrDataUri = await qrcode.toDataURL(qr);
    session.status = 'qr';
    broadcast(sessionId, 'qr', { dataUri: session.qrDataUri });
  });

  client.on('authenticated', () => {
    session.status = 'authenticated';
    broadcast(sessionId, 'authenticated', {});
    watchForStuckReady(sessionId, session);
  });

  client.on('auth_failure', (msg) => {
    session.status = 'auth_failure';
    broadcast(sessionId, 'auth_failure', { message: msg });
  });

  client.on('ready', () => {
    session.status = 'ready';
    ensureEditHook(client.pupPage).catch((e) => {
      console.warn(`[laravel-wa-sidecar] ${sessionId}: could not install the edit hook (${e.message})`);
    });
    const info = client.info || {};
    broadcast(sessionId, 'ready', {
      info: {
        wid: serializeWid(info.wid),
        pushname: info.pushname ?? null,
        platform: info.platform ?? null,
      },
    });
  });

  client.on('disconnected', (reason) => {
    session.status = 'disconnected';
    broadcast(sessionId, 'disconnected', { reason });
  });

  client.on('message', (m) => broadcast(sessionId, 'message', { message: serializeMessage(m) }));
  client.on('message_create', (m) => broadcast(sessionId, 'message_create', { message: serializeMessage(m) }));
  client.on('message_ack', (m, ack) => broadcast(sessionId, 'message_ack', { id: serializeMessageId(m.id), ack }));
  client.on('message_revoke_everyone', (after, before) => broadcast(sessionId, 'message_revoke', {
    after: serializeMessage(after),
    before: serializeMessage(before),
  }));
  // Edits from any device — the phone, another linked device, or us.
  // edit-hook.js makes whatsapp-web.js actually emit these on current builds.
  const isNewEdit = editDeduper();
  client.on('message_edit', (m, newBody, prevBody) => {
    const message = serializeMessage(m);
    if (!isNewEdit(message && message.id, newBody)) return;
    broadcast(sessionId, 'message_edit', { message, body: newBody ?? null, previousBody: prevBody ?? null });
  });
  client.on('message_reaction', (r) => broadcast(sessionId, 'message_reaction', {
    messageId: serializeMessageId(r.msgId),
    emoji: r.reaction ?? '',
    senderId: serializeWid(r.senderId),
    fromMe: !!(r.id && r.id.fromMe),
    timestamp: r.timestamp ?? null,
  }));
  // Who joined / left / was made admin, and who did it — see group-events.js.
  for (const event of ['group_join', 'group_leave', 'group_admin_changed', 'group_update']) {
    client.on(event, (n) => broadcast(sessionId, event, serializeGroupNotification(n)));
  }

  // Don't await — initialize() resolves only after 'ready'. We want
  // /start to return immediately so the caller can poll for QR.
  client.initialize().catch((e) => {
    session.status = 'error';
    broadcast(sessionId, 'error', { message: e.message });
  });

  return session;
}

function watchForStuckReady(sessionId, session, checks = 0) {
  clearTimeout(session.readyTimer);
  if (checks >= READY_MAX_CHECKS) return;

  session.readyTimer = setTimeout(async () => {
    // Stopped, restarted, or ready in the meantime.
    if (sessions.get(sessionId) !== session || session.status !== 'authenticated') return;

    try {
      const result = await checkStuckSession(session, {
        createInfo: createClientInfo,
        log: (message) => console.warn(`[laravel-wa-sidecar] ${sessionId}: ${message}`),
      });
      if (result === 'not-connected') watchForStuckReady(sessionId, session, checks + 1);
    } catch (e) {
      console.warn(`[laravel-wa-sidecar] ${sessionId}: ready check failed (${e.message}); retrying`);
      watchForStuckReady(sessionId, session, checks + 1);
    }
  }, checks === 0 ? READY_GRACE_MS : READY_RECHECK_MS);
}

// sendMessage() with the message ID recovered when whatsapp-web.js doesn't
// return one (see send-capture.js).
function sendCaptured(session, to, content, options, matchBody) {
  return sendAndCapture(
    session.client,
    () => session.client.sendMessage(to, content, options),
    bodyMatcher(matchBody),
    (m) => serializeMessageId(m && m.id),
  );
}

async function autoStartPersistedSessions() {
  if (!AUTO_START_SESSIONS) return;

  for (const sessionId of discoverPersistedSessions(SESSION_DIR)) {
    try {
      await bootSession(sessionId);
      console.log(`[laravel-wa-sidecar] auto-started persisted session ${sessionId}`);
    } catch (e) {
      console.error(`[laravel-wa-sidecar] failed to auto-start persisted session ${sessionId}: ${e.message}`);
    }
  }
}

async function buildOutgoingMedia({ url, base64, mimeType, filename }) {
  if (url) return await MessageMedia.fromUrl(url, { unsafeMime: true });
  if (base64) return new MessageMedia(mimeType || 'application/octet-stream', base64, filename);
  throw Object.assign(new Error('media requires `url` or `base64`'), { http: 400 });
}

const app = express();
app.use(express.json({ limit: '50mb' }));
app.use(auth);

// Every `:id` route is a session ID, and DELETE /sessions/:id turns it into a
// filesystem path. Reject anything outside the safe charset up front.
app.param('id', (req, res, next, id) => {
  if (!isValidSessionId(id)) {
    return res.status(400).json({ error: 'invalid session id (allowed: A-Z a-z 0-9 _ -, max 64)' });
  }
  next();
});

app.get('/health', (_, res) => {
  res.json({ ok: true, sessions: sessions.size, uptime: process.uptime() });
});

app.get('/sessions', (_, res) => {
  res.json([...sessions.entries()].map(([id, s]) => ({ id, status: s.status })));
});

app.post('/sessions/:id/start', async (req, res, next) => {
  try {
    const s = await bootSession(req.params.id);
    res.json({ id: req.params.id, status: s.status, qr: s.qrDataUri });
  } catch (e) { next(e); }
});

app.post('/sessions/:id/stop', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    clearTimeout(s.readyTimer);
    try { await s.client.destroy(); } catch (_) { /* already gone */ }
    // client.destroy() emits nothing, so tell listeners ourselves.
    s.status = 'disconnected';
    broadcast(req.params.id, 'disconnected', { reason: 'STOPPED' });
    sessions.delete(req.params.id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.delete('/sessions/:id', async (req, res, next) => {
  try {
    const s = sessions.get(req.params.id);
    if (s) {
      clearTimeout(s.readyTimer);
      try { await s.client.destroy(); } catch (_) {}
      s.status = 'disconnected';
      broadcast(req.params.id, 'disconnected', { reason: 'DESTROYED' });
      sessions.delete(req.params.id);
    }
    // Also wipe persisted auth so next start triggers a fresh QR.
    const authDir = path.join(SESSION_DIR, `session-${req.params.id}`);
    if (fs.existsSync(authDir)) fs.rmSync(authDir, { recursive: true, force: true });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.get('/sessions/:id/qr', (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    res.json({ status: s.status, qr: s.qrDataUri });
  } catch (e) { next(e); }
});

app.get('/sessions/:id/status', (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    res.json({ id: req.params.id, status: s.status });
  } catch (e) { next(e); }
});

app.get('/sessions/:id/info', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    res.json({ id: req.params.id, info: s.client.info });
  } catch (e) { next(e); }
});

/**
 * Polymorphic send endpoint.
 * Body: { type: 'text'|'image'|'video'|'audio'|'document'|'sticker'|'location'|'contacts'|'reaction'|'reply', ... }
 */
app.post('/sessions/:id/messages', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    const b = req.body || {};
    const to = normalizeWaId(b.to);

    let result;
    switch (b.type) {
      case 'text':
        result = await sendCaptured(s, to, b.body ?? '', { ...(b.quotedMessageId ? { quotedMessageId: b.quotedMessageId } : {}), ...mentionOptions(b) }, b.body);
        break;

      case 'reply':
        result = await sendCaptured(s, to, b.body ?? '', { quotedMessageId: b.quotedMessageId, ...mentionOptions(b) }, b.body);
        break;

      case 'image':
      case 'video':
      case 'audio':
      case 'document':
      case 'sticker': {
        const media = await buildOutgoingMedia(b);
        const options = {
          caption: b.caption,
          sendMediaAsSticker: b.type === 'sticker',
          sendMediaAsDocument: b.type === 'document',
          sendAudioAsVoice: b.sendAudioAsVoice === true && b.type === 'audio',
          ...mentionOptions(b),
        };
        if (b.quotedMessageId) options.quotedMessageId = b.quotedMessageId;
        result = await sendCaptured(s, to, media, options, b.caption);
        break;
      }

      case 'location':
        result = await s.client.sendMessage(to, new Location(b.latitude, b.longitude, b.description));
        break;

      case 'contacts': {
        const cards = await Promise.all(contactCardIds(b).map((id) => s.client.getContactById(id)));
        result = await sendAndCapture(
          s.client,
          () => s.client.sendMessage(to, cards.length === 1 ? cards[0] : cards),
          contactCardMatcher,
          (m) => serializeMessageId(m && m.id),
        );
        break;
      }

      case 'reaction': {
        // Not through getMessageById(): its serializer breaks on current
        // WhatsApp Web. See page-actions.js.
        await runMessageAction(s.client.pupPage, 'react', b.messageId, { emoji: b.emoji ?? '' });
        result = { ok: true };
        break;
      }

      default:
        return res.status(400).json({ error: `unsupported type: ${b.type}` });
    }

    res.json(serializeMessage(result) || { ok: true });
  } catch (e) { next(e); }
});

// Download a message's media bytes (image/video/audio/document/sticker).
// Streams back with the original mime + filename so <img src=>, <audio src=>, etc. work.
app.get('/sessions/:id/messages/:messageId/media', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    const media = await runMessageAction(s.client.pupPage, 'download', req.params.messageId);
    res.set('Content-Type', media.mimetype || 'application/octet-stream');
    res.set('Cache-Control', 'private, max-age=3600');
    if (media.filename) {
      res.set('Content-Disposition', `inline; filename="${media.filename.replace(/"/g, '')}"`);
    }
    res.send(Buffer.from(media.data, 'base64'));
  } catch (e) { next(e); }
});

app.post('/sessions/:id/messages/:messageId/forward', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    const to = normalizeWaId(req.body?.to);
    if (!to) return res.status(400).json({ error: 'forward requires `to`' });
    await runMessageAction(s.client.pupPage, 'forward', req.params.messageId, { to });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.post('/sessions/:id/messages/:messageId/delete', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    await runMessageAction(s.client.pupPage, 'delete', req.params.messageId, { everyone: req.body?.forEveryone === true });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.get('/sessions/:id/chats', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    const chats = await listChats(s);
    res.json(chats.map(({ id, name, isGroup, unreadCount, timestamp, lastMessage }) => ({
      id, name, isGroup, unreadCount, timestamp, lastMessage,
    })));
  } catch (e) { next(e); }
});

// Recent message history for one chat, oldest first. Used to backfill
// wa_messages for chats that existed before the listener was running.
// `limit` is capped so one call can't pull an entire years-long chat.
const HISTORY_MAX = 500;

app.get('/sessions/:id/chats/:chatId/messages', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), HISTORY_MAX);
    let messages;
    try {
      const chat = await s.client.getChatById(req.params.chatId);
      if (!chat) return res.status(404).json({ error: 'chat not found' });
      messages = (await chat.fetchMessages({ limit })).map(serializeMessage).filter(Boolean);
    } catch (e) {
      // Same drift as getChats(): whatsapp-web.js's chat/message serializers
      // break on WhatsApp Web updates. Read the in-page store ourselves.
      console.warn(`[laravel-wa-sidecar] fetchMessages() failed (${e.message}); reading the in-page message store instead`);
      messages = await readMessagesFromStore(s.client.pupPage, req.params.chatId, limit);
    }
    res.json(messages);
  } catch (e) { next(e); }
});

// Mark a chat as read: sends read receipts and clears the unread counter.
app.post('/sessions/:id/chats/:chatId/seen', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    const ok = await s.client.sendSeen(req.params.chatId);
    res.json({ ok: ok !== false });
  } catch (e) { next(e); }
});

// Mute notifications for a chat, until a unix timestamp or forever.
// muteExpiration is -1 when muted forever, 0 when not muted.
app.post('/sessions/:id/chats/:chatId/mute', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    const until = unmuteDateFrom(req.body?.until);
    const { isMuted, muteExpiration } = await s.client.muteChat(normalizeWaId(req.params.chatId), until);
    res.json({ ok: true, isMuted, muteExpiration });
  } catch (e) { next(e); }
});

app.post('/sessions/:id/chats/:chatId/unmute', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    const { isMuted, muteExpiration } = await s.client.unmuteChat(normalizeWaId(req.params.chatId));
    res.json({ ok: true, isMuted, muteExpiration });
  } catch (e) { next(e); }
});

app.get('/sessions/:id/groups', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    const chats = await listChats(s);
    res.json(chats.filter((c) => c.isGroup).map(({ id, name, description, participants }) => ({
      id, name, description, participants,
    })));
  } catch (e) { next(e); }
});

app.post('/sessions/:id/groups', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    // `subject` is accepted as an alias — older docs used that name.
    const { participants } = req.body || {};
    const name = req.body?.name ?? req.body?.subject;
    const group = await s.client.createGroup(name, participants || []);
    res.json(group);
  } catch (e) { next(e); }
});

// Join a group through its invite. `invite` is the code or the full link.
app.post('/sessions/:id/groups/join', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    const id = await s.client.acceptInvite(parseInviteCode(req.body?.invite));
    res.json({ ok: true, id });
  } catch (e) { next(e); }
});

app.post('/sessions/:id/groups/:groupId/participants/add', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    const chat = await s.client.getChatById(req.params.groupId);
    const result = await chat.addParticipants(req.body.participants || []);
    res.json(result);
  } catch (e) { next(e); }
});

app.post('/sessions/:id/groups/:groupId/participants/remove', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    const chat = await s.client.getChatById(req.params.groupId);
    const result = await chat.removeParticipants(req.body.participants || []);
    res.json(result);
  } catch (e) { next(e); }
});

for (const action of ['promote', 'demote']) {
  app.post(`/sessions/:id/groups/:groupId/participants/${action}`, async (req, res, next) => {
    try {
      const s = getSession(req.params.id);
      requireReady(s);
      const chat = await s.client.getChatById(req.params.groupId);
      const participants = req.body?.participants || [];
      const result = action === 'promote'
        ? await chat.promoteParticipants(participants)
        : await chat.demoteParticipants(participants);
      res.json(result ?? { ok: true });
    } catch (e) { next(e); }
  });
}

app.get('/sessions/:id/groups/:groupId/invite', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    const chat = await s.client.getChatById(req.params.groupId);
    const code = await chat.getInviteCode();
    res.json({ code, link: code ? `https://chat.whatsapp.com/${code}` : null });
  } catch (e) { next(e); }
});

app.post('/sessions/:id/groups/:groupId/invite/revoke', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    const chat = await s.client.getChatById(req.params.groupId);
    const code = await chat.revokeInvite();
    res.json({ code, link: code ? `https://chat.whatsapp.com/${code}` : null });
  } catch (e) { next(e); }
});

app.put('/sessions/:id/groups/:groupId/description', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    const chat = await s.client.getChatById(req.params.groupId);
    await chat.setDescription(req.body?.description || '');
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.post('/sessions/:id/groups/:groupId/leave', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    const chat = await s.client.getChatById(req.params.groupId);
    await chat.leave();
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.put('/sessions/:id/groups/:groupId/subject', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    const chat = await s.client.getChatById(req.params.groupId);
    await chat.setSubject(req.body.subject || '');
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// Who may send messages / edit group info. Admin only.
const GROUP_SETTINGS = { messages: 'setMessagesAdminsOnly', info: 'setInfoAdminsOnly' };

for (const [setting, method] of Object.entries(GROUP_SETTINGS)) {
  app.put(`/sessions/:id/groups/:groupId/settings/${setting}`, async (req, res, next) => {
    try {
      const s = getSession(req.params.id);
      requireReady(s);
      const adminsOnly = req.body?.adminsOnly;
      if (typeof adminsOnly !== 'boolean') return res.status(400).json({ error: '`adminsOnly` must be a boolean' });
      const chat = await s.client.getChatById(req.params.groupId);
      if (!chat?.isGroup) return res.status(404).json({ error: 'group not found' });
      // false means WhatsApp refused the change, in practice because we are not an admin.
      if (!(await chat[method](adminsOnly))) return res.status(403).json({ error: 'not allowed (group admin required)' });
      res.json({ ok: true, adminsOnly });
    } catch (e) { next(e); }
  });
}

app.get('/sessions/:id/contacts', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    const contacts = await s.client.getContacts();
    res.json(dedupeContacts(contacts.map((c) => ({
      id: serializeWid(c.id),
      name: c.name,
      pushname: c.pushname,
      number: c.number,
      isUser: c.isUser,
      isWAContact: c.isWAContact,
      isMyContact: c.isMyContact,
      isBlocked: c.isBlocked,
      isBusiness: c.isBusiness,
    }))));
  } catch (e) { next(e); }
});

app.get('/sessions/:id/contacts/:contactId', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    const contact = await s.client.getContactById(req.params.contactId);
    res.json(contact);
  } catch (e) { next(e); }
});

app.get('/sessions/:id/contacts/:number/exists', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    const exists = await s.client.isRegisteredUser(req.params.number);
    res.json({ number: req.params.number, exists });
  } catch (e) { next(e); }
});

for (const action of ['block', 'unblock']) {
  app.post(`/sessions/:id/contacts/:contactId/${action}`, async (req, res, next) => {
    try {
      const s = getSession(req.params.id);
      requireReady(s);
      const contact = await s.client.getContactById(normalizeWaId(req.params.contactId));
      // whatsapp-web.js silently returns false for groups; say why instead.
      if (contact.isGroup) return res.status(400).json({ error: `groups cannot be ${action}ed; use leave instead` });
      await contact[action]();
      res.json({ ok: true, isBlocked: action === 'block' });
    } catch (e) { next(e); }
  });
}

// Helper: race a promise against a timeout — returns null if the inner promise
// doesn't resolve within `ms`. Used to keep slow WhatsApp lookups from
// blocking the request indefinitely.
function withTimeout(promise, ms) {
  return Promise.race([
    promise.catch(() => null),
    new Promise(resolve => setTimeout(() => resolve(null), ms)),
  ]);
}

// Stream a contact's WhatsApp profile picture. Returns 404 if the contact
// has no picture set, has hidden it from us, the fetch times out, or the
// CDN fetch fails. Bounded to ~6s total so a single bad contact can't stall
// a page render.
app.get('/sessions/:id/contacts/:contactId/picture', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);

    const url = await withTimeout(s.client.getProfilePicUrl(req.params.contactId), 5000);
    if (!url) {
      return res.status(404).json({ error: 'no profile picture' });
    }

    const upstream = await withTimeout(fetch(url), 5000);
    if (!upstream || !upstream.ok) {
      return res.status(404).json({ error: 'profile picture fetch failed' });
    }

    res.set('Content-Type', upstream.headers.get('content-type') || 'image/jpeg');
    res.set('Cache-Control', 'private, max-age=3600');
    res.send(Buffer.from(await upstream.arrayBuffer()));
  } catch (e) { next(e); }
});

// Edit a previously-sent message (15-minute window per WhatsApp).
app.post('/sessions/:id/messages/:messageId/edit', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    await runMessageAction(s.client.pupPage, 'edit', req.params.messageId, { body: req.body?.body ?? '' });
    res.json({ ok: true, id: req.params.messageId });
  } catch (e) { next(e); }
});

/**
 * Status / Stories.
 *
 * whatsapp-web.js handles status by sending to the special chat ID
 * `status@broadcast` — text, image, video, or voice. The "audience" is
 * controlled by your phone's privacy settings (everyone / my contacts).
 *
 * Body: { type: 'text'|'image'|'video', body?, url?, base64?, mimeType?, caption?, backgroundColor?, font? }
 */
app.post('/sessions/:id/status', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    const b = req.body || {};

    let result;
    switch (b.type) {
      case 'text': {
        const options = {};
        if (b.backgroundColor) options.backgroundColor = b.backgroundColor;
        if (typeof b.font === 'number') options.font = b.font;
        result = await sendCaptured(s, 'status@broadcast', b.body ?? '', options, b.body);
        break;
      }
      case 'image':
      case 'video': {
        const media = await buildOutgoingMedia(b);
        result = await sendCaptured(s, 'status@broadcast', media, { caption: b.caption }, b.caption);
        break;
      }
      default:
        return res.status(400).json({ error: `unsupported status type: ${b.type}` });
    }

    res.json(serializeMessage(result) || { ok: true });
  } catch (e) { next(e); }
});

// The profile "About" text. whatsapp-web.js calls it setStatus(), which is
// unrelated to Status / Stories above.
app.put('/sessions/:id/about', async (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    requireReady(s);
    const about = req.body?.about;
    if (typeof about !== 'string') return res.status(400).json({ error: '`about` must be a string' });
    await s.client.setStatus(about);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// Server-Sent Events for the bridge command to consume.
app.get('/sessions/:id/events', (req, res, next) => {
  try {
    const s = getSession(req.params.id);
    const stop = openEventStream(req, res, { sessionId: req.params.id, status: s.status });
    s.subscribers.add(res);
    req.on('close', () => {
      stop();
      // Read the live entry — the session object may have been replaced by a restart.
      const current = sessions.get(req.params.id);
      if (current) current.subscribers.delete(res);
      s.subscribers.delete(res);
    });
  } catch (e) { next(e); }
});

// Every session's events on one stream, including sessions started later.
// Each event's data carries its `sessionId`. Used by `whatsapp:web:listen --all`.
app.get('/events', (req, res) => {
  const stop = openEventStream(req, res, {
    sessions: [...sessions.entries()].map(([id, s]) => ({ id, status: s.status })),
  });
  globalSubscribers.add(res);
  req.on('close', () => {
    stop();
    globalSubscribers.delete(res);
  });
});

// Centralized error handler — turns thrown { http } errors into HTTP responses.
app.use((err, _req, res, _next) => {
  const status = err.http || 500;
  res.status(status).json({ error: err.message || 'internal error' });
});

const server = app.listen(PORT, HOST, () => {
  console.log(`[laravel-wa-sidecar] listening on http://${HOST}:${PORT}`);
  if (!TOKEN) {
    console.warn('[laravel-wa-sidecar] SIDECAR_TOKEN is empty — every endpoint is unauthenticated. Set WHATSAPP_WEB_TOKEN.');
  }
  autoStartPersistedSessions().catch((e) => {
    console.error(`[laravel-wa-sidecar] failed to auto-start persisted sessions: ${e.message}`);
  });
});

function shutdown(signal) {
  console.log(`[laravel-wa-sidecar] caught ${signal}, shutting down…`);
  Promise.all([...sessions.values()].map((s) => s.client.destroy().catch(() => {})))
    .finally(() => server.close(() => process.exit(0)));
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
