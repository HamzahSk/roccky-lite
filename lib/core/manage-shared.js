// Helper bersama plugin owner/* hasil pecahan plugins/manage.js
// (tahap B4): gate owner/partner, target, channel, info premium.
// Urutan gate persis manage.js lama: owner-cmd -> partner -> banned.
import { numOf } from './group-moderation.js';

export { numOf };

export const PREM_PACKAGES = [
  { id: '7', label: '7 hari' }, { id: '30', label: '30 hari' },
  { id: '90', label: '90 hari' }, { id: 'permanent', label: 'permanen' },
];
export function targetOf(ctx) {
  const { id, rest } = ctx.events.resolveTarget(ctx);
  return { id, rest: String(rest || '').trim() };
}

export async function protectedReason(ctx, targetJid) {
  const n = numOf(targetJid);
  if (ctx.config.owner && n === ctx.config.owner) return 'owner';
  if (ctx.config.phone && n === ctx.config.phone) return 'bot';
  return '';
}

// Channel tujuan: token pertama berupa JID newsletter menang, selain itu
// settings.newsletterId (diisi owner lewat setchname/setchdesc/setchpp
// dengan JID eksplisit, karena .setchid termasuk OWNER-BAHAYA).
export async function channelOf(ctx, { save = false } = {}) {
  const tokens = String(ctx.text || '').trim().split(/\s+/).filter(Boolean);
  const first = tokens[0] || '';
  if (/^\d+@newsletter$/.test(first)) {
    if (save) await ctx.db.settings.set('newsletterId', first);
    return { id: first, rest: tokens.slice(1).join(' ') };
  }
  const id = await ctx.db.settings.get('newsletterId', '');
  return { id: /^\d+@newsletter$/.test(id || '') ? id : '', rest: String(ctx.text || '').trim() };
}

export async function composePremInfo(ctx) {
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

export const fmtPrice = (raw) => {
  const n = Number(String(raw).replace(/[^\d]/g, ''));
  return n > 0 ? `Rp${n.toLocaleString('id-ID')}` : String(raw).slice(0, 40);
};

// Gate manage.js lama. ownerOnly = subset command file ini yang dulu
// masuk OWNER_CMDS (khusus owner); sisanya partner/owner. Return true
// bila command harus berhenti.
export async function manageGate(ctx, send, ownerOnly) {
  const { command } = ctx;
  const me = await ctx.db.users.get(ctx.senderAlt || ctx.sender).catch(() => null);
  const isPartner = Boolean(me?.partner);
  if (ownerOnly.has(command) && !ctx.isOwner) {
    await send(ctx.config.owner
      ? 'Command ini khusus owner.'
      : 'Owner belum diset (env OWNER_NUMBER) — command owner mati.');
    return true;
  }
  if (!ownerOnly.has(command) && !ctx.isOwner && !isPartner) {
    await send('Command ini khusus partner/owner.');
    return true;
  }
  if (!ctx.isOwner && me?.banned) {
    await send('⛔ Kamu di-ban dari bot ini. Hubungi owner.');
    return true;
  }
  return false;
}
