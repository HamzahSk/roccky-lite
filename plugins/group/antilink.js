// commands: antilink
// description: blokir link di grup (on/off, hook pesan ber-link)
// hooks: message
import { groupToggleCommand, isGroupAdmin as isAdmin, numOf } from '../../lib/core/group-moderation.js';

const LINK_RE = /(https?:\/\/|www\.|chat\.whatsapp\.com\/|wa\.me\/|t\.me\/)/i;

export default {
  commands: ['antilink'],
  category: 'group',
  async run(ctx) {
    const { client, jid, command, text, state, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    if (!jid.endsWith('@g.us')) { await send('Command ini khusus grup.'); return; }

    await groupToggleCommand(ctx, send, command);
  },

  // Dipanggil host hanya untuk pesan grup mirip-link (atau semua pesan
  // bila features.hooksAllMessages). Toggle dicek dari cache state.
  async onMessage(ctx) {
    if (!ctx.state.get(`antilink:${ctx.jid}`, false)) return;
    if (!LINK_RE.test(ctx.text || '')) return;
    if (ctx.isOwner) return;
    // Admin bebas link: cek metadata hanya saat link benar-benar muncul.
    if (await isAdmin(ctx)) return;
    try {
      await ctx.client.message.send(ctx.jid, { type: 'revoke', target: ctx.event.key });
    } catch { /* bot bukan admin: revoke gagal, peringatan tetap jalan */ }
    await ctx.client.message.send(ctx.jid,
      `⚠️ @${numOf(ctx.senderAlt || ctx.sender)} link tidak diizinkan di grup ini (antilink ON).`,
      { mentions: [ctx.senderAlt || ctx.sender] });
  },
};
