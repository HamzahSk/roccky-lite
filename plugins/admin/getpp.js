// commands: getpp
// description: foto profil user/grup
import { adminPreamble, targets, protectedReason, numOf } from '../../lib/core/group-moderation.js';

export default {
  commands: ['getpp'],
  category: 'admin',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await adminPreamble(ctx, send)) return;

    return getpp(ctx, send);
  },
};

async function getpp(ctx, send) {
  const { jid, text, prefix } = ctx;
  const arg = String(text || '').trim().toLowerCase();
  let target;
  if (['gc', 'grup', 'group'].includes(arg)) {
    if (!jid.endsWith('@g.us')) { await send('Itu khusus di grup.'); return; }
    target = jid;
  } else {
    target = targets(ctx)[0] || ctx.senderAlt || ctx.sender;
    const prot = await protectedReason(ctx, target);
    if (prot && numOf(target) !== numOf(ctx.senderAlt || ctx.sender)) {
      await send(`❌ Foto profil ${prot} tidak bisa diambil.`);
      return;
    }
  }
  const pic = await ctx.client.profile.getProfilePicture(target, 'image').catch(() => null);
  if (!pic?.url) { await send('❌ Tidak ada foto profil / disembunyikan privasi.'); return; }
  const spool = await ctx.net.spool(pic.url, { maxBytes: 2 * 1048576 });
  try {
    await ctx.ui.sendMedia(ctx.client, jid, {
      type: 'image', media: spool.path,
      mimetype: spool.contentType.startsWith('image/') ? spool.contentType : 'image/jpeg',
      caption: target.endsWith('@g.us') ? '🖼️ Foto grup' : `🖼️ Foto profil @${numOf(target)}`,
      mentions: target.endsWith('@g.us') ? undefined : [target],
    });
  } finally { spool.cleanup(); }
  void prefix;
}

