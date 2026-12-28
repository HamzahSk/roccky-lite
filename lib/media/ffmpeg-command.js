// Helper plugin ffmpeg pack (v0.8.0): progress edit + limit/refund.
// Lite tidak memotong limit di dispatch (pola manual seperti .charge),
// jadi job konversi memotong di sini: owner bebas, saldo dicek dulu,
// gagal apa pun setelah potong = refund penuh. Error userError tampil
// apa adanya; error teknis disembunyikan di balik pesan ramah + log.
import { ffmpegQueueStats } from './ffmpeg.js';

export { ffmpegQueueStats };

const me = (ctx) => ctx.senderAlt || ctx.sender || ctx.jid;

// runConvertJob(ctx, { label, cost = 1, work })
// work(progress) dengan progress.update(text) dan progress.queued(pos)
// untuk antrean ffmpeg; return string selesai opsional. Validasi input
// (usage) dilakukan plugin SEBELUM memanggil ini agar tidak kena limit.
export async function runConvertJob(ctx, { label, cost = 1, work }) {
  const { client, jid, ui, prefix } = ctx;
  const send = (content, opts) => client.message.send(jid, content, opts);
  const charge = ctx.isOwner ? 0 : cost;
  const id = me(ctx);
  if (charge > 0) {
    let saldo = 0;
    try {
      const u = await ctx.db.users.get(id);
      saldo = Number(u?.limit) || 0;
    } catch { saldo = 0; }
    if (saldo < charge) {
      await send(`❌ ${label} butuh ${charge} limit, saldo kamu ${saldo}. Klaim harian: ${prefix}claim`);
      return false;
    }
    await ctx.db.users.inc(id, 'limit', -charge);
  }
  const progress = await ui.sendProgress(client, jid, `⏳ ${label}…`).catch(() => null);
  const progressApi = {
    update: (text) => progress?.update(text),
    queued: (position) => progress?.update(
      `⏳ ${label}: antre konversi posisi ${position} (panel cuma 1 konversi sekaligus biar tidak delay)…`),
  };
  try {
    const done = await work(progressApi);
    await progress?.done(done || `✅ ${label} selesai.`);
    return true;
  } catch (error) {
    if (charge > 0) {
      await ctx.db.users.inc(id, 'limit', charge).catch(() => {});
    }
    if (!error?.userError) console.error('[ffmpeg]', label, error?.message || error);
    const msg = `❌ ${error?.userError ? error.message : `${label} gagal diproses. Coba media lain atau lebih pendek ya.`}`
      + (charge > 0 ? ' Limit dikembalikan.' : '');
    if (progress) await progress.done(msg); else await send(msg);
    return false;
  }
}
