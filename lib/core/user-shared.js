// Helper bersama plugin user/* + main/allmenu (pecahan user.js lama).
// Di-import lazy per file plugin (../../lib/core/user-shared.js), jadi
// tidak termuat saat startup/idle. State key & perilaku persis user.js:
// afk:index di state host, field user bebas di doc db (energy,
// energyDate, lastCharge, lastClaim, ...), energi reset harian lazy
// (Asia/Pontianak) tanpa timer.

export const numOf = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
export const me = (ctx) => ctx.senderAlt || ctx.sender || ctx.jid;
export const todayKey = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Pontianak' }).format(new Date());
export const energyOf = (u) => (u.energy == null || u.energyDate !== todayKey()
  ? 100 : Math.max(0, Math.min(100, Number(u.energy) || 0)));
export const levelFromXp = (xp) => 1 + Math.floor(Math.sqrt(Math.max(0, Number(xp) || 0) / 100));
export const isPremium = (ctx, u) => Boolean(ctx.isOwner)
  || (ctx.events?.isPremiumUser ? ctx.events.isPremiumUser(u) : Boolean(u.premium || u.premiumUntil > Date.now()));
export const capacityOf = (ctx, u) => (isPremium(ctx, u) ? 100 : 20);
// Format durasi/bytes: ctx.fmt dari host (lib/core/format.js).

// Baca mirror SQLite lokal (bounded). Semua kegagalan -> null, pemanggil
// wajib punya fallback; tidak pernah menulis lewat jalur ini.
export function sqlDocs(ctx, sql, params = []) {
  try {
    const sqlite = ctx.state?.sqlite;
    if (!sqlite?.query) return null;
    return sqlite.query(sql).all(...params).map((r) => JSON.parse(r.doc));
  } catch { return null; }
}
export function sqlScalar(ctx, sql, params = []) {
  try {
    const sqlite = ctx.state?.sqlite;
    if (!sqlite?.query) return null;
    const row = sqlite.query(sql).get(...params);
    return row ? Object.values(row)[0] : null;
  } catch { return null; }
}

// --- AFK ---------------------------------------------------------------
export const afkIndex = (ctx) => ctx.state.get('afk:index', {}) || {};
export async function setAfk(ctx, id, reason) {
  const index = afkIndex(ctx);
  index[id] = { reason, at: Date.now() };
  const keys = Object.keys(index);
  if (keys.length > 200) { // cap: buang yang paling lama
    keys.sort((a, b) => index[a].at - index[b].at)
      .slice(0, keys.length - 200).forEach((k) => delete index[k]);
  }
  ctx.state.set('afk:index', index);
  await ctx.db.users.upsert(id, { afk: Date.now(), afkReason: reason });
}
export async function clearAfk(ctx, id, { notify = true } = {}) {
  const index = afkIndex(ctx);
  const entry = index[id];
  if (!entry) return false;
  delete index[id];
  ctx.state.set('afk:index', index);
  await ctx.db.users.upsert(id, { afk: -1, afkReason: '' }).catch(() => {});
  if (notify) {
    await ctx.client.message.send(ctx.jid,
      `👋 @${numOf(id)} sudah kembali (AFK ${ctx.fmt.dur(Date.now() - entry.at)}${entry.reason ? `: ${entry.reason}` : ''}).`,
      { mentions: [id] }).catch(() => {});
  }
  return true;
}
