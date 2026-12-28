// commands: groupinfo
// description: info grup + status toggle

export default {
  commands: ['groupinfo'],
  category: 'group',
  async run(ctx) {
    const { client, jid, command, text, state, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    if (!jid.endsWith('@g.us')) { await send('Command ini khusus grup.'); return; }

    if (command === 'groupinfo') {
      const meta = await client.group.queryGroupMetadata(jid);
      const admins = meta.participants.filter((p) => p.isAdmin || p.isSuperAdmin).length;
      await send([
        `👥 *${meta.subject}*`,
        meta.desc ? `📝 ${meta.desc.slice(0, 300)}` : null,
        `👤 Anggota: ${meta.size ?? meta.participants.length} • Admin: ${admins}`,
        `🔗 Antilink: ${state.get(`antilink:${jid}`, false) ? 'ON' : 'OFF'} • Welcome: ${state.get(`welcome:${jid}`, false) ? 'ON' : 'OFF'} • Goodbye: ${state.get(`goodbye:${jid}`, false) ? 'ON' : 'OFF'}`,
      ].filter(Boolean).join('\n'));
      return;
    }
  },
};
