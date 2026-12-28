// commands: tagall
// description: tag semua anggota (admin grup/owner)
import { isGroupAdmin as isAdmin, numOf } from '../../lib/core/group-moderation.js';

export default {
  commands: ['tagall'],
  category: 'group',
  async run(ctx) {
    const { client, jid, command, text, state, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    if (!jid.endsWith('@g.us')) { await send('Command ini khusus grup.'); return; }

    if (command === 'tagall') {
      if (!(await isAdmin(ctx))) { await send('Tagall khusus admin grup / owner.'); return; }
      const meta = await client.group.queryGroupMetadata(jid);
      // Cap mention agar pesan tidak raksasa di grup besar.
      const members = meta.participants.slice(0, 100);
      const mentions = members.map((p) => p.phoneNumber || p.jid);
      const body = members.map((p) => `@${numOf(p.phoneNumber || p.jid)}`).join(' ');
      await send(
        { type: 'text', text: `📣 ${text.trim() || 'Tag all'}\n${body}`, contextInfo: { mentionedJid: mentions } },
      );
    }
  },
};
