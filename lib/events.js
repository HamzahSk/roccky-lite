// Events roccky-lite: anticall, welcome/goodbye, notifikasi grup,
// expiry premium & sewa grup. Adaptasi pola RTXZY-MD/roccky_bot,
// ditulis ulang super ringan untuk panel 562 MB / 35% CPU:
//
// - Scheduler expiry = SATU timer ke kejadian terdekat (unref),
//   tanpa setInterval polling. Tidak ada yang expiring = nol biaya.
// - Event call/grup jarang: semua kerja async fire-and-forget di
//   luar jalur pesan; template & toggle dibaca saat event saja.
// - zapo-js tidak punya rejectCall (signaling call read-only), jadi
//   anticall = peringatan teks (ter-throttle) + privacy.blockUser.
// - Sewa habis = pamit di grup lalu client.group.leaveGroup.
const DAY = 86_400_000;
const numOf = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
const mask = (jid) => { const n = numOf(jid); return n ? `${n.slice(0, 3)}…${n.slice(-2)}` : '?'; };

// Durasi: "30" (hari, gaya RTXZY), "7d", "12h", "30m", "2w", "1y",
// "permanent/permanen/selamanya" -> null (permanen). Invalid -> undefined.
export function parseDuration(token) {
  const t = String(token || '').trim().toLowerCase();
  if (['permanent', 'permanen', 'selamanya', 'lifetime'].includes(t)) return null;
  const m = /^(\d{1,5})(m|h|d|w|y)?$/.exec(t);
  if (!m) return undefined;
  const n = Number(m[1]);
  if (!n) return undefined;
  const unit = { m: 60_000, h: 3_600_000, d: DAY, w: 7 * DAY, y: 365 * DAY }[m[2] || 'd'];
  return Math.min(n * unit, 10 * 365 * DAY);
}

export function fmtRemaining(ms) {
  if (ms == null) return 'permanen';
  if (ms <= 0) return 'habis';
  const d = Math.floor(ms / DAY);
  const h = Math.floor((ms % DAY) / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return [d && `${d} hari`, h && `${h} jam`, !d && m && `${m} menit`].filter(Boolean).join(' ') || '<1 menit';
}

export const fmtDate = (ts) => new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Pontianak', day: 'numeric', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit',
}).format(new Date(ts)) + ' WIB';

export const isPremiumUser = (u, now = Date.now()) =>
  Boolean(u?.premium && (!u.premiumUntil || u.premiumUntil > now));

const DEFAULT_WELCOME = '👋 Selamat datang @user di *@group*!\n'
  + 'Kamu anggota ke-@count. Ketik .help untuk lihat command bot.';
const DEFAULT_GOODBYE = '👋 @user keluar dari *@group*. Sampai jumpa!';

export function createEvents({ db, state, config, getClient, nowFn = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const ownerJid = config.owner ? `${config.owner}@s.whatsapp.net` : '';
  const botNum = config.phone || '';
  const send = async (jid, content, opts) => {
    const client = getClient();
    if (!client || !jid) return;
    try { await client.message.send(jid, content, opts); } catch { /* event non-kritis */ }
  };

  // --- scheduler expiry: satu timer -------------------------------------
  let entries = []; // {at, kind, id, until}
  let timer = null;
  function arm() {
    if (timer) { clearTimer(timer); timer = null; }
    if (!entries.length) return;
    const wait = Math.max(0, Math.min(entries[0].at - nowFn(), 2_147_000_000));
    timer = setTimer(() => { timer = null; runDue().catch(() => {}); }, wait);
    timer.unref?.();
  }
  async function refresh() {
    const now = nowFn();
    const list = await db.listExpiring().catch(() => []);
    entries = [];
    for (const e of list) {
      if (e.until - DAY > now && e.remindedFor !== e.until) {
        entries.push({ at: e.until - DAY, kind: `${e.kind}-remind`, id: e.id, until: e.until });
      }
      entries.push({ at: e.until, kind: `${e.kind}-expire`, id: e.id, until: e.until });
    }
    entries.sort((a, b) => a.at - b.at);
    arm();
    return entries.length;
  }
  async function runDue() {
    const now = nowFn();
    const due = entries.filter((e) => e.at <= now);
    entries = entries.filter((e) => e.at > now);
    for (const e of due) {
      try { await fire(e); } catch (error) { console.error('[lite] event expiry gagal:', error.message); }
    }
    await refresh(); // jadwalkan ulang dari data terbaru
  }
  async function fire(e) {
    if (e.kind === 'premium-remind') {
      const u = await db.users.get(e.id);
      if (!isPremiumUser(u, nowFn()) || u.premiumUntil !== e.until) return;
      await db.users.upsert(e.id, { premiumRemindedFor: e.until });
      await send(e.id, `⏰ Premium kamu berakhir besok (${fmtDate(e.until)}). `
        + `Perpanjang lewat owner ya — ketik ${config.prefix}buyprem.`);
    } else if (e.kind === 'premium-expire') {
      const u = await db.users.get(e.id);
      if (!u.premium || !u.premiumUntil || u.premiumUntil > nowFn()) return; // sudah diperpanjang
      await db.users.upsert(e.id, { premium: false, premiumUntil: 0, premiumRemindedFor: 0 });
      console.log(`[lite] premium habis: ${mask(e.id)}`);
      await send(e.id, `⭐ Premium kamu sudah berakhir. Ketik ${config.prefix}buyprem untuk perpanjang.`);
      if (ownerJid && ownerJid !== e.id) await send(ownerJid, `⭐ Premium @${numOf(e.id)} berakhir.`, { mentions: [e.id] });
    } else if (e.kind === 'rent-remind') {
      const g = await db.groups.get(e.id, { light: true });
      if (!g.rentUntil || g.rentUntil !== e.until) return;
      await db.groups.upsert(e.id, { rentRemindedFor: e.until });
      await send(e.id, `⏰ Sewa bot di grup ini berakhir besok (${fmtDate(e.until)}). `
        + 'Perpanjang lewat owner biar bot tidak keluar grup.');
    } else if (e.kind === 'rent-expire') {
      const g = await db.groups.get(e.id, { light: true });
      if (!g.rentUntil || g.rentUntil > nowFn()) return;
      await db.groups.upsert(e.id, { rentUntil: 0, rentRemindedFor: 0 });
      await db.chats.upsert(e.id, { isGroup: true, mute: true });
      console.log(`[lite] sewa habis, keluar grup: ${mask(e.id)}`);
      await send(e.id, '👋 Masa sewa bot di grup ini sudah habis, bot pamit keluar. '
        + 'Jangan lupa sewa lagi lewat owner ya!');
      try { await getClient()?.group?.leaveGroup([e.id]); }
      catch (error) { console.error('[lite] leaveGroup gagal:', error.message); }
      if (ownerJid) await send(ownerJid, `🏠 Sewa grup *${g.subject || e.id}* berakhir, bot sudah keluar.`);
    }
  }

  // --- premium & sewa (dipakai command owner) ----------------------------
  async function grantPremium(id, ms) {
    const now = nowFn();
    const u = await db.users.get(id);
    const base = ms == null ? 0 : Math.max(now, u.premiumUntil || 0); // stacking
    const until = ms == null ? 0 : base + ms;
    const doc = await db.users.upsert(id, { premium: true, premiumUntil: until, premiumRemindedFor: 0 });
    await refresh();
    return doc;
  }
  async function revokePremium(id) {
    const doc = await db.users.upsert(id, { premium: false, premiumUntil: 0, premiumRemindedFor: 0 });
    await refresh();
    return doc;
  }
  async function setRent(groupJid, ms, by = '') {
    const now = nowFn();
    const g = await db.groups.get(groupJid, { light: true });
    const until = ms == null ? 0 : Math.max(now, g.rentUntil || 0) + ms;
    const doc = await db.groups.upsert(groupJid, { rentUntil: until, rentBy: by, rentRemindedFor: 0 });
    await db.chats.upsert(groupJid, { isGroup: true, mute: false });
    await refresh();
    return doc;
  }
  async function clearRent(groupJid) {
    const doc = await db.groups.upsert(groupJid, { rentUntil: 0, rentRemindedFor: 0 });
    await refresh();
    return doc;
  }

  // Target command: mention > nomor di argumen > pengirim pesan dikutip.
  function resolveTarget(ctx) {
    if (ctx.mentions?.[0]) return { id: ctx.mentions[0], rest: ctx.text || '' };
    const tokens = String(ctx.text || '').split(/\s+/).filter(Boolean);
    const numIdx = tokens.findIndex((t) => /^\+?\d{8,15}$/.test(t));
    if (numIdx >= 0) {
      const num = tokens[numIdx].replace(/\D/g, '').replace(/^0/, '62');
      return { id: `${num}@s.whatsapp.net`, rest: tokens.filter((_, i) => i !== numIdx).join(' ') };
    }
    if (ctx.quotedSender) return { id: ctx.quotedSender, rest: ctx.text || '' };
    return { id: null, rest: ctx.text || '' };
  }

  // --- anticall ------------------------------------------------------------
  const lastWarn = new Map(); // caller -> ts (peringatan maks 1x/10 mnt)
  async function handleCall(event) {
    if (event?.type !== 'offer') return;
    const caller = event.callerPnJid || event.callCreatorJid || event.senderLidJid;
    if (!caller) return;
    if (!(await db.settings.get('anticall', true))) return;
    if (config.owner && numOf(caller) === config.owner) return; // owner bebas
    const u = await db.users.get(caller).catch(() => null);
    if (u && isPremiumUser(u, nowFn())) return; // premium bebas
    const now = nowFn();
    if (now - (lastWarn.get(caller) || 0) > 600_000) {
      lastWarn.set(caller, now);
      if (lastWarn.size > 256) lastWarn.clear();
      await send(caller, '📵 Bot tidak menerima panggilan. Kamu akan diblokir otomatis. '
        + 'Chat owner kalau ini kekeliruan.');
    }
    try {
      await getClient()?.privacy?.blockUser(caller);
      console.log(`[lite] anticall: blokir ${mask(caller)}${event.isVideo ? ' (video)' : ''}`);
    } catch (error) {
      console.error('[lite] anticall block gagal:', error.message);
    }
  }

  // --- event grup: welcome/goodbye/notifikasi ------------------------------
  const render = (tpl, { mentions, subject, count, desc }) => tpl
    .replaceAll('@user', mentions.map((j) => `@${numOf(j)}`).join(' '))
    .replaceAll('@group', subject || 'grup ini')
    .replaceAll('@subject', subject || 'grup ini')
    .replaceAll('@count', String(count ?? ''))
    .replaceAll('@desc', desc || '');

  async function handleGroup(event) {
    const groupJid = event?.groupJid;
    if (!groupJid) return;
    const action = event.action;
    const parts = (event.participants || []).filter((p) => p.phoneJid || p.jid);
    const mentionsOf = (list) => list.map((p) => p.phoneJid || p.jid);
    const isBot = (p) => botNum && (numOf(p.phoneJid) === botNum || numOf(p.jid) === botNum);

    if (action === 'add' && parts.some(isBot)) {
      // Bot baru masuk grup: perkenalan singkat (selalu, sekali per join).
      await send(groupJid, `🤖 Halo! Aku *roccky-lite*. Ketik ${config.prefix}help untuk lihat command. `
        + `Admin bisa nyalakan ${config.prefix}welcome on / ${config.prefix}antilink on.`);
      return;
    }
    if (action === 'remove' && parts.some(isBot)) {
      console.log(`[lite] bot dikeluarkan dari grup ${mask(groupJid)}`);
      return;
    }

    const needMeta = ['add', 'remove', 'promote', 'demote', 'subject', 'description'].includes(action);
    if (!needMeta || !parts.length && action !== 'subject' && action !== 'description') return;
    const welcomeOn = state.get(`welcome:${groupJid}`, false);
    const goodbyeOn = state.get(`goodbye:${groupJid}`, false);
    const eventOn = state.get(`groupevent:${groupJid}`, false);
    if (action === 'add' && !welcomeOn) return;
    if (action === 'remove' && !goodbyeOn) return;
    if (['promote', 'demote', 'subject', 'description'].includes(action) && !eventOn) return;

    // Metadata hanya diambil saat event benar-benar akan diumumkan.
    let meta = null;
    try { meta = await getClient()?.group?.queryGroupMetadata(groupJid); } catch { /* pakai doc */ }
    const doc = await db.groups.get(groupJid, { light: true }).catch(() => ({}));
    const subject = meta?.subject || doc.subject || '';
    const count = meta?.size ?? meta?.participants?.length ?? doc.memberCount ?? '';
    const mentions = mentionsOf(parts);

    if (action === 'add' || action === 'remove') {
      const tpl = action === 'add'
        ? (doc.welcomeText || DEFAULT_WELCOME)
        : (doc.goodbyeText || DEFAULT_GOODBYE);
      await send(groupJid,
        render(tpl, { mentions, subject, count, desc: meta?.desc || doc.desc }),
        { mentions });
    } else if (action === 'promote') {
      await send(groupJid, `⬆️ ${mentions.map((j) => `@${numOf(j)}`).join(' ')} sekarang admin grup.`, { mentions });
    } else if (action === 'demote') {
      await send(groupJid, `⬇️ ${mentions.map((j) => `@${numOf(j)}`).join(' ')} bukan admin lagi.`, { mentions });
    } else if (action === 'subject') {
      await send(groupJid, `✏️ Nama grup diganti jadi *${event.subject || subject}*.`);
    } else if (action === 'description') {
      await send(groupJid, '📝 Deskripsi grup diperbarui.');
    }
  }

  return {
    refresh, runDue, grantPremium, revokePremium, setRent, clearRent,
    resolveTarget, handleCall, handleGroup,
    parseDuration, fmtRemaining, fmtDate, isPremiumUser,
    stop() { if (timer) { clearTimer(timer); timer = null; } },
    _test: { entries: () => entries },
  };
}
