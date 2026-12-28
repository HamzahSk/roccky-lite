// commands: broadcast, broadcastgc, broadcastgcsw, jobs, setlimit, addlimit, dellimit, setchname, setchdesc, setchpp, setpremprice, setprempayment, +partner, -partner, -user, ban, block, unban, upsw, groups, +limit, -limit, +premium, -premium, +cmdstic, -cmdstic, playch, playvidch, ptvch, upch
// category: manage
// description: broadcast/limit/premium/partner/channel (owner & partner)
// Porting owner-aman + partner roccky_bot. OWNER-BAHAYA (backup/restore/
// update/setconfig/saveplugin/dll) sengaja TIDAK diporting. Partner =
// db.users.partner (diatur owner via +partner/-partner).
// Catatan jujur: ban = flag db + gate di plugin admin/manage; gate global
// semua command butuh host (hook onMessage hanya grup ber-link dan return
// hook tidak menghentikan dispatch). +cmdstic tersimpan tapi trigger
// sticker butuh dispatch host (pesan sticker tanpa teks dibuang sebelum
// hook). playch/playvidch/ptvch menerima URL media langsung / media
// dikutip; pencarian+download YouTube belum terhubung (batch explore).
import { rmSync } from 'node:fs';

const numOf = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
const OWNER_CMDS = new Set(['broadcast', 'broadcastgc', 'broadcastgcsw', 'jobs',
  'setlimit', 'addlimit', 'dellimit', 'setchname', 'setchdesc', 'setchpp',
  'setpremprice', 'setprempayment', '+partner', '-partner', '-user', 'ban',
  'block', 'unban', 'upsw']);
const PREM_PACKAGES = [
  { id: '7', label: '7 hari' }, { id: '30', label: '30 hari' },
  { id: '90', label: '90 hari' }, { id: 'permanent', label: 'permanen' },
];
// Broadcast berjalan (satu saja) agar .jobs bisa melihat/membatalkan.
let broadcastJob = null; // {kind,total,sent,failed,cancelled,startedAt}

function targetOf(ctx) {
  const { id, rest } = ctx.events.resolveTarget(ctx);
  return { id, rest: String(rest || '').trim() };
}
async function protectedReason(ctx, targetJid) {
  const n = numOf(targetJid);
  if (ctx.config.owner && n === ctx.config.owner) return 'owner';
  if (ctx.config.phone && n === ctx.config.phone) return 'bot';
  return '';
}
const MEDIA_FIELDS = [
  ['imageMessage', 'image'], ['videoMessage', 'video'], ['audioMessage', 'audio'],
  ['stickerMessage', 'sticker'], ['documentMessage', 'document'], ['ptvMessage', 'ptv'],
];
function unwrap(msg) {
  let m = msg || {};
  for (let i = 0; i < 4; i += 1) {
    const inner = m.ephemeralMessage?.message || m.viewOnceMessage?.message
      || m.viewOnceMessageV2?.message || m.groupStatusMessageV2?.message
      || m.documentWithCaptionMessage?.message;
    if (!inner) break;
    m = inner;
  }
  return m;
}
function mediaOf(msg) {
  const m = unwrap(msg);
  for (const [field, kind] of MEDIA_FIELDS) {
    if (m[field]) return { field, kind, node: m[field] };
  }
  return null;
}
function quotedOf(ctx) {
  const m = ctx.event?.message || {};
  const ci = m.extendedTextMessage?.contextInfo || m.imageMessage?.contextInfo
    || m.videoMessage?.contextInfo || m.documentMessage?.contextInfo || {};
  return ci.quotedMessage || null;
}
async function downloadMedia(ctx, { maxBytes = 16 * 1048576 } = {}) {
  const found = mediaOf(quotedOf(ctx)) || mediaOf(ctx.event?.message);
  if (!found) return null;
  const path = ctx.net.tmpPath('.media');
  try {
    await ctx.client.message.downloadToFile({ [found.field]: found.node }, path, { maxBytes });
  } catch (error) {
    rmSync(path, { force: true });
    throw error;
  }
  return {
    path, kind: found.kind, mimetype: found.node.mimetype || '',
    caption: found.node.caption || '', ptt: Boolean(found.node.ptt),
    cleanup: () => rmSync(path, { force: true }),
  };
}
async function imageJpegBytes(ctx, path, size = 640) {
  const out = ctx.net.tmpPath('.jpg');
  try {
    await new Bun.Image(await Bun.file(path).arrayBuffer()).resize(size, size).jpeg().write(out);
    return new Uint8Array(await Bun.file(out).arrayBuffer());
  } finally { rmSync(out, { force: true }); }
}
// Channel tujuan: token pertama berupa JID newsletter menang, selain itu
// settings.newsletterId (diisi owner lewat setchname/setchdesc/setchpp
// dengan JID eksplisit, karena .setchid termasuk OWNER-BAHAYA).
async function channelOf(ctx, { save = false } = {}) {
  const tokens = String(ctx.text || '').trim().split(/\s+/).filter(Boolean);
  const first = tokens[0] || '';
  if (/^\d+@newsletter$/.test(first)) {
    if (save) await ctx.db.settings.set('newsletterId', first);
    return { id: first, rest: tokens.slice(1).join(' ') };
  }
  const id = await ctx.db.settings.get('newsletterId', '');
  return { id: /^\d+@newsletter$/.test(id || '') ? id : '', rest: String(ctx.text || '').trim() };
}
async function composePremInfo(ctx) {
  const prices = await ctx.db.settings.get('premPrices', {});
  const payment = await ctx.db.settings.get('premPayment', '');
  const lines = PREM_PACKAGES
    .filter((p) => prices?.[p.id])
    .map((p) => `• Premium ${p.label}: ${prices[p.id]}`);
  const info = [...lines, payment ? `Pembayaran: ${payment}` : '']
    .filter(Boolean).join('\n');
  await ctx.db.settings.set('premInfo', info); // dibaca .buyprem (basic.js)
  return info;
}
const fmtPrice = (raw) => {
  const n = Number(String(raw).replace(/[^\d]/g, ''));
  return n > 0 ? `Rp${n.toLocaleString('id-ID')}` : String(raw).slice(0, 40);
};

export default {
  commands: ['broadcast', 'broadcastgc', 'broadcastgcsw', 'jobs', 'setlimit',
    'addlimit', 'dellimit', 'setchname', 'setchdesc', 'setchpp', 'setpremprice',
    'setprempayment', '+partner', '-partner', '-user', 'ban', 'block', 'unban',
    'upsw', 'groups', '+limit', '-limit', '+premium', '-premium', '+cmdstic',
    '-cmdstic', 'playch', 'playvidch', 'ptvch', 'upch'],
  category: 'manage',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    const senderJid = ctx.senderAlt || ctx.sender;
    const me = await ctx.db.users.get(senderJid).catch(() => null);
    const isPartner = Boolean(me?.partner);

    if (OWNER_CMDS.has(command) && !ctx.isOwner) {
      await send(ctx.config.owner
        ? 'Command ini khusus owner.'
        : 'Owner belum diset (env OWNER_NUMBER) — command owner mati.');
      return;
    }
    if (!OWNER_CMDS.has(command) && !ctx.isOwner && !isPartner) {
      await send('Command ini khusus partner/owner.');
      return;
    }
    if (!ctx.isOwner && me?.banned) {
      await send('⛔ Kamu di-ban dari bot ini. Hubungi owner.');
      return;
    }

    // --- broadcast (konfirmasi tombol + throttle) -----------------------
    if (['broadcast', 'broadcastgc', 'broadcastgcsw'].includes(command)) {
      return broadcast(ctx, send, command, arg);
    }
    if (command === 'jobs') {
      const sub = arg.toLowerCase();
      if (['batal', 'cancel'].includes(sub)) {
        if (!broadcastJob) { await send('Tidak ada broadcast berjalan.'); return; }
        broadcastJob.cancelled = true;
        await send('🛑 Broadcast dibatalkan (berhenti setelah penerima saat ini).');
        return;
      }
      const q = ctx.host.queueStats();
      await send([
        '🧾 *Jobs roccky-lite*',
        broadcastJob
          ? `📣 Broadcast ${broadcastJob.kind}: ${broadcastJob.sent} terkirim, ${broadcastJob.failed} gagal, dari ${broadcastJob.total} (jalan ${Math.round((Date.now() - broadcastJob.startedAt) / 1000)} dtk). Batal: ${prefix}jobs batal`
          : '📣 Tidak ada broadcast berjalan.',
        `Antrean command: jalan ${q.running}/${q.concurrency} • tunggu ${q.waiting}/${q.cap} • selesai ${q.done} • ditolak ${q.rejected}`,
        `Plugin termuat ${ctx.registry.loadedCount()}/${ctx.registry.entries.length} file • uptime ${Math.floor(process.uptime() / 60)} mnt`,
        'Catatan: lite tidak punya job persisten lintas restart (render dsb. di luar scope lite).',
      ].join('\n'));
      return;
    }

    // --- limit (owner & partner berbagi logika) --------------------------
    if (['setlimit', 'addlimit', 'dellimit', '+limit', '-limit'].includes(command)) {
      const { id, rest } = targetOf(ctx);
      const amount = Number((rest.match(/\d+/) || [])[0]);
      if (!id || !Number.isSafeInteger(amount) || amount < 0 || amount > 999_999) {
        await send(`Pakai: ${prefix}${command} @tag/628xxx <jumlah 0-999999> (atau reply pesan target)`);
        return;
      }
      const u = await ctx.db.users.get(id);
      const balance = command === 'setlimit' ? amount
        : ['addlimit', '+limit'].includes(command)
          ? Math.min(999_999, (u.limit || 0) + amount)
          : Math.max(0, (u.limit || 0) - amount);
      await ctx.db.users.upsert(id, { limit: balance });
      await send(`🎟️ Limit @${numOf(id)} sekarang *${balance}*.`, { mentions: [id] });
      return;
    }

    // --- channel: nama/desc/foto (owner) ---------------------------------
    if (['setchname', 'setchdesc', 'setchpp'].includes(command)) {
      const { id: ch, rest } = await channelOf(ctx, { save: true });
      if (!ch) {
        await send(`Channel belum diset. Pakai sekali dengan JID-nya: ${prefix}${command} 120363xxx@newsletter <nilai> — JID tersimpan untuk berikutnya.`);
        return;
      }
      if (command === 'setchpp') {
        const media = await downloadMedia(ctx, { maxBytes: 5 * 1048576 }).catch(() => null);
        if (!media || media.kind !== 'image') {
          media?.cleanup();
          await send(`Reply/kirim gambar dengan caption ${prefix}setchpp`);
          return;
        }
        try {
          await client.newsletter.update(ch, { picture: await imageJpegBytes(ctx, media.path) });
          await send('✅ Foto channel diganti.');
        } finally { media.cleanup(); }
        return;
      }
      const isName = command === 'setchname';
      if (!rest) { await send(`Pakai: ${prefix}${command} [jid@newsletter] <${isName ? 'nama, maks 100' : 'deskripsi, maks 1000'}>`); return; }
      if (rest.length > (isName ? 100 : 1000)) { await send(`❌ Maks ${isName ? 100 : 1000} karakter.`); return; }
      await client.newsletter.update(ch, isName ? { name: rest } : { description: rest });
      await send(isName ? `✅ Nama channel diganti: *${rest}*` : '✅ Deskripsi channel diperbarui.');
      return;
    }

    // --- harga & pembayaran premium (owner) ------------------------------
    if (command === 'setpremprice' || command === 'setprempayment') {
      if (command === 'setprempayment') {
        if (!arg) {
          const cur = await ctx.db.settings.get('premPayment', '');
          await send(`Pakai: ${prefix}setprempayment <info pembayaran> (ketik "hapus" untuk mengosongkan)${cur ? `\nSaat ini: ${cur}` : '\nSaat ini belum diatur.'}`);
          return;
        }
        await ctx.db.settings.set('premPayment',
          arg.toLowerCase() === 'hapus' ? '' : arg.slice(0, 500));
        await composePremInfo(ctx);
        await send(arg.toLowerCase() === 'hapus'
          ? '✅ Info pembayaran premium dikosongkan.'
          : `✅ Info pembayaran premium diatur: ${arg.slice(0, 500)}`);
        return;
      }
      const [pkgToken, ...priceParts] = arg.split(/\s+/);
      const pkg = PREM_PACKAGES.find((p) =>
        p.id === String(pkgToken || '').toLowerCase().replace(/d$/, '')
        || (['permanen', 'permanent'].includes(String(pkgToken || '').toLowerCase()) && p.id === 'permanent'));
      const price = priceParts.join(' ').trim();
      if (!pkg || !price) {
        const prices = await ctx.db.settings.get('premPrices', {});
        await send(`Pakai: ${prefix}setpremprice <7|30|90|permanen> <harga> (harga "hapus" untuk mengosongkan)\nHarga saat ini:\n${PREM_PACKAGES.map((p) => `• ${p.label}: ${prices?.[p.id] || 'belum diatur'}`).join('\n')}`);
        return;
      }
      const prices = { ...(await ctx.db.settings.get('premPrices', {})) };
      if (price.toLowerCase() === 'hapus') delete prices[pkg.id];
      else prices[pkg.id] = fmtPrice(price);
      await ctx.db.settings.set('premPrices', prices);
      await composePremInfo(ctx);
      await send(prices[pkg.id]
        ? `✅ Harga premium ${pkg.label}: ${prices[pkg.id]} (tampil di ${prefix}buyprem).`
        : `✅ Harga premium ${pkg.label} dikosongkan.`);
      return;
    }

    // --- partner / user / ban / block (owner) ----------------------------
    if (['+partner', '-partner', '-user', 'ban', 'block', 'unban'].includes(command)) {
      const { id, rest } = targetOf(ctx);
      if (!id) { await send(`Pakai: ${prefix}${command} @tag / 628xxx / reply pesan`); return; }
      const prot = await protectedReason(ctx, id);
      if (prot) { await send(`❌ Tidak bisa mengelola data ${prot}.`); return; }
      const u = await ctx.db.users.get(id);
      if (command === '+partner' || command === '-partner') {
        const on = command === '+partner';
        if (Boolean(u.partner) === on) {
          await send(on ? `@${numOf(id)} sudah partner.` : `@${numOf(id)} bukan partner.`, { mentions: [id] });
          return;
        }
        await ctx.db.users.upsert(id, { partner: on });
        await send(on
          ? `🤝 @${numOf(id)} sekarang partner (bisa ${prefix}groups, ${prefix}+limit, ${prefix}+premium, ${prefix}upch, dll).`
          : `🤝 @${numOf(id)} bukan partner lagi.`, { mentions: [id] });
        return;
      }
      if (command === 'ban' || command === 'unban') {
        const on = command === 'ban';
        if (Boolean(u.banned) === on) {
          await send(on ? `@${numOf(id)} sudah di-ban.` : `@${numOf(id)} tidak di-ban.`, { mentions: [id] });
          return;
        }
        await ctx.db.users.upsert(id, { banned: on });
        await send(on
          ? `⛔ @${numOf(id)} di-ban. Command admin/manage menolaknya dan pesannya di grup di-revoke bila sampai hook; gate semua plugin butuh host.`
          : `✅ Ban @${numOf(id)} dicabut.`, { mentions: [id] });
        return;
      }
      if (command === 'block') {
        await client.privacy.blockUser(id);
        await send(`🚫 @${numOf(id)} diblokir. Buka lagi: ${prefix}unblock ${numOf(id)}`, { mentions: [id] });
        return;
      }
      // -user: reset data user (konfirmasi tombol/teks).
      if (rest.toLowerCase() !== 'confirm') {
        const body = `⚠️ Reset semua data @${numOf(id)} (limit/premium/partner/ban/xp)? Ketik ${prefix}-user ${numOf(id)} confirm`;
        try {
          await ctx.ui.sendButtons(client, jid, {
            text: body, footer: 'roccky-lite',
            buttons: [{ text: '🗑️ Ya, reset', id: `${prefix}-user ${numOf(id)} confirm` }],
            mentions: [id],
          });
        } catch { await send(body, { mentions: [id] }); }
        return;
      }
      await ctx.db.users.upsert(id, {
        name: '', premium: false, premiumUntil: 0, limit: 20, xp: 0, level: 1,
        money: 0, banned: false, warn: 0, registered: false, partner: false,
        commandCount: 0, limitDate: '', premiumRemindedFor: 0, afk: -1, afkReason: '',
      });
      await send(`🗑️ Data @${numOf(id)} direset.`, { mentions: [id] });
      return;
    }

    // --- upload status WA (owner) -----------------------------------------
    if (command === 'upsw') {
      const media = await downloadMedia(ctx).catch(() => null);
      if (!media && !arg) {
        await send(`Pakai: ${prefix}upsw <teks>, atau reply media dengan ${prefix}upsw [caption]`);
        return;
      }
      try {
        const recipients = await statusRecipients(ctx);
        if (!recipients.length) {
          await send('❌ Tidak ada penerima status (bot belum ikut grup mana pun untuk daftar kontak).');
          return;
        }
        const content = media
          ? ctx.ui.mediaMessage({
            type: media.kind === 'sticker' ? 'image' : media.kind,
            media: media.path, mimetype: media.mimetype || undefined,
            caption: arg || media.caption || undefined,
            ptt: media.kind === 'audio' ? media.ptt : undefined,
          })
          : arg;
        await client.status.send({ content, recipients });
        await send(`✅ Status terkirim ke ${recipients.length} penerima (peserta grup yang bot ikuti).`);
      } finally { media?.cleanup(); }
      return;
    }

    // --- partner: kelola grup ---------------------------------------------
    if (command === 'groups') return groupsCmd(ctx, send, arg);

    // --- partner: premium --------------------------------------------------
    if (command === '+premium' || command === '-premium') {
      const { id, rest } = targetOf(ctx);
      if (!id) { await send(`Pakai: ${prefix}${command} @tag/628xxx ${command === '+premium' ? '<7d/30d/1y/permanent>' : ''}`); return; }
      const prot = await protectedReason(ctx, id);
      if (prot) { await send(`❌ ${prot} sudah akses tanpa batas.`); return; }
      if (command === '-premium') {
        await ctx.events.revokePremium(id);
        await send(`⭐ Premium @${numOf(id)} dicabut.`, { mentions: [id] });
        client.message.send(id, '⭐ Akses premium kamu telah dicabut.').catch(() => {});
        return;
      }
      const ms = ctx.events.parseDuration(rest.split(/\s+/)[0]);
      if (ms === undefined) {
        await send(`Durasi tidak valid. Contoh: ${prefix}+premium @tag 30d (atau 7d/12h/1y/permanent)`);
        return;
      }
      const doc = await ctx.events.grantPremium(id, ms);
      await send(`⭐ @${numOf(id)} premium ${ms == null ? '*permanen*' : `sampai *${ctx.events.fmtDate(doc.premiumUntil)}* (sisa ${ctx.events.fmtRemaining(doc.premiumUntil - Date.now())})`}.`,
        { mentions: [id] });
      client.message.send(id, `⭐ Kamu sekarang *premium* ${ms == null ? 'permanen' : `sampai ${ctx.events.fmtDate(doc.premiumUntil)}`}!`).catch(() => {});
      return;
    }

    // --- partner: command dari sticker -------------------------------------
    if (command === '+cmdstic' || command === '-cmdstic') {
      const stored = { ...(await ctx.db.settings.get('stickerCommands', {})) };
      if (command === '+cmdstic' && arg.toLowerCase() === 'list') {
        const entries = Object.entries(stored);
        await send(entries.length
          ? `🩹 *Sticker command* (${entries.length})\n${entries.map(([, v], i) => `${i + 1}. ${v}`).join('\n')}`
          : 'Belum ada sticker command tersimpan.');
        return;
      }
      const quoted = quotedOf(ctx);
      const sticker = unwrap(quoted).stickerMessage;
      if (!sticker?.fileSha256) {
        await send(`Reply sticker dengan ${prefix}${command}${command === '+cmdstic' ? ` ${prefix}menu` : ''}`);
        return;
      }
      const hash = Buffer.from(sticker.fileSha256).toString('base64');
      if (command === '-cmdstic') {
        if (!(hash in stored)) { await send('❌ Sticker itu tidak punya command tersimpan.'); return; }
        delete stored[hash];
        await ctx.db.settings.set('stickerCommands', stored);
        await send('✅ Sticker command dihapus.');
        return;
      }
      const body = arg;
      const cmdName = body.startsWith(prefix)
        ? body.slice(prefix.length).split(/\s+/)[0].toLowerCase() : '';
      if (!cmdName || !ctx.registry.has(cmdName)) {
        await send(`Pakai: reply sticker dengan ${prefix}+cmdstic ${prefix}<command yang ada>, contoh ${prefix}+cmdstic ${prefix}ping`);
        return;
      }
      stored[hash] = body.slice(0, 200);
      await ctx.db.settings.set('stickerCommands', stored);
      await send(`✅ Sticker command disimpan: sticker ini → ${body}\nCatatan: trigger otomatis butuh host meneruskan pesan sticker ke plugin (sekarang pesan tanpa teks dibuang sebelum hook), jadi belum jalan sampai integrasi host.`);
      return;
    }

    // --- partner: upload channel -------------------------------------------
    if (['playch', 'playvidch', 'ptvch', 'upch'].includes(command)) {
      const { id: ch, rest } = await channelOf(ctx);
      if (!ch) {
        await send(`Channel belum diset. Owner set sekali via ${prefix}setchname 120363xxx@newsletter <nama>, atau sertakan JID: ${prefix}${command} 120363xxx@newsletter <isi>`);
        return;
      }
      const wantType = { playch: 'audio', playvidch: 'video', ptvch: 'ptv' }[command];
      const media = await downloadMedia(ctx).catch(() => null);
      const urlMatch = rest.match(/^https?:\/\/\S+/);
      let spool = null;
      try {
        if (media) {
          await client.newsletter.send(ch, ctx.ui.mediaMessage({
            type: wantType || (media.kind === 'sticker' ? 'sticker' : media.kind),
            media: media.path, mimetype: media.mimetype || undefined,
            caption: rest || media.caption || undefined,
            ptt: command === 'playch' ? true : undefined,
          }));
        } else if (urlMatch) {
          spool = await ctx.net.spool(urlMatch[0], { maxBytes: ctx.config.mediaMaxBytes });
          const ct = spool.contentType || '';
          const kind = wantType || (/^image\//.test(ct) ? 'image'
            : /^video\//.test(ct) ? 'video' : /^audio\//.test(ct) ? 'audio' : 'document');
          await client.newsletter.send(ch, ctx.ui.mediaMessage({
            type: kind, media: spool.path, mimetype: ct || undefined,
            caption: rest.slice(urlMatch[0].length).trim() || undefined,
            ptt: command === 'playch' ? true : undefined,
          }));
        } else if (command === 'upch' && rest) {
          await client.newsletter.send(ch, rest);
        } else if (command === 'upch') {
          await send(`Pakai: ${prefix}upch <teks / url media>, atau reply media dengan ${prefix}upch [caption]`);
          return;
        } else {
          await send(`🎵 Pencarian+download YouTube untuk ${prefix}${command} belum terhubung di lite (batch explore). Sementara: reply media atau beri URL media langsung, contoh ${prefix}${command} https://…/lagu.mp3`);
          return;
        }
        await send(`✅ Terkirim ke channel (${command}).`);
      } finally {
        media?.cleanup();
        spool?.cleanup();
      }
    }
  },
};

async function statusRecipients(ctx) {
  const groups = await ctx.client.group.queryAllGroups().catch(() => []);
  const seen = new Set();
  for (const g of groups || []) {
    for (const p of g.participants || []) {
      const n = numOf(p.phoneNumber || p.jid);
      if (n && n !== ctx.config.phone) seen.add(`${n}@s.whatsapp.net`);
      if (seen.size >= 512) return [...seen];
    }
  }
  return [...seen];
}

async function broadcast(ctx, send, command, arg) {
  const { client, jid, prefix } = ctx;
  const pendingKey = `bcPending:${numOf(ctx.senderAlt || ctx.sender)}`;
  const lower = arg.toLowerCase();

  if (lower === 'batal' || lower === 'cancel') {
    ctx.state.del(pendingKey);
    await send('Broadcast dibatalkan sebelum kirim.');
    return;
  }
  if (lower === 'confirm' || lower === 'kirim') {
    const pending = ctx.state.get(pendingKey, null);
    if (!pending || pending.exp < Date.now() || pending.kind !== command) {
      await send(`Tidak ada broadcast ${command} yang menunggu konfirmasi (atau sudah kedaluwarsa 5 menit). Mulai lagi: ${prefix}${command} <teks>`);
      return;
    }
    ctx.state.del(pendingKey);
    if (broadcastJob) { await send('📣 Broadcast lain sedang berjalan. Lihat .jobs'); return; }
    await runBroadcast(ctx, send, pending);
    return;
  }

  const media = await downloadMedia(ctx).catch(() => null);
  const body = arg || media?.caption || '';
  if (!body && !media) {
    await send(`Pakai: ${prefix}${command} <teks>, atau reply media dengan ${prefix}${command} [caption]. Nanti ada konfirmasi tombol sebelum kirim.`);
    return;
  }
  // Media dikutip tidak bisa disimpan di state: untuk broadcast media,
  // konfirmasi membawa teks saja tidak cukup — minta kirim ulang dengan
  // kata confirm sambil reply media yang sama.
  if (media) {
    media.cleanup();
    if (broadcastJob) { await send('📣 Broadcast lain sedang berjalan. Lihat .jobs'); return; }
    const recipients = await recipientsFor(ctx, command);
    const bodyText = `📣 Broadcast ${command} (media) ke *${recipients.length}* penerima?\nReply media yang sama dengan ${prefix}${command} confirm untuk kirim, atau abaikan untuk batal.`;
    ctx.state.set(pendingKey, {
      kind: command, text: body, media: true, exp: Date.now() + 5 * 60_000,
    });
    try {
      await ctx.ui.sendButtons(client, jid, {
        text: bodyText, footer: 'roccky-lite',
        buttons: [{ text: '❌ Batal', id: `${prefix}${command} batal` }],
      });
    } catch { await send(bodyText); }
    return;
  }
  const recipients = await recipientsFor(ctx, command);
  ctx.state.set(pendingKey, {
    kind: command, text: body, media: false, exp: Date.now() + 5 * 60_000,
  });
  const targetLabel = command === 'broadcast'
    ? 'peserta grup (DM)' : command === 'broadcastgc' ? 'grup' : 'status grup';
  const bodyText = [
    `📣 *Konfirmasi broadcast* ke ${recipients.length} ${targetLabel}:`,
    body.slice(0, 500),
    '',
    `Kirim: tombol di bawah / ketik ${prefix}${command} confirm`,
    `Batal: ${prefix}${command} batal (kedaluwarsa 5 menit)`,
  ].join('\n');
  try {
    await ctx.ui.sendButtons(client, jid, {
      text: bodyText, footer: 'roccky-lite',
      buttons: [
        { text: '📣 Kirim sekarang', id: `${prefix}${command} confirm` },
        { text: '❌ Batal', id: `${prefix}${command} batal` },
      ],
    });
  } catch { await send(bodyText); }
}

async function recipientsFor(ctx, command) {
  const groups = await ctx.client.group.queryAllGroups().catch(() => []);
  if (command === 'broadcastgc' || command === 'broadcastgcsw') {
    return (groups || []).map((g) => g.jid).filter(Boolean).slice(0, 300);
  }
  // DM broadcast: db lite tidak punya list semua user, jadi penerima =
  // peserta unik grup yang bot ikuti (pola roccky_bot), cap 300.
  const seen = new Set();
  for (const g of groups || []) {
    for (const p of g.participants || []) {
      const n = numOf(p.phoneNumber || p.jid);
      if (n && n !== ctx.config.phone && n !== ctx.config.owner) seen.add(`${n}@s.whatsapp.net`);
      if (seen.size >= 300) return [...seen];
    }
  }
  return [...seen];
}

async function runBroadcast(ctx, send, pending) {
  const { client, jid, prefix } = ctx;
  const command = pending.kind;
  const recipients = await recipientsFor(ctx, command);
  if (!recipients.length) { await send('❌ Tidak ada penerima broadcast.'); return; }
  const media = pending.media ? await downloadMedia(ctx).catch(() => null) : null;
  if (pending.media && !media) {
    await send('❌ Media broadcast tidak ketemu. Reply medianya lagi sambil confirm.');
    return;
  }
  const cooldownRaw = await ctx.db.settings.get('broadcastCooldownMs', 1500);
  const cooldown = Math.min(10_000, Math.max(500, Number(cooldownRaw) || 1500));
  broadcastJob = {
    kind: command, total: recipients.length, sent: 0, failed: 0,
    cancelled: false, startedAt: Date.now(),
  };
  const progress = await ctx.ui.sendProgress(client, jid,
    `📣 Broadcast ${command} ke ${recipients.length} penerima (jeda ${cooldown} ms)… 0/${recipients.length}`)
    .catch(() => null);
  try {
    for (const [i, target] of recipients.entries()) {
      if (broadcastJob.cancelled) break;
      try {
        if (command === 'broadcastgcsw') {
          await sendGroupStatus(ctx, target, { text: pending.text, media });
        } else if (media) {
          await ctx.ui.sendMedia(client, target, {
            type: media.kind, media: media.path,
            mimetype: media.mimetype || undefined,
            caption: pending.text || undefined,
          });
        } else {
          await client.message.send(target, `📣 *BROADCAST*\n${pending.text}`);
        }
        broadcastJob.sent += 1;
      } catch { broadcastJob.failed += 1; }
      if ((i + 1) % 20 === 0) {
        await progress?.update(`📣 Broadcast ${command}… ${i + 1}/${recipients.length} (gagal ${broadcastJob.failed})`);
      }
      if (i < recipients.length - 1 && !ctx.dry) await Bun.sleep(cooldown);
    }
  } finally {
    media?.cleanup();
  }
  const done = broadcastJob;
  broadcastJob = null;
  const summary = `📣 Broadcast ${command} ${done.cancelled ? 'dibatalkan' : 'selesai'}: ${done.sent} terkirim, ${done.failed} gagal, dari ${done.total}.`;
  if (progress) await progress.done(summary);
  else await send(summary);
  void prefix;
}

// Status grup mentah (sama seperti admin.js upgcsw; belum live).
async function sendGroupStatus(ctx, jid, { text, media }) {
  let inner;
  if (media) {
    const type = media.kind === 'audio' ? 'audio'
      : media.kind === 'video' || media.kind === 'ptv' ? 'video' : 'image';
    const up = await ctx.client.message.upload(media.path, {
      type, mimetype: media.mimetype || undefined,
    });
    inner = {
      [`${type}Message`]: {
        url: up.url, directPath: up.directPath, mediaKey: up.mediaKey,
        fileSha256: up.fileSha256, fileEncSha256: up.fileEncSha256,
        fileLength: up.fileLength, mediaKeyTimestamp: up.mediaKeyTimestamp,
        mimetype: up.mimetype || media.mimetype,
        ...(text && type !== 'audio' ? { caption: text } : {}),
      },
    };
  } else {
    inner = { extendedTextMessage: { text, backgroundArgb: 0xff128c7e } };
  }
  return ctx.client.message.send(jid, { groupStatusMessageV2: { message: inner } });
}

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
