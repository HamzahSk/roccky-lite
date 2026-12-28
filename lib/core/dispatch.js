// Dispatch pesan (lib/core): saring murah -> gate ban/mute -> antrean
// terbatas -> plugin lazy. Dipisah dari index.js (v0.7.0) agar entry
// point hanya boot; dependensi runtime disuntik dari index.js (getter
// untuk client/net/registry yang berganti saat connect/hot-reload).
// Core tidak import domain lain: db/events/ui/net hanya lewat deps/ctx.
import { rmSync } from 'node:fs';
import { friendlyError } from './errors.js';
import { fmt } from './format.js';

const numOf = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
const LINK_RE = /(https?:\/\/|www\.|chat\.whatsapp\.com\/|wa\.me\/|t\.me\/)/i;

// --- Helper ctx bersama plugin (dedupe dari plugin flat) --------------
// Media pesan masuk: langsung/dikutip, termasuk envelope
// ephemeral/viewOnce/groupStatus/documentWithCaption.
const MEDIA_FIELDS = [
  ['imageMessage', 'image'], ['videoMessage', 'video'], ['audioMessage', 'audio'],
  ['stickerMessage', 'sticker'], ['documentMessage', 'document'], ['ptvMessage', 'ptv'],
];
export function unwrapMessage(msg) {
  let m = msg || {};
  for (let i = 0; i < 4; i += 1) {
    const inner = m.ephemeralMessage?.message || m.viewOnceMessage?.message
      || m.viewOnceMessageV2?.message || m.viewOnceMessageV2Extension?.message
      || m.groupStatusMessage?.message || m.groupStatusMessageV2?.message
      || m.documentWithCaptionMessage?.message;
    if (!inner) break;
    m = inner;
  }
  return m;
}
export function mediaOf(msg) {
  const m = unwrapMessage(msg);
  for (const [field, kind] of MEDIA_FIELDS) {
    if (m[field]) return { field, kind, node: m[field], message: m };
  }
  return null;
}
export function quotedMessageOf(event) {
  const m = event?.message || {};
  const ci = m.extendedTextMessage?.contextInfo || m.imageMessage?.contextInfo
    || m.videoMessage?.contextInfo || m.documentMessage?.contextInfo || {};
  return { ci, quoted: ci.quotedMessage || null };
}

export function createDispatch(deps) {
  const {
    config, state, db, sessions, jobs, events, ui, queue, dry, version, home,
    getClient, getNet, getRegistry, reloadPlugins,
  } = deps;
  let lastGcCheck = 0;
  const lastBusyReply = new Map();
  const lastTouch = new Map();

  // Helper ctx bersama; event/sender/isOwner dari konteks pemanggil
  // (pesan vs event grup) agar closure downloadMedia/premium tepat.
  function ctxHelpers(event, sender, senderAlt, isOwner) {
    const helpers = {
      // Kanonis (events): premium && (permanen || belum kedaluwarsa).
      isPremiumUser: (u) => (events?.isPremiumUser
        ? events.isPremiumUser(u)
        : Boolean(u?.premium || u?.premiumUntil > Date.now())),
      // Gate pengirim (semantik lama tools-extra dipertahankan persis:
      // owner bebas; premium || premiumUntil masa depan; gagal baca db
      // = bukan premium). premiumGate return true bila terblokir.
      isPremium: async () => {
        if (isOwner) return true;
        try {
          const u = await db.users.get(senderAlt || sender);
          return Boolean(u?.premium || u?.premiumUntil > Date.now());
        } catch { return false; }
      },
      premiumGate: async (send, message) => {
        if (await helpers.isPremium()) return false;
        await send(message || `⭐ Fitur ini khusus premium. Ketik ${config.prefix}buyprem untuk info.`);
        return true;
      },
      unwrapMessage,
      mediaOf,
      quotedMessage: () => quotedMessageOf(event),
      // Download media langsung/dikutip ke file spool; null bila tidak
      // ada. Return { path, kind, field, node, mimetype, caption, ptt,
      // cleanup } — pemanggil wajib cleanup() (try/finally).
      downloadMedia: async ({ quotedOnly = false, maxBytes = 16 * 1048576 } = {}) => {
        const { quoted } = quotedMessageOf(event);
        const found = (quoted && mediaOf(quoted))
          || (!quotedOnly && mediaOf(event?.message));
        if (!found) return null;
        const path = getNet().tmpPath('.media');
        try {
          await getClient().message.downloadToFile(
            { [found.field]: found.node }, path, { maxBytes });
        } catch (error) {
          rmSync(path, { force: true });
          throw error;
        }
        return {
          path, kind: found.kind, field: found.field, node: found.node,
          mimetype: found.node.mimetype || '',
          caption: found.node.caption || '',
          ptt: Boolean(found.node.ptt),
          cleanup: () => rmSync(path, { force: true }),
        };
      },
    };
    return helpers;
  }

  function baseCtx(event, extra = {}) {
    const jid = event?.key?.remoteJid || extra.jid || '';
    const sender = event?.key?.participant || extra.sender || jid;
    const senderAlt = event?.key?.participantAlt || event?.key?.remoteJidAlt || extra.senderAlt || '';
    const contextInfo = event?.message?.extendedTextMessage?.contextInfo || {};
    const isOwner = Boolean(config.owner)
      && (numOf(sender) === config.owner || numOf(senderAlt) === config.owner);
    return {
      client: getClient(), event, jid, sender, senderAlt,
      mentions: contextInfo.mentionedJid || [],
      quotedSender: contextInfo.participant || '',
      isGroup: jid.endsWith('@g.us'),
      isOwner,
      state, db, sessions, jobs, events, ui, net: getNet(), config, fmt,
      prefix: config.prefix, registry: getRegistry(), dry,
      host: { reloadPlugins, queueStats: () => queue.stats(), version, home },
      ...ctxHelpers(event, sender, senderAlt, isOwner),
      ...extra,
    };
  }

  function extractText(message) {
    if (!message) return '';
    // Unwrap disappearing/viewOnce agar tap tombol & caption tetap dispatch.
    message = message.ephemeralMessage?.message
      || message.viewOnceMessage?.message
      || message.viewOnceMessageV2?.message
      || message;
    return message.conversation
      || message.extendedTextMessage?.text
      || message.imageMessage?.caption
      || message.videoMessage?.caption
      || message.buttonsResponseMessage?.selectedButtonId
      || message.listResponseMessage?.singleSelectReply?.selectedRowId
      || message.templateButtonReplyMessage?.selectedId
      || message.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson
      || '';
  }

  // Touch database ter-throttle: maks 1 antrean tulis/60 dtk per
  // user+chat, fire-and-forget + coalescing di lib/data/db.js — jalur
  // pesan tidak menunggu.
  function touchDb(event, jid, isGroup, isCommand) {
    const sender = event.key.participantAlt || event.key.participant || jid;
    const key = `${sender}|${jid}`;
    const now = Date.now();
    if (now - (lastTouch.get(key) || 0) < 60_000) return;
    lastTouch.set(key, now);
    if (lastTouch.size > 1024) lastTouch.clear();
    try {
      db.touch({
        userId: sender, chatId: jid, isGroup, isCommand,
        name: event.pushName || event.notifyName || '',
      });
    } catch { /* touch tidak boleh mengganggu dispatch */ }
  }

  // Jalur pesan panas: saring murah dulu (fromMe/status/newsletter/
  // prefix), JSON.parse hanya untuk payload button, dispatch Map O(1),
  // kerja plugin masuk antrean terbatas — pesan biasa tanpa prefix
  // tidak menyentuh apa pun.
  async function handleMessage(event) {
    const key = event?.key;
    if (!key?.remoteJid || key.fromMe) return;
    const jid = key.remoteJid;
    if (jid === 'status@broadcast' || jid.endsWith('@newsletter') || jid.endsWith('@broadcast')) return;

    let text = extractText(event.message).trim();
    // Media tanpa caption tetap diteruskan ke hook (sesi kumpul media
    // .amrender menerima foto/video/audio langsung); tanpa teks dan
    // tanpa media tidak ada yang perlu dikerjakan.
    if (!text && !mediaOf(event.message)) return;
    if (text.startsWith('{')) { // jawaban button/list: paramsJson {id: ".ping"}
      try { text = String(JSON.parse(text).id || ''); } catch { return; }
    }
    const isGroup = jid.endsWith('@g.us');
    const registry = getRegistry();

    if (config.features.hooksAllMessages || (isGroup && LINK_RE.test(text))) {
      const ctx = baseCtx(event, { text, command: '' });
      for (const plugin of await registry.hookPlugins('message')) {
        try { await plugin.onMessage?.(ctx); }
        catch (error) { console.error('[lite] hook onMessage gagal:', error.message); }
      }
    }

    touchDb(event, jid, isGroup, text.startsWith(config.prefix));
    if (!text.startsWith(config.prefix)) return;
    const body = text.slice(config.prefix.length).trimStart();
    const space = body.indexOf(' ');
    const command = (space < 0 ? body : body.slice(0, space)).toLowerCase();
    if (!registry.has(command)) return;
    const argText = space < 0 ? '' : body.slice(space + 1).trim();

    // Gate global ban/mute/adminonly (cache db, hanya saat command).
    // Owner selalu bebas; gagal baca db tidak memblokir command.
    const senderJid = key.participantAlt || key.participant || jid;
    const isOwnerCmd = Boolean(config.owner)
      && (numOf(senderJid) === config.owner || numOf(key.participant || '') === config.owner);
    if (!isOwnerCmd) {
      try {
        const [userDoc, chatDoc] = await Promise.all([
          db.users.get(senderJid), isGroup ? db.groups.get(jid) : db.chats.get(jid),
        ]);
        if (userDoc?.banned || chatDoc?.mute || chatDoc?.banned) return;
        if (isGroup && chatDoc?.adminonly) {
          const admins = (chatDoc.admins || []).map(numOf);
          if (!admins.includes(numOf(senderJid))) return;
        }
      } catch { /* gate gagal = lanjut, bukan blokir semua */ }
    }

    const now = Date.now();
    if (now - lastGcCheck > 30_000) {
      lastGcCheck = now;
      if (process.memoryUsage().rss > config.rssGcBytes) Bun.gc(true);
    }

    const job = queue.run(jid, async () => {
      const plugin = await registry.resolve(command);
      await plugin.run(baseCtx(event, { command, text: argText }));
    });
    if (!job) { // antrean penuh: tolak jujur, balas maks 1x/10 dtk per chat
      if (now - (lastBusyReply.get(jid) || 0) > 10_000) {
        lastBusyReply.set(jid, now);
        if (lastBusyReply.size > 256) lastBusyReply.clear();
        getClient().message.send(jid, '⏳ Lagi rame, command ditolak biar tidak delay. Coba lagi sebentar.').catch(() => {});
      }
      return;
    }
    try { await job; }
    catch (error) {
      console.error(`[lite] .${command} gagal:`, error.message);
      getClient().message.send(jid, friendlyError(error, `${config.prefix}${command}`)).catch(() => {});
    }
  }

  async function handleGroup(event) {
    if (!event?.groupJid) return;
    const client = getClient();
    // Simpan metadata grup ke database (event grup jarang, bukan jalur
    // panas); gagal metadata tidak mengganggu hook welcome dll.
    if (client?.group?.queryGroupMetadata) {
      client.group.queryGroupMetadata(event.groupJid).then((meta) => {
        const participants = (meta.participants || []).map((p) => p.phoneNumber || p.jid);
        const admins = (meta.participants || [])
          .filter((p) => p.isAdmin || p.isSuperAdmin)
          .map((p) => p.phoneNumber || p.jid);
        return Promise.all([
          db.groups.upsert(event.groupJid, {
            subject: meta.subject || '', desc: meta.desc || '',
            owner: meta.owner || '', participants, admins,
            memberCount: meta.size ?? participants.length,
          }),
          db.chats.upsert(event.groupJid, { isGroup: true, name: meta.subject || '' }),
        ]);
      }).catch(() => {});
    }
    await events.handleGroup(event).catch((e) => console.error('[lite] event grup gagal:', e.message));
    const ctx = {
      client, event, jid: event.groupJid, state, db, sessions, jobs, events, ui,
      net: getNet(), config, fmt, prefix: config.prefix,
      registry: getRegistry(), dry,
      host: { reloadPlugins, queueStats: () => queue.stats(), version, home },
      ...ctxHelpers(event, '', '', false),
    };
    for (const plugin of await getRegistry().hookPlugins('group')) {
      try { await plugin.onGroup?.(ctx); }
      catch (error) { console.error('[lite] hook onGroup gagal:', error.message); }
    }
  }

  return { handleMessage, handleGroup, baseCtx, extractText };
}
