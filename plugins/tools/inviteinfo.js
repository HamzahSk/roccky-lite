// commands: inviteinfo
// description: info link invite grup WA
// Pecahan tools-extra.js lama; helper bersama lib/core/tools-shared.js.
import { clean, urlIn } from '../../lib/core/tools-shared.js';

export default {
  commands: ['inviteinfo'],
  async run(ctx) {
    const { client, jid, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();
    const code = (urlIn(arg) || arg).replace(/^https?:\/\/chat\.whatsapp\.com\//i, '')
      .split(/[/?#]/)[0].trim();
    if (!code) { await send(`Pakai: ${prefix}inviteinfo https://chat.whatsapp.com/AbCdEfGhIjK`); return; }
    if (typeof client.group?.queryGroupInviteInfo !== 'function') {
      await send('❌ Fitur info link grup tidak tersedia di client ini.');
      return;
    }
    const meta = await client.group.queryGroupInviteInfo(code);
    const lines = [`👥 *${clean(meta.subject, 100) || 'Grup'}*`];
    if (meta.size != null) lines.push(`Anggota: ${ctx.fmt.num(meta.size)}`);
    if (meta.desc) lines.push(`Deskripsi: ${clean(meta.desc, 300)}`);
    if (meta.membershipApprovalEnabled) lines.push('Perlu persetujuan admin untuk bergabung.');
    if (meta.hasPendingMembershipRequest) lines.push('Bot sudah meminta bergabung (menunggu persetujuan).');
    await send(lines.join('\n'));
    return;
  },
};
