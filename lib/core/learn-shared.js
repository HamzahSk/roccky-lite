// Helper bersama fitur belajar ber-session (.busuu/.duolingo):
// identitas user, guard chat pribadi untuk login, limit manual
// charge/refund pola lite, dan registry sesi belajar aktif per
// (service,userId) agar dua sesi tidak tabrakan. Sesi aktif hanya di
// memori (restart = sesi batal, limit sesi yang belum submit hangus
// bersama proses — sama seperti kuis lite), timeout malas: kedaluwarsa
// dicek saat akses berikutnya, tanpa timer per sesi.

export const learnUserId = (ctx) => ctx.senderAlt || ctx.sender || ctx.jid;

// Login cookie/password hanya chat pribadi. Return true bila terblokir
// (pesan penolakan sudah dikirim lewat send).
export async function privateOnly(ctx, send, label) {
  if (!ctx.isGroup) return false;
  await send(`🔒 Login ${label} hanya bisa di chat pribadi bot, jangan kirim cookie/password di grup.`);
  return true;
}

// Charge limit manual: owner bebas; saldo kurang -> pesan + return null.
// Sukses return fungsi refund() idempoten (panggil saat gagal/cancel).
export async function chargeLimit(ctx, send, { label, cost = 1 } = {}) {
  const charge = ctx.isOwner ? 0 : cost;
  const id = learnUserId(ctx);
  if (charge > 0) {
    let saldo = 0;
    try {
      const u = await ctx.db.users.get(id);
      saldo = Number(u?.limit) || 0;
    } catch { saldo = 0; }
    if (saldo < charge) {
      await send(`❌ ${label} butuh ${charge} limit, saldo kamu ${saldo}. Klaim harian: ${ctx.prefix}claim`);
      return null;
    }
    await ctx.db.users.inc(id, 'limit', -charge);
  }
  let refunded = false;
  return async () => {
    if (refunded || charge <= 0) return false;
    refunded = true;
    await ctx.db.users.inc(id, 'limit', charge).catch(() => {});
    return true;
  };
}

// Registry sesi belajar aktif: satu per (service,userId).
const active = new Map(); // `${service}:${userId}` -> session object
const keyOf = (service, userId) => `${service}:${userId}`;

export function getLearnSession(service, userId) {
  const session = active.get(keyOf(service, userId));
  if (!session) return null;
  if (session.expiresAt && session.expiresAt < Date.now()) {
    active.delete(keyOf(service, userId));
    return null;
  }
  return session;
}

// Daftarkan sesi baru; return sesi lama yang masih aktif (tabrakan)
// atau null bila berhasil terdaftar.
export function startLearnSession(service, userId, session) {
  const existing = getLearnSession(service, userId);
  if (existing) return existing;
  active.set(keyOf(service, userId), session);
  return null;
}

export function endLearnSession(service, userId, session) {
  const key = keyOf(service, userId);
  if (!session || active.get(key) === session) active.delete(key);
}

// Untuk tes: kosongkan registry antar skenario.
export function clearLearnSessions() { active.clear(); }
