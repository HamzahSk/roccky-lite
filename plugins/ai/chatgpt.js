// commands: chatgpt, gpt
// category: ai
// description: ChatGPT web akun sendiri (login cookie chat pribadi, chat/gambar/edit/model/chatbot)
// hooks: message
// .chatgpt lite: adaptasi plugins/ai/chatgpt.js roccky_bot. Login cookie
// per-user hanya chat pribadi (validasi ke ChatGPT sebelum simpan),
// session JSON terenkripsi ctx.sessions {cookie, conversationId,
// parentMessageId, model, chatbot, lastUsedAt} — konteks percakapan
// nyambung per user, auto-reset setelah 6 jam idle. Chat/gambar/edit
// jalan background (stream bisa menit) dengan limit manual 1/chat
// (chargeLimit) refund penuh bila gagal, satu permintaan aktif per user.
// Mode chatbot hanya membalas di chat tempat dinyalakan (grup:
// mention/quote bot), memakai sesi pengirimnya. Cookie tidak pernah
// di-log/diecho; 401 menghapus sesi, 403 Cloudflare/429 tidak.
import { readFileSync } from 'node:fs';
import {
  ChatgptError, createChatgptClient, normalizeChatgptCookieInput,
} from '../../lib/net/scrapers/chatgpt.js';
import { learnUserId, privateOnly, chargeLimit } from '../../lib/core/learn-shared.js';
import { splitText, startProgress } from '../../lib/core/ai-shared.js';

const SERVICE = 'chatgpt';
const IDLE_RESET_MS = 6 * 60 * 60 * 1000;
const MAX_PROMPT_CHARS = 8000;
const MAX_COOKIE_FILE_BYTES = 256 * 1024;
const MAX_ATTACHMENT_BYTES = 16 * 1024 * 1024;
const COOLDOWN_MS = 5000;
const SUBCOMMANDS = ['login', 'akun', 'status', 'logout', 'gambar', 'edit',
  'model', 'reset', 'chatbot', 'help', 'bantuan', 'menu'];
const EXT_BY_MIME = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'video/mp4': 'mp4', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3',
  'application/pdf': 'pdf', 'text/plain': 'txt',
};

export function createChatgptPlugin(deps = {}) {
  const api = { createChatgptClient, normalizeChatgptCookieInput, ...deps.api };
  const now = deps.now || Date.now;
  const inFlight = new Set();
  const cooldownUntil = new Map();
  const background = new Set();
  // Cache mode chatbot per user agar onMessage tidak mendekripsi session
  // tiap pesan: userId -> chatJid aktif | null. Diisi malas dari session
  // sekali (termasuk negatif), diperbarui saat login/logout/on/off.
  const chatbotCache = new Map();
  const track = (promise) => {
    background.add(promise);
    promise.finally(() => background.delete(promise)).catch(() => {});
    return promise;
  };
  const whenIdle = async () => {
    while (background.size) await Promise.allSettled([...background]);
  };

  function context(ctx) {
    const { client, jid, ui, prefix } = ctx;
    const userId = learnUserId(ctx);
    const send = (content, opts) => client.message.send(jid, content, opts);

    const helpText = () => [
      '🤖 *ChatGPT (akun kamu sendiri)*',
      '',
      `${prefix}chatgpt login <cookie> — login di chat pribadi (cookie string Cookie-Editor, JSON, atau quote file Netscape .txt)`,
      `${prefix}chatgpt <prompt> — chat, konteks nyambung; quote gambar/file untuk lampiran`,
      `${prefix}chatgpt gambar <prompt> — buat gambar`,
      `${prefix}chatgpt edit <prompt> — edit gambar yang di-quote`,
      `${prefix}chatgpt model [nama] — lihat/ganti model`,
      `${prefix}chatgpt reset — mulai percakapan baru`,
      `${prefix}chatgpt chatbot on/off — mode balas otomatis di chat ini saja`,
      `${prefix}chatgpt akun — status login`,
      `${prefix}chatgpt logout — hapus cookie + sesi dari bot`,
      '',
      '⚠️ Cookie adalah kunci akun ChatGPT-mu: kirim hanya di chat pribadi, jangan bagikan ke siapa pun, hapus pesan cookie setelah login. Cookie disimpan terenkripsi per pengguna dan hanya dipakai ke chatgpt.com untuk akunmu sendiri.',
      'Cara ambil: buka chatgpt.com di browser (sudah login), ekspor cookie dengan Cookie-Editor untuk domain chatgpt.com, lalu tempel hasilnya.',
      `Fallback teks: semua tombol di fitur ini bisa diganti mengetik command di atas.`,
    ].join('\n');

    const sendButtons = (view, buttons) => ui.sendButtons(client, jid, {
      text: view, footer: 'roccky-lite • ChatGPT', buttons: buttons.slice(0, 3),
    }).catch(() => send(view));

    const sendList = (view, rows, buttonTitle = 'Pilih') => ui.sendList(client, jid, {
      text: view, footer: 'roccky-lite • ChatGPT', buttonTitle,
      sections: [{ title: '🤖 ChatGPT', rows }],
    }).catch(() => send(view));

    // Session JSON tersimpan: null belum login, undefined error sudah
    // dilaporkan (corrupt dihapus + cache dibersihkan, secret hilang).
    async function stored() {
      if (!ctx.sessions) {
        await send('❌ Penyimpanan sesi terenkripsi tidak tersedia di bot ini.');
        return undefined;
      }
      try {
        const data = ctx.sessions.getJson(SERVICE, userId);
        if (!data?.cookie) return null;
        return {
          cookie: data.cookie,
          conversationId: data.conversationId ?? null,
          parentMessageId: data.parentMessageId ?? null,
          model: data.model || 'auto',
          chatbot: data.chatbot?.chatJid ? data.chatbot : null,
          lastUsedAt: data.lastUsedAt ?? null,
        };
      } catch (error) {
        if (error?.code === 'SESSION_CORRUPT') {
          ctx.sessions.del(SERVICE, userId);
          chatbotCache.delete(userId);
          await send(`❌ Sesi ChatGPT tersimpan tidak dapat dibaca dan sudah dihapus. Login ulang di chat pribadi: ${prefix}chatgpt login <cookie>`);
          return undefined;
        }
        await send(`❌ ${error?.userError ? error.message : 'Sesi ChatGPT tidak dapat dibaca. Coba lagi nanti.'}`);
        return undefined;
      }
    }

    async function requireStored() {
      const data = await stored();
      if (data === undefined) return null;
      if (!data) {
        await send(`🔒 Kamu belum login ChatGPT. Login dulu di chat pribadi bot:\n${prefix}chatgpt login <cookie>\nCookie adalah kunci akunmu — jangan kirim di grup dan hapus pesan cookie setelah login.`);
        return null;
      }
      return data;
    }

    // Simpan state (cookie rotasi + konteks). Gagal simpan (mis. cookie
    // rotasi membengkak) tidak menggagalkan jawaban yang sudah didapat.
    function persist(data, clientObj, patch = {}) {
      const next = {
        ...data,
        cookie: clientObj?.cookieHeader?.() || data.cookie,
        conversationId: clientObj?.conversationId ?? data.conversationId ?? null,
        parentMessageId: clientObj?.parentMessageId ?? data.parentMessageId ?? null,
        lastUsedAt: now(),
        ...patch,
      };
      try { ctx.sessions.setJson(SERVICE, userId, next); } catch { return data; }
      chatbotCache.set(userId, next.chatbot?.chatJid ?? null);
      return next;
    }

    async function handleAuthFailure() {
      ctx.sessions?.del(SERVICE, userId);
      chatbotCache.delete(userId);
      await send(`❌ Cookie ChatGPT kamu sudah kedaluwarsa/tidak login lagi, sesi dan mode chatbot dihapus. Login ulang di chat pribadi: ${prefix}chatgpt login <cookie>`);
    }

    async function handleKnownError(error) {
      if (error instanceof ChatgptError && error.code === 'CHATGPT_UNAUTHORIZED') {
        await handleAuthFailure();
        return true;
      }
      if (error?.userError || error?.name === 'ChatgptError' || error?.name === 'SessionError') {
        await send(`❌ ${error.message}`);
        return true;
      }
      return false;
    }

    const openClient = (data) => api.createChatgptClient(ctx.net, {
      cookie: data.cookie,
      conversationId: data.conversationId,
      parentMessageId: data.parentMessageId,
    });

    // Media masuk (quote menang atas caption langsung, pola downloadMedia
    // host). Return { data, name, mimeType, kind } | null.
    async function downloadAttachment(maxBytes = MAX_ATTACHMENT_BYTES) {
      if (!ctx.downloadMedia) return null;
      const media = await ctx.downloadMedia({ maxBytes });
      if (!media) return null;
      try {
        const buffer = readFileSync(media.path);
        if (!buffer.length) throw new Error('Media lampiran kosong/gagal diunduh.');
        const mimeType = media.mimetype || 'application/octet-stream';
        const name = media.node?.fileName
          || `lampiran.${EXT_BY_MIME[mimeType] || 'bin'}`;
        return { data: buffer, name, mimeType, kind: media.kind };
      } finally { media.cleanup?.(); }
    }

    async function sendResult(result, captionPrefix = '') {
      const images = (result.images ?? [])
        .filter((image) => Buffer.isBuffer(image.data) && image.data.length);
      const text = (result.text || '').trim();
      if (images.length) {
        for (const [index, image] of images.entries()) {
          const caption = index === 0
            ? [captionPrefix, text].filter(Boolean).join('\n').slice(0, 1000)
            : '';
          await ui.sendMedia(client, jid, {
            type: 'image', media: image.data,
            mimetype: image.mimeType || 'image/png', caption,
          });
        }
        if (text.length > 1000) for (const chunk of splitText(text)) await send(chunk);
        return;
      }
      for (const chunk of splitText(text || '(ChatGPT tidak memberikan teks)')) {
        await send(chunk);
      }
    }

    // Eksekusi chat/gambar/edit bersama command + mode chatbot.
    // Limit 1 manual, refund penuh bila gagal sebelum hasil terkirim.
    async function execute({ prompt, mode = 'chat', attachment = undefined }) {
      const data = await requireStored();
      if (!data) return false;
      if (inFlight.has(userId)) {
        await send('Tunggu sebentar, permintaan ChatGPT sebelumnya masih diproses.');
        return false;
      }
      const refund = await chargeLimit(ctx, send, { label: 'ChatGPT', cost: 1 });
      if (!refund) return false;
      inFlight.add(userId);
      const progress = await startProgress(ctx,
        mode === 'gambar' ? '🎨 ChatGPT membuat gambar…'
          : mode === 'edit' ? '🎨 ChatGPT mengedit gambar…'
            : '🤖 ChatGPT berpikir…');
      let autoReset = false;
      const state = { ...data };
      if (state.conversationId && state.lastUsedAt
        && now() - state.lastUsedAt > IDLE_RESET_MS) {
        state.conversationId = null;
        state.parentMessageId = null;
        autoReset = true;
      }
      const clientObj = openClient(state);
      try {
        let result;
        const text = String(prompt).slice(0, MAX_PROMPT_CHARS);
        if (mode === 'gambar') {
          result = await clientObj.generateImage(text, { model: state.model });
        } else if (mode === 'edit') {
          const image = attachment === undefined ? await downloadAttachment() : attachment;
          if (!image || !String(image.mimeType).startsWith('image/')) {
            throw Object.assign(
              new Error('Quote gambar yang mau diedit dulu, lalu ketik .chatgpt edit <prompt>.'),
              { userError: true });
          }
          result = await clientObj.editImage(text, image, { model: state.model });
        } else {
          const file = attachment === undefined
            ? await downloadAttachment().catch((error) => {
              if (/terlalu besar|kosong/.test(error?.message || '')) throw error;
              return null;
            })
            : attachment;
          const attachments = file ? [await clientObj.uploadFile(file)] : [];
          result = await clientObj.chat(text, { model: state.model, attachments });
          const withImages = (result.images ?? []).filter((image) => image.fileId && !image.data);
          if (withImages.length) {
            result.images = await Promise.all(withImages.slice(0, 4).map(async (image) => ({
              ...image, ...(await clientObj.downloadFile(image.fileId)),
            })));
          }
        }
        persist(state, clientObj);
        if (autoReset) {
          await send('ℹ️ Sesi ChatGPT otomatis direset karena lebih dari 6 jam tidak dipakai. Mulai percakapan baru.');
        }
        await sendResult(result,
          mode === 'gambar' ? '🎨 Hasil gambar ChatGPT'
            : mode === 'edit' ? '🎨 Hasil edit ChatGPT' : '');
        await progress.done('✅ ChatGPT selesai');
        return true;
      } catch (error) {
        await refund();
        // Cookie rotasi tetap disimpan kecuali sesi memang mati (401
        // menghapusnya di handleKnownError).
        if (error?.code !== 'CHATGPT_UNAUTHORIZED') persist(state, clientObj);
        await progress.done('❌ ChatGPT gagal');
        if (!await handleKnownError(error)) {
          console.error('[lite] chatgpt gagal:', error?.message);
          await send('❌ Terjadi kesalahan saat menghubungi ChatGPT. Limit tidak terpotong, coba lagi nanti ya.');
        } else {
          await send('Limit tidak terpotong.').catch(() => {});
        }
        return false;
      } finally {
        inFlight.delete(userId);
        if (!ctx.isOwner) cooldownUntil.set(userId, now() + COOLDOWN_MS);
      }
    }

    return {
      send, helpText, sendButtons, sendList, stored, requireStored, persist,
      handleKnownError, openClient, downloadAttachment, execute, userId,
    };
  }

  async function run(ctx) {
    const c = context(ctx);
    const { send, helpText, sendButtons, sendList } = c;
    const { prefix } = ctx;
    const arg = String(ctx.text || '').trim();
    const [firstWord = '', ...restWords] = arg.split(/\s+/).filter(Boolean);
    const sub = firstWord.toLowerCase();
    const rest = arg.slice(firstWord.length).trim();

    try {
      if (!arg && !ctx.mediaOf?.(ctx.event?.message)) {
        return sendButtons(helpText(), [
          { text: '👤 Status akun', id: `${prefix}chatgpt akun` },
          { text: '🔄 Reset konteks', id: `${prefix}chatgpt reset` },
        ]);
      }
      if (['help', 'bantuan', 'menu'].includes(sub)) return send(helpText());

      if (['login', 'akun', 'status', 'logout'].includes(sub)) {
        if (await privateOnly(ctx, send, 'ChatGPT')) return undefined;
        if (!ctx.sessions) return send('❌ Penyimpanan sesi terenkripsi tidak tersedia di bot ini.');
        if (sub === 'logout') {
          const removed = ctx.sessions.del(SERVICE, c.userId);
          chatbotCache.delete(c.userId);
          return send(removed
            ? '✅ Cookie, sesi, dan mode chatbot ChatGPT kamu sudah dihapus dari bot.'
            : 'ℹ️ Kamu memang belum login ChatGPT, jadi tidak ada sesi yang dihapus.');
        }
        if (sub === 'akun' || sub === 'status') {
          const data = await c.stored();
          if (data === undefined) return undefined;
          if (!data) {
            return send(`👤 Kamu belum login ChatGPT. Login di chat pribadi: ${prefix}chatgpt login <cookie>`);
          }
          const status = ctx.sessions.status(SERVICE, c.userId);
          const view = [
            '✅ Kamu login ChatGPT.',
            `Model: ${data.model}`,
            `Mode chatbot: ${data.chatbot ? `aktif di chat ini${data.chatbot.chatJid === ctx.jid ? '' : ' (chat lain)'}` : 'mati'}`,
            `Sesi percakapan: ${data.conversationId ? 'berlanjut' : 'baru'}`,
            data.lastUsedAt
              ? `Terakhir dipakai: ${new Date(data.lastUsedAt).toLocaleString('id-ID')}` : null,
            status.since
              ? `Login sejak: ${new Date(status.since).toLocaleString('id-ID')}` : null,
            `Logout: ${prefix}chatgpt logout`,
          ].filter(Boolean).join('\n');
          return sendButtons(view, [
            { text: '🔄 Reset konteks', id: `${prefix}chatgpt reset` },
            { text: '🤖 Model', id: `${prefix}chatgpt model` },
            { text: '🚪 Logout', id: `${prefix}chatgpt logout` },
          ]);
        }
        // login: cookie string/JSON argumen, atau file Netscape yang
        // di-quote/dikirim sebagai dokumen.
        let cookieText = rest;
        if (!cookieText) {
          const file = await c.downloadAttachment(MAX_COOKIE_FILE_BYTES).catch(() => null);
          if (file && file.data.length <= MAX_COOKIE_FILE_BYTES) {
            cookieText = file.data.toString('utf8');
          }
        }
        if (!cookieText) {
          return send(`👉🏻 *Contoh*: ${prefix}chatgpt login <cookie>\nTempel cookie string/JSON dari Cookie-Editor (domain chatgpt.com), atau kirim/quote file Netscape .txt sambil caption itu. Cookie adalah kunci akun: jangan bagikan ke siapa pun dan hapus pesan cookie setelah login.`);
        }
        if (cookieText.length > MAX_COOKIE_FILE_BYTES) {
          return send('❌ Cookie terlalu besar. Ekspor ulang hanya cookie domain chatgpt.com.');
        }
        const cookie = api.normalizeChatgptCookieInput(cookieText);
        ctx.sessions.assertConfigured('login ChatGPT');
        const clientObj = api.createChatgptClient(ctx.net, { cookie });
        await clientObj.ensureAuth(); // verifikasi sebelum simpan
        const previous = await c.stored().catch(() => null) || {};
        const data = {
          cookie: clientObj.cookieHeader(),
          conversationId: previous.conversationId ?? null,
          parentMessageId: previous.parentMessageId ?? null,
          model: previous.model || 'auto',
          chatbot: previous.chatbot ?? null,
          lastUsedAt: now(),
        };
        ctx.sessions.setJson(SERVICE, c.userId, data);
        chatbotCache.set(c.userId, data.chatbot?.chatJid ?? null);
        return sendButtons(
          `✅ Login ChatGPT berhasil, cookie tersimpan terenkripsi untuk akunmu. Segera hapus pesan berisi cookie tadi.\nCoba: ${prefix}chatgpt Halo! atau nyalakan mode balas otomatis: ${prefix}chatgpt chatbot on`,
          [
            { text: '🤖 Model', id: `${prefix}chatgpt model` },
            { text: '👤 Status akun', id: `${prefix}chatgpt akun` },
          ],
        );
      }

      if (sub === 'reset') {
        const data = await c.requireStored();
        if (!data) return undefined;
        c.persist(data, null, { conversationId: null, parentMessageId: null });
        return send('✅ Sesi percakapan ChatGPT direset. Pesan berikutnya mulai konteks baru; cookie tetap login.');
      }

      if (sub === 'chatbot') {
        const action = restWords[0]?.toLowerCase();
        if (!['on', 'off'].includes(action)) {
          return send(`👉🏻 *Contoh*: ${prefix}chatgpt chatbot on\nMode chatbot membalas otomatis hanya di chat ini, memakai sesi ChatGPT kamu. Di grup hanya merespons mention/quote bot.`);
        }
        const data = await c.requireStored();
        if (!data) return undefined;
        if (action === 'off') {
          if (!data.chatbot) return send('ℹ️ Mode chatbot ChatGPT memang sedang mati.');
          c.persist(data, null, { chatbot: null });
          return send('✅ Mode chatbot ChatGPT dimatikan.');
        }
        c.persist(data, null, { chatbot: { chatJid: ctx.jid, enabledAt: now() } });
        return send(ctx.isGroup
          ? `✅ Mode chatbot ChatGPT aktif di grup ini. Mention atau quote bot untuk dibalas memakai sesi ChatGPT kamu. Matikan dengan ${prefix}chatgpt chatbot off`
          : `✅ Mode chatbot ChatGPT aktif di chat ini. Kirim pesan apa pun (teks/gambar/file) untuk dibalas otomatis. Matikan dengan ${prefix}chatgpt chatbot off`);
      }

      if (sub === 'model') {
        const data = await c.requireStored();
        if (!data) return undefined;
        const clientObj = c.openClient(data);
        const { models, defaultModel } = await clientObj.listModels();
        c.persist(data, clientObj);
        const wanted = rest.trim();
        if (!wanted) {
          const lines = models.slice(0, 30).map((model) =>
            `${model.slug === data.model ? '✅' : '•'} ${model.slug} — ${model.title}`);
          const view = [
            `🤖 Model ChatGPT akunmu (sekarang: ${data.model}${defaultModel ? `, default akun: ${defaultModel}` : ''})`,
            ...lines,
            '',
            `Ganti: ${prefix}chatgpt model <nama> (atau auto)`,
          ].join('\n');
          if (models.length >= 1) {
            return sendList(view, [
              { title: 'auto', description: 'Ikuti default akun', id: `${prefix}chatgpt model auto` },
              ...models.slice(0, 19).map((model) => ({
                title: model.slug.slice(0, 24),
                description: String(model.title).slice(0, 72),
                id: `${prefix}chatgpt model ${model.slug}`,
              })),
            ], 'Pilih model');
          }
          return send(view);
        }
        if (wanted !== 'auto' && !models.some((model) => model.slug === wanted)) {
          return send(`❌ Model "${wanted.slice(0, 64)}" tidak tersedia untuk akunmu. Lihat daftar: ${prefix}chatgpt model`);
        }
        c.persist(data, clientObj, { model: wanted });
        return send(`✅ Model ChatGPT diganti ke ${wanted}.`);
      }

      if (sub === 'gambar' || sub === 'edit') {
        if (!rest) {
          return send(`👉🏻 *Contoh*: ${prefix}chatgpt ${sub} kucing astronot di bulan${sub === 'edit' ? ' (sambil quote gambar)' : ''}`);
        }
        track(c.execute({ prompt: rest, mode: sub }));
        return undefined;
      }

      // Chat biasa: seluruh input adalah prompt.
      const prompt = SUBCOMMANDS.includes(sub) ? rest : arg;
      track(c.execute({ prompt: prompt || 'Jelaskan media ini.', mode: 'chat' }));
      return undefined;
    } catch (error) {
      if (!await c.handleKnownError(error)) {
        console.error('[lite] chatgpt gagal:', error?.message);
        await send('❌ ChatGPT gagal dihubungi dari server ini. Coba lagi nanti ya.');
      }
      return undefined;
    }
  }

  // Mode chatbot: hanya chat tempat dinyalakan, sesi milik pengirim.
  // Grup mention/quote bot saja. Background agar dispatch tidak tertahan
  // stream; limit/cooldown/inFlight sama seperti command.
  async function onMessage(ctx) {
    const text = String(ctx.text || '').trim();
    if (text && ctx.prefix && text.startsWith(ctx.prefix)) return;
    if (text.startsWith('{')) return; // tap tombol/list
    const userId = learnUserId(ctx);
    if (inFlight.has(userId)) return;
    if (!ctx.isOwner && (cooldownUntil.get(userId) || 0) > now()) return;
    if (!ctx.sessions?.status?.(SERVICE, userId)?.loggedIn) return;
    let chatJid = chatbotCache.get(userId);
    if (chatJid === undefined) {
      let data = null;
      try { data = ctx.sessions.getJson(SERVICE, userId); } catch { data = null; }
      chatJid = data?.chatbot?.chatJid ?? null;
      if (chatbotCache.size > 512) chatbotCache.clear();
      chatbotCache.set(userId, chatJid);
    }
    if (!chatJid || chatJid !== ctx.jid) return;
    const hasMedia = Boolean(ctx.mediaOf?.(ctx.event?.message));
    if (!text && !hasMedia) return;
    if (ctx.isGroup) {
      const botIds = [
        ctx.client?.user?.id, ctx.client?.me?.id,
        ctx.client?.authState?.creds?.me?.id,
      ].filter(Boolean).map(String);
      const mentioned = (ctx.mentions ?? []).some((jid) => botIds.includes(String(jid)));
      const quotedBot = botIds.includes(String(ctx.quotedSender || ''));
      if (!mentioned && !quotedBot) return;
    }
    const prompt = text.replace(/@\d{5,16}/g, '').trim() || 'Jelaskan media ini.';
    track(context(ctx).execute({ prompt, mode: 'chat' }));
  }

  return { commands: ['chatgpt', 'gpt'], category: 'ai', run, onMessage, whenIdle };
}

export default createChatgptPlugin();
