// commands: antilink, welcome, goodbye, groupevent, sewa, groupinfo, tagall
// category: group
// description: antilink/welcome/goodbye/sewa grup, info grup, tagall (admin)
// hooks: message
// Moderasi ringan: toggle per grup di state (cache memori host), hook
// onMessage hanya dipanggil host untuk pesan grup mirip-link, onGroup
// hanya untuk event grup (jarang). Revoke/mention/metadata memakai API
// typed zapo-js 1.14.0 (terverifikasi di types, belum live).
const LINK_RE = /(https?:\/\/|www\.|chat\.whatsapp\.com\/|wa\.me\/|t\.me\/)/i;
const numOf = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');

async function isAdmin(ctx) {
  if (ctx.isOwner) return true;
  try {
    const meta = await ctx.client.group.queryGroupMetadata(ctx.jid);
    const me = numOf(ctx.sender);
    const alt = numOf(ctx.senderAlt);
    return meta.participants.some((p) => (p.isAdmin || p.isSuperAdmin)
      && (numOf(p.jid) === me || numOf(p.phoneNumber) === me || (alt && numOf(p.phoneNumber) === alt)));
  } catch { return false; }
}

export default {
  commands: ['antilink', 'welcome', 'goodbye', 'groupevent', 'sewa', 'groupinfo', 'tagall'],
  category: 'group',
  async run(ctx) {
    const { client, jid, command, text, state, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    if (!jid.endsWith('@g.us')) { await send('Command ini khusus grup.'); return; }

    if (['antilink', 'welcome', 'goodbye', 'groupevent'].includes(command)) {
      const key = `${command}:${jid}`;
      const arg = text.trim();
      const lower = arg.toLowerCase();
      // Template custom: .welcome set <teks @user @group @count @desc>
      if ((command === 'welcome' || command === 'goodbye') && lower.startsWith('set ')) {
        if (!(await isAdmin(ctx))) { await send('Hanya admin grup / owner yang bisa mengubah ini.'); return; }
        const tpl = arg.slice(4).trim().slice(0, 1000);
        if (!tpl) { await send(`Pakai: ${prefix}${command} set Halo @user, selamat datang di @group!`); return; }
        await ctx.db.groups.upsert(jid, { [`${command}Text`]: tpl });
        await send(`✅ Template ${command} disimpan. Placeholder: @user @group @count @desc`);
        return;
      }
      if (lower !== 'on' && lower !== 'off') {
        await send(`${command}: *${state.get(key, false) ? 'ON' : 'OFF'}* — pakai ${prefix}${command} on/off`
          + (command === 'welcome' || command === 'goodbye' ? ` atau ${prefix}${command} set <teks>` : ''));
        return;
      }
      if (!(await isAdmin(ctx))) { await send('Hanya admin grup / owner yang bisa mengubah ini.'); return; }
      state.set(key, lower === 'on');
      // Mirror toggle ke doc database (state kv tetap sumber cek cepat).
      ctx.db?.groups.upsert(jid, { [command]: lower === 'on' }).catch(() => {});
      ctx.db?.chats.upsert(jid, { isGroup: true, [command]: lower === 'on' }).catch(() => {});
      await send(`✅ ${command} ${lower.toUpperCase()} untuk grup ini.`);
      return;
    }

    if (command === 'sewa') {
      const [sub, dur] = text.trim().toLowerCase().split(/\s+/);
      const g = await ctx.db.groups.get(jid, { light: true });
      if (sub === 'cek' || !sub) {
        await send(g.rentUntil && g.rentUntil > Date.now()
          ? `🏠 Sewa grup ini aktif sampai *${ctx.events.fmtDate(g.rentUntil)}* (sisa ${ctx.events.fmtRemaining(g.rentUntil - Date.now())}).`
          : '🏠 Grup ini belum sewa / sewa sudah habis. Hubungi owner untuk sewa bot.');
        return;
      }
      if (!ctx.isOwner) { await send('Command sewa add/del khusus owner.'); return; }
      if (sub === 'add') {
        const ms = ctx.events.parseDuration(dur);
        if (ms === undefined) { await send(`Pakai: ${prefix}sewa add <7d/30d/1y/permanent>`); return; }
        const doc = await ctx.events.setRent(jid, ms, ctx.senderAlt || ctx.sender);
        await send(`🏠 Sewa grup aktif ${ms == null ? '*permanen*' : `sampai *${ctx.events.fmtDate(doc.rentUntil)}* (sisa ${ctx.events.fmtRemaining(doc.rentUntil - Date.now())})`}. Bot pamit keluar saat habis.`);
        return;
      }
      if (sub === 'del') {
        await ctx.events.clearRent(jid);
        await send('🏠 Sewa grup dihapus (bot tidak keluar otomatis).');
        return;
      }
      await send(`Pakai: ${prefix}sewa add <durasi> | ${prefix}sewa del | ${prefix}sewa cek`);
      return;
    }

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

  // Dipanggil host hanya untuk pesan grup mirip-link (atau semua pesan
  // bila features.hooksAllMessages). Toggle dicek dari cache state.
  async onMessage(ctx) {
    if (!ctx.state.get(`antilink:${ctx.jid}`, false)) return;
    if (!LINK_RE.test(ctx.text || '')) return;
    if (ctx.isOwner) return;
    // Admin bebas link: cek metadata hanya saat link benar-benar muncul.
    if (await isAdmin(ctx)) return;
    try {
      await ctx.client.message.send(ctx.jid, { type: 'revoke', target: ctx.event.key });
    } catch { /* bot bukan admin: revoke gagal, peringatan tetap jalan */ }
    await ctx.client.message.send(ctx.jid,
      `⚠️ @${numOf(ctx.senderAlt || ctx.sender)} link tidak diizinkan di grup ini (antilink ON).`,
      { mentions: [ctx.senderAlt || ctx.sender] });
  },

};
