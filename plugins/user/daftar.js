// commands: daftar
// description: form pendaftaran bertahap
// hooks: message
import { clearAfk, me } from '../../lib/core/user-shared.js';
const DAFTAR_TTL_MS = 10 * 60 * 1000;
// --- Daftar (form teks bertahap via state) -----------------------------
const DAFTAR_STEPS = [
  ['name', 'Nama lengkap kamu?', (v) => (v.length >= 2 && v.length <= 50 ? '' : 'Nama 2–50 karakter ya.')],
  ['city', 'Kota domisili?', (v) => (v.length >= 2 && v.length <= 50 ? '' : 'Kota 2–50 karakter ya.')],
  ['birthDate', 'Tanggal lahir? Format YYYY-MM-DD (contoh 2000-01-31)', (v) => {
    const m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return 'Format tanggal harus YYYY-MM-DD.';
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return 'Tanggalnya tidak valid.';
    const age = (Date.now() - d.getTime()) / (365.25 * 86400000);
    return age >= 5 && age <= 120 ? '' : 'Umur dari tanggal itu di luar 5–120 tahun.';
  }],
  ['interest', 'Minat / hobi utama?', (v) => (v.length >= 2 && v.length <= 50 ? '' : 'Minat 2–50 karakter ya.')],
  ['note', 'Catatan tambahan? (ketik - kalau kosong)', (v) => (v.length <= 200 ? '' : 'Catatan maks 200 karakter.')],
];
const daftarKey = (ctx) => `daftar:${ctx.jid}:${me(ctx)}`;

async function saveDaftar(ctx, data) {
  const id = me(ctx);
  const record = { ...data, note: data.note === '-' ? '' : data.note, sender: id, at: Date.now() };
  await ctx.db.users.upsert(id, {
    registered: true, name: record.name, city: record.city,
    birthDate: record.birthDate, interest: record.interest,
    note: record.note, registeredAt: record.at,
  });
  const list = await ctx.db.settings.get('registrations', []);
  const next = [...(Array.isArray(list) ? list : []), record].slice(-100);
  await ctx.db.settings.set('registrations', next);
  ctx.state.del(daftarKey(ctx));
  await ctx.client.message.send(ctx.jid, [
    '✅ *Pendaftaran diterima!*',
    `• Nama: *${record.name}*`,
    `• Kota: ${record.city}`,
    `• Tanggal lahir: ${record.birthDate}`,
    `• Minat: ${record.interest}`,
    record.note ? `• Catatan: ${record.note}` : null,
    'Data tersimpan di bot. Owner bisa melihatnya dengan .daftar list.',
  ].filter(Boolean).join('\n'));
}

// Satu langkah form; return true bila teks dikonsumsi form.
async function daftarStep(ctx, rawText) {
  const key = daftarKey(ctx);
  const session = ctx.state.get(key);
  if (!session) return false;
  const send = (t) => ctx.client.message.send(ctx.jid, t);
  if (session.exp < Date.now()) {
    ctx.state.del(key);
    await send(`⌛ Form daftar kedaluwarsa. Mulai lagi: ${ctx.prefix}daftar`);
    return true;
  }
  const value = String(rawText || '').trim();
  if (value.toLowerCase() === 'batal') {
    ctx.state.del(key);
    await send('❌ Pendaftaran dibatalkan.');
    return true;
  }
  const [field, , validate] = DAFTAR_STEPS[session.step];
  const problem = validate(value);
  if (problem) {
    await send(`⚠️ ${problem}\n${DAFTAR_STEPS[session.step][1]}`);
    return true;
  }
  session.data[field] = value;
  session.step += 1;
  session.exp = Date.now() + DAFTAR_TTL_MS;
  if (session.step >= DAFTAR_STEPS.length) {
    await saveDaftar(ctx, session.data);
    return true;
  }
  ctx.state.set(key, session);
  await send(`📝 Langkah ${session.step + 1}/${DAFTAR_STEPS.length}: ${DAFTAR_STEPS[session.step][1]}\nJawab: ${ctx.prefix}daftar <jawaban> • batal: ${ctx.prefix}daftar batal`);
  return true;
}

export default {
  commands: ['daftar'],
  category: 'user',
  async run(ctx) {
    const { client, jid, command, prefix, ui } = ctx;
    const text = String(ctx.text || '').trim();
    const send = (content, opts) => client.message.send(jid, content, opts);
    const id = me(ctx);

    // Aktivitas command = kembali dari AFK (selain .afk itu sendiri,
    // persis preamble run() user.js lama).
    await clearAfk(ctx, id).catch(() => {});

    if (command === 'daftar') {
      const lower = text.toLowerCase();
      if (lower === 'list') {
        if (!ctx.isOwner) { await send('⚠️ Perintah ini hanya untuk owner.'); return; }
        const list = await ctx.db.settings.get('registrations', []);
        const regs = Array.isArray(list) ? list : [];
        if (!regs.length) { await send('Belum ada pendaftaran masuk.'); return; }
        const lines = regs.slice(-20).reverse().map((r, i) => (
          `${i + 1}. *${r.name}* — ${r.city}, minat ${r.interest}${r.note ? `\n   Catatan: ${r.note}` : ''}`));
        await send(`📋 *Pendaftaran terakhir* (${regs.length} total)\n\n${lines.join('\n')}`);
        return;
      }
      if (text.includes('|')) { // one-shot: Nama|Kota|YYYY-MM-DD|Minat|Catatan
        const parts = text.split('|').map((p) => p.trim());
        const data = {};
        for (let i = 0; i < DAFTAR_STEPS.length; i += 1) {
          const [field, , validate] = DAFTAR_STEPS[i];
          const value = parts[i] || (field === 'note' ? '-' : '');
          const problem = validate(value);
          if (problem) {
            await send(`⚠️ Pendaftaran ditolak: ${problem}\nFormat: ${prefix}daftar Nama|Kota|2000-01-31|Minat|Catatan`);
            return;
          }
          data[field] = value;
        }
        await saveDaftar(ctx, data);
        return;
      }
      const session = ctx.state.get(daftarKey(ctx));
      if (session && lower !== 'ulang') {
        if (!text) {
          const [field, question] = DAFTAR_STEPS[session.step] || [];
          await send(field
            ? `📝 Form daftar berjalan, langkah ${session.step + 1}/${DAFTAR_STEPS.length}: ${question}\nJawab: ${prefix}daftar <jawaban> • batal: ${prefix}daftar batal`
            : `Mulai form: ${prefix}daftar`);
          return;
        }
        await daftarStep(ctx, text);
        return;
      }
      const u = await ctx.db.users.get(id);
      if (u.registered && lower !== 'ulang') {
        await send([
          '✅ Kamu sudah terdaftar:',
          `• Nama: *${u.name || '-'}* • Kota: ${u.city || '-'}`,
          `• Tanggal lahir: ${u.birthDate || '-'} • Minat: ${u.interest || '-'}`,
          `Daftar ulang: ${prefix}daftar ulang`,
        ].join('\n'));
        return;
      }
      ctx.state.set(daftarKey(ctx), { step: 0, data: {}, exp: Date.now() + DAFTAR_TTL_MS });
      await send(`📝 *Form pendaftaran* (${DAFTAR_STEPS.length} langkah, berlaku 10 menit)\nLangkah 1/${DAFTAR_STEPS.length}: ${DAFTAR_STEPS[0][1]}\nJawab: ${prefix}daftar <jawaban> • batal: ${prefix}daftar batal\nAtau sekali jalan: ${prefix}daftar Nama|Kota|2000-01-31|Minat|Catatan`);
      return;
    }
  },

  // Hook grup: jawaban form daftar teks polos. Host default hanya
  // memanggil hook untuk pesan grup mirip-link; aktif penuh dengan
  // features.hooksAllMessages=true. Jalur .daftar <jawaban> selalu
  // jalan termasuk private chat. Sesi aktif juga membuat hook AFK
  // (user/afk.js) melewati pesan ini, persis urutan user.js lama.
  async onMessage(ctx) {
    const text = String(ctx.text || '').trim();
    if (!text || text.startsWith(ctx.prefix)) return;
    if (await daftarStep(ctx, text).catch(() => false)) return;
  },
};
