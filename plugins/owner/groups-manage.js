// commands: groups
// description: kelola grup bot: close/open/mute/link/leave/sewa (partner)
import { manageGate, numOf } from '../../lib/core/manage-shared.js';

const OWNER_ONLY = new Set([]);

export default {
  commands: ['groups'],
  category: 'owner',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await manageGate(ctx, send, OWNER_ONLY)) return;

    // --- partner: kelola grup ---------------------------------------------
    if (command === 'groups') return groupsCmd(ctx, send, arg);
  },
};

async function groupsCmd(ctx, send, arg) {
  const { client, jid, prefix } = ctx;
  const listKey = `groupsList:${numOf(ctx.senderAlt || ctx.sender)}`;
  const tokens = arg.split(/\s+/).filter(Boolean);
  if (!tokens.length) {
    const groups = await client.group.queryAllGroups().catch(() => []);
    const shown = (groups || []).slice(0, 50);
    if (!shown.length) { await send('Bot belum ikut grup mana pun.'); return; }
    ctx.state.set(listKey, {
      exp: Date.now() + 10 * 60_000,
      jids: shown.map((g) => g.jid),
    });
    await send([
      `👥 *Grup bot* (${groups.length})`,
      ...shown.map((g, i) => `${i + 1}. ${g.subject || '(tanpa nama)'} — ${g.size ?? g.participants?.length ?? '?'} anggota`),
      '',
      `Kelola: ${prefix}groups <nomor> close|open|mute|unmute|link|leave|reset|<durasi sewa mis. 30d>`,
    ].join('\n'));
    return;
  }
  const saved = ctx.state.get(listKey, null);
  const idx = Number(tokens[0]) - 1;
  const groupJid = saved && saved.exp > Date.now() ? saved.jids[idx] : null;
  const option = (tokens[1] || '').toLowerCase();
  if (!groupJid || !option) {
    await send(`Lihat daftar dulu: ${prefix}groups — lalu ${prefix}groups <nomor> <close|open|mute|unmute|link|leave|reset|30d>`);
    return;
  }
  const notify = (msg) => client.message.send(groupJid, msg).catch(() => {});
  if (option === 'close' || option === 'open') {
    await client.group.setSetting(groupJid, 'announcement', option === 'close');
    await notify(option === 'close' ? '📣 Grup ditutup oleh staff bot.' : '📣 Grup dibuka oleh staff bot.');
    await send(`✅ Grup ${option === 'close' ? 'ditutup' : 'dibuka'}.`);
  } else if (option === 'mute' || option === 'unmute') {
    const on = option === 'mute';
    ctx.state.set(`mute:${groupJid}`, on);
    ctx.db.groups.upsert(groupJid, { mute: on }).catch(() => {});
    ctx.db.chats.upsert(groupJid, { isGroup: true, mute: on }).catch(() => {});
    await notify(on ? '📣 Bot mute di grup ini oleh staff.' : '📣 Bot aktif lagi di grup ini.');
    await send(`✅ Bot ${on ? 'mute' : 'aktif'} di grup itu.`);
  } else if (option === 'link') {
    const code = await client.group.queryInviteCode(groupJid);
    await send(`🔗 https://chat.whatsapp.com/${code}`);
  } else if (option === 'leave') {
    if ((tokens[2] || '').toLowerCase() !== 'confirm') {
      const body = `⚠️ Bot keluar dari grup nomor ${idx + 1}? Ketik ${prefix}groups ${idx + 1} leave confirm`;
      try {
        await ctx.ui.sendButtons(client, jid, {
          text: body, footer: 'roccky-lite',
          buttons: [{ text: '👋 Ya, keluar', id: `${prefix}groups ${idx + 1} leave confirm` }],
        });
      } catch { await send(body); }
      return;
    }
    await notify('👋 Bot pamit keluar. Sampai jumpa!');
    await client.group.leaveGroup([groupJid]);
    await send('✅ Bot keluar dari grup itu.');
  } else if (option === 'reset') {
    await ctx.events.clearRent(groupJid);
    await notify('📣 Durasi bot di grup ini direset (tanpa batas sewa).');
    await send('✅ Sewa grup direset.');
  } else {
    const ms = ctx.events.parseDuration(option);
    if (ms === undefined) {
      await send(`Opsi tidak dikenal. Pakai close|open|mute|unmute|link|leave|reset|<durasi mis. 30d>`);
      return;
    }
    const doc = await ctx.events.setRent(groupJid, ms, ctx.senderAlt || ctx.sender);
    await notify(`📣 Sewa bot di grup ini aktif ${ms == null ? 'permanen' : `sampai ${ctx.events.fmtDate(doc.rentUntil)}`}.`);
    await send(`✅ Sewa grup diatur ${ms == null ? 'permanen' : `sampai ${ctx.events.fmtDate(doc.rentUntil)}`}.`);
  }
}
