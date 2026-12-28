// commands: getgcsw, rvo
// description: ambil status grup / view-once yang di-reply (premium)
import { adminPreamble } from '../../lib/core/group-moderation.js';

export default {
  commands: ['getgcsw', 'rvo'],
  category: 'admin',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await adminPreamble(ctx, send)) return;

    if (command === 'getgcsw' || command === 'rvo') {
      const me = await ctx.db.users.get(ctx.senderAlt || ctx.sender).catch(() => null);
      if (!ctx.isOwner && !ctx.events.isPremiumUser(me)) {
        await send(`⭐ ${prefix}${command} khusus premium. Ketik ${prefix}buyprem untuk info.`);
        return;
      }
      const { quoted } = ctx.quotedMessage();
      if (!quoted) { await send(`Reply ${command === 'rvo' ? 'pesan view-once' : 'status grup'} dengan ${prefix}${command}`); return; }
      const isGcsw = Boolean(quoted.groupStatusMessageV2 || quoted.groupStatusMessage);
      const isVo = Boolean(quoted.viewOnceMessage || quoted.viewOnceMessageV2 || quoted.viewOnceMessageV2Extension);
      if (command === 'getgcsw' && !isGcsw) { await send('Itu bukan status grup. Reply status grupnya ya.'); return; }
      if (command === 'rvo' && !isVo) { await send('Itu bukan pesan view-once.'); return; }
      const found = ctx.mediaOf(quoted);
      if (!found) {
        const inner = ctx.unwrapMessage(quoted);
        const t = inner.conversation || inner.extendedTextMessage?.text;
        await send(t ? `💬 Isi ${command === 'rvo' ? 'view-once' : 'status grup'}:\n${t}` : 'Tidak ada media/teks yang bisa diambil.');
        return;
      }
      const media = await ctx.downloadMedia({ quotedOnly: true });
      try {
        await ctx.ui.sendMedia(client, jid, {
          type: media.kind, media: media.path,
          mimetype: media.mimetype || undefined,
          caption: media.caption || undefined,
        });
      } finally { media.cleanup(); }
      return;
    }
  },
};
