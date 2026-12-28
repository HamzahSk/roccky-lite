// commands: gclink, revokelink
// description: link invite grup / reset link (admin)
import { adminPreamble } from '../../lib/core/group-moderation.js';

export default {
  commands: ['gclink', 'revokelink'],
  category: 'admin',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await adminPreamble(ctx, send)) return;

    if (command === 'gclink' || command === 'revokelink') {
      const code = command === 'gclink'
        ? await client.group.queryInviteCode(jid)
        : (await client.group.revokeInvite(jid))?.code;
      await send(`🔗 *Link grup*${command === 'revokelink' ? ' (baru, link lama mati)' : ''}:\nhttps://chat.whatsapp.com/${code}`);
      return;
    }
  },
};
