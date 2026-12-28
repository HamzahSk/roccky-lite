// commands: sider
// description: daftar/keluarkan anggota tidak aktif (admin)
import { adminPreamble, meta, protectedReason, rememberKicked, numOf } from '../../lib/core/group-moderation.js';

const DAY = 86_400_000;

export default {
  commands: ['sider'],
  category: 'admin',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await adminPreamble(ctx, send)) return;

    if (command === 'sider') {
      const m = await meta(ctx);
      const now = Date.now();
      const candidates = (m.participants || [])
        .filter((p) => !p.isAdmin && !p.isSuperAdmin && (p.phoneNumber || p.jid))
        .slice(0, 200);
      const siders = [];
      for (let i = 0; i < candidates.length; i += 10) {
        const batch = candidates.slice(i, i + 10);
        const docs = await Promise.all(batch.map((p) =>
          ctx.db.users.get(p.phoneNumber || p.jid).catch(() => null)));
        for (const [k, p] of batch.entries()) {
          const target = p.phoneNumber || p.jid;
          if (await protectedReason(ctx, target)) continue;
          const u = docs[k];
          const unseen = !u || (!u.name && !u.commandCount && !u.limitDate);
          if (unseen || now - (u.lastSeen || 0) > 7 * DAY) siders.push(target);
        }
      }
      if (!siders.length) { await send('👀 Tidak ada sider (semua anggota tercatat aktif ≤7 hari).'); return; }
      const shown = siders.slice(0, 50);
      const listText = shown.map((t) => `@${numOf(t)}`).join(' ');
      if (arg.toLowerCase() !== '-y') {
        const body = `👀 *Sider* (${siders.length} anggota tidak tercatat aktif >7 hari / belum pernah chat sejak bot masuk):\n${listText}\n\nKeluarkan semua? Ketik ${prefix}sider -y`;
        try {
          await ctx.ui.sendButtons(client, jid, {
            text: body, footer: 'roccky-lite',
            buttons: [{ text: '👋 Keluarkan sider', id: `${prefix}sider -y` }],
            mentions: shown,
          });
        } catch { await send(body, { mentions: shown }); }
        return;
      }
      const results = await client.group.removeParticipants(jid, siders.slice(0, 50));
      let ok = 0;
      for (const [i, target] of siders.slice(0, 50).entries()) {
        if (results?.[i]?.status === 'ok' || results?.[i]?.code === 200) {
          ok += 1; rememberKicked(ctx, jid, target);
        }
      }
      await send(`👋 Sider dikeluarkan: ${ok}/${Math.min(siders.length, 50)}${siders.length > 50 ? ` (sisa ${siders.length - 50} jalankan lagi)` : ''}.`, { mentions: shown });
      return;
    }
  },
};
