// commands: accjoin, joinreq, rejjoin
// description: permintaan join grup: lihat/setujui/tolak (admin)
import { adminPreamble, numOf } from '../../lib/core/group-moderation.js';

export default {
  commands: ['accjoin', 'joinreq', 'rejjoin'],
  category: 'admin',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await adminPreamble(ctx, send)) return;

    if (['joinreq', 'accjoin', 'rejjoin'].includes(command)) {
      const requests = await client.group.queryMembershipApprovalRequests(jid);
      if (command === 'joinreq') {
        if (!requests?.length) { await send('📩 Tidak ada permintaan join yang menunggu.'); return; }
        const lines = requests.slice(0, 20).map((r, i) =>
          `${i + 1}. @${numOf(r.requestorPhone || r.jid)} — ${prefix}accjoin ${i + 1} / ${prefix}rejjoin ${i + 1}`);
        const body = `📩 *Permintaan join* (${requests.length})\n${lines.join('\n')}`;
        try {
          await ctx.ui.sendList(client, jid, {
            text: body, footer: 'roccky-lite', buttonTitle: 'Proses',
            sections: [{
              title: 'Setujui',
              rows: requests.slice(0, 10).map((r, i) => ({
                title: `✅ Setujui @${numOf(r.requestorPhone || r.jid)}`,
                description: `permintaan ${i + 1}`, id: `${prefix}accjoin ${i + 1}`,
              })),
            }, {
              title: 'Tolak',
              rows: requests.slice(0, 10).map((r, i) => ({
                title: `❌ Tolak @${numOf(r.requestorPhone || r.jid)}`,
                description: `permintaan ${i + 1}`, id: `${prefix}rejjoin ${i + 1}`,
              })),
            }],
          });
        } catch { await send(body); }
        return;
      }
      const idx = Number(arg) - 1;
      const byNum = requests?.find((r) => numOf(r.requestorPhone || r.jid) === numOf(arg));
      const target = byNum || requests?.[idx];
      if (!target) { await send(`Permintaan tidak ketemu. Lihat ${prefix}joinreq lalu pakai nomornya.`); return; }
      const targetJid = target.jid;
      if (command === 'accjoin') await client.group.approveMembershipRequests(jid, [targetJid]);
      else await client.group.rejectMembershipRequests(jid, [targetJid]);
      const shown = target.requestorPhone || targetJid;
      await send(`${command === 'accjoin' ? '✅ Disetujui' : '❌ Ditolak'}: @${numOf(shown)}`, { mentions: [shown] });
      return;
    }
  },
};
