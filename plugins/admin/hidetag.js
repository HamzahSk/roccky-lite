// commands: everyone, hidetag, totag
// description: mention semua anggota diam-diam/terlihat (admin)
import { adminPreamble, meta } from '../../lib/core/group-moderation.js';

export default {
  commands: ['everyone', 'hidetag', 'totag'],
  category: 'admin',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await adminPreamble(ctx, send)) return;

    if (['everyone', 'hidetag', 'totag'].includes(command)) {
      const m = await meta(ctx);
      const members = (m.participants || []).slice(0, 256);
      const mentions = members.map((p) => p.phoneNumber || p.jid);
      if (command === 'totag') {
        const media = await ctx.downloadMedia({ quotedOnly: true }).catch(() => null);
        if (media) {
          try {
            await ctx.ui.sendMedia(client, jid, {
              type: media.kind === 'sticker' ? 'sticker' : media.kind,
              media: media.path, mimetype: media.mimetype || undefined,
              caption: arg || media.caption || undefined, mentions,
            });
          } finally { media.cleanup(); }
          return;
        }
        const { quoted } = ctx.quotedMessage();
        const qText = quoted?.conversation || quoted?.extendedTextMessage?.text || '';
        await send(arg || qText || '📣', { mentions });
        return;
      }
      const body = arg || (command === 'everyone' ? '@everyone' : '📣');
      await send({
        type: 'text', text: body,
        contextInfo: {
          mentionedJids: mentions,
          ...(command === 'everyone'
            ? { raw: { groupMentions: [{ groupJid: jid, groupSubject: 'everyone' }] } } : {}),
        },
      }, { mentions });
      return;
    }
  },
};
