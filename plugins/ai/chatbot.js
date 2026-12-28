// commands: chatbot
// description: chatbot AI balas otomatis per chat, opt-in (premium/owner, gateway wajib)
// hooks: message
// Port _chatbot.js roccky_bot versi lite: default OFF per chat,
// dinyalakan eksplisit .chatbot on (grup: admin/owner; private:
// owner). Hook cek flag state per-jid dulu (murah, cache) sebelum
// kerja apa pun; hanya premium/owner yang dibalas, teks polos saja
// (prefix/media/dari bot diabaikan), cooldown 5 dtk + in-flight
// terbatas per pengirim. Biaya 1 limit per jawaban pola lite
// chargeLimit (owner bebas), direfund bila gateway/kirim gagal;
// saldo kurang = diam (pesan pasif tidak dibalas penolakan).
// Gateway AI wajib (AI_GATEWAY_KEY, sama .ai); belum dikonfigurasi
// = .chatbot on ditolak jujur dan hook diam total.
import { resolveGateway, askGateway } from '../../lib/net/scrapers/ai.js';
import { splitText } from '../../lib/core/ai-shared.js';
import { isGroupAdmin } from '../../lib/core/group-moderation.js';
import { chargeLimit, getLearnSession, learnUserId } from '../../lib/core/learn-shared.js';

const COOLDOWN_MS = 5000;
const MAX_IN_FLIGHT = 32;
const inFlight = new Set(); // `${jid}|${sender}`
const cooldownUntil = new Map();

const flagKey = (jid) => `chatbot:${jid}`;

export default {
  commands: ['chatbot'],
  category: 'ai',
  async run(ctx) {
    const { client, jid, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(ctx.text || '').trim().toLowerCase();
    const on = Boolean(ctx.state.get(flagKey(jid), false));
    if (arg !== 'on' && arg !== 'off') {
      await send([
        `🤖 Chatbot di chat ini: *${on ? 'ON' : 'OFF'}* (default OFF)`,
        `Pakai: ${prefix}chatbot on/off — grup khusus admin/owner, private khusus owner.`,
        'Yang dibalas hanya premium/owner, teks polos, 1 limit per jawaban (owner bebas).',
        `Butuh AI gateway owner (AI_GATEWAY_KEY, sama seperti ${prefix}ai).`,
      ].join('\n'));
      return;
    }
    const allowed = ctx.isGroup ? await isGroupAdmin(ctx) : ctx.isOwner;
    if (!allowed) {
      await send(ctx.isGroup
        ? 'Hanya admin grup / owner yang bisa mengubah chatbot.'
        : 'Di chat pribadi hanya owner yang bisa mengubah chatbot.');
      return;
    }
    if (arg === 'on' && !resolveGateway(ctx.config).configured) {
      await send(`❌ Chatbot belum bisa dinyalakan: AI gateway belum dikonfigurasi owner (AI_GATEWAY_KEY, lihat ${prefix}ai).`);
      return;
    }
    ctx.state.set(flagKey(jid), arg === 'on');
    await send(arg === 'on'
      ? '✅ Chatbot ON untuk chat ini. Premium/owner yang chat teks polos akan dibalas AI (1 limit/jawaban).'
      : '✅ Chatbot OFF untuk chat ini.');
  },

  async onMessage(ctx) {
    // Cek termurah dulu: flag opt-in per chat (cache state).
    if (!ctx.state.get(flagKey(ctx.jid), false)) return;
    const text = String(ctx.text || '').trim();
    if (!text || text.startsWith(ctx.prefix)) return;
    if (ctx.event?.key?.fromMe) return;
    if (ctx.mediaOf?.(ctx.event?.message)) return;
    const gateway = resolveGateway(ctx.config);
    if (!gateway.configured) return;
    // Sesi belajar/kuis aktif memiliki jawaban ketik di chat ini.
    const id = learnUserId(ctx);
    if (getLearnSession('busuu', id) || getLearnSession('duolingo', id)) return;
    const quiz = ctx.state.get(`quiz:${ctx.jid}`);
    if (quiz && (!quiz.exp || quiz.exp > Date.now())) return;
    if (!(await ctx.isPremium())) return;

    const key = `${ctx.jid}|${id}`;
    const now = Date.now();
    if (inFlight.has(key) || inFlight.size >= MAX_IN_FLIGHT) return;
    if ((cooldownUntil.get(key) || 0) > now) return;
    if (cooldownUntil.size > 512) cooldownUntil.clear();
    inFlight.add(key);
    cooldownUntil.set(key, now + COOLDOWN_MS);
    const send = (content, opts) => ctx.client.message.send(ctx.jid, content, opts);
    let refund = null;
    try {
      refund = await chargeLimit(ctx, async () => {}, { label: 'Chatbot', cost: 1 });
      if (!refund) return; // saldo kurang: diam, jangan spam penolakan
      const answer = await askGateway(gateway, text.slice(0, 4000));
      for (const chunk of splitText(answer)) await send(chunk);
      refund = null; // terkirim: limit hangus sah
    } catch {
      await refund?.().catch(() => {});
      // Gagal gateway/kirim: diam (limit sudah direfund), jangan
      // membalas error ke setiap pesan pasif.
    } finally {
      inFlight.delete(key);
    }
  },
};
