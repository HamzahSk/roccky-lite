// commands: upsw
// description: upload status WhatsApp bot (owner)
import { manageGate, numOf } from '../../lib/core/manage-shared.js';

const OWNER_ONLY = new Set(['upsw']);

export default {
  commands: ['upsw'],
  category: 'owner',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await manageGate(ctx, send, OWNER_ONLY)) return;

    // --- upload status WA (owner) -----------------------------------------
    if (command === 'upsw') {
      const media = await ctx.downloadMedia().catch(() => null);
      if (!media && !arg) {
        await send(`Pakai: ${prefix}upsw <teks>, atau reply media dengan ${prefix}upsw [caption]`);
        return;
      }
      try {
        const recipients = await statusRecipients(ctx);
        if (!recipients.length) {
          await send('❌ Tidak ada penerima status (bot belum ikut grup mana pun untuk daftar kontak).');
          return;
        }
        const content = media
          ? ctx.ui.mediaMessage({
            type: media.kind === 'sticker' ? 'image' : media.kind,
            media: media.path, mimetype: media.mimetype || undefined,
            caption: arg || media.caption || undefined,
            ptt: media.kind === 'audio' ? media.ptt : undefined,
          })
          : arg;
        await client.status.send({ content, recipients });
        await send(`✅ Status terkirim ke ${recipients.length} penerima (peserta grup yang bot ikuti).`);
      } finally { media?.cleanup(); }
      return;
    }
  },
};

async function statusRecipients(ctx) {
  const groups = await ctx.client.group.queryAllGroups().catch(() => []);
  const seen = new Set();
  for (const g of groups || []) {
    for (const p of g.participants || []) {
      const n = numOf(p.phoneNumber || p.jid);
      if (n && n !== ctx.config.phone) seen.add(`${n}@s.whatsapp.net`);
      if (seen.size >= 512) return [...seen];
    }
  }
  return [...seen];
}

