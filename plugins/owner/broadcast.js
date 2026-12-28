// commands: broadcast, broadcastgc, broadcastgcsw, jobs
// description: broadcast ke peserta/grup/status grup + jobs (owner)
import { manageGate, numOf } from '../../lib/core/manage-shared.js';
import { sendGroupStatus as sendGroupStatusShared } from '../../lib/core/group-moderation.js';

const OWNER_ONLY = new Set(['broadcast', 'broadcastgc', 'broadcastgcsw', 'jobs']);

// Broadcast berjalan (satu saja) agar .jobs bisa melihat/membatalkan.
let broadcastJob = null; // {kind,total,sent,failed,cancelled,startedAt}
// Varian manage.js lama: tanpa field ptt di node audio status grup.
const sendGroupStatus = (ctx, jid, opts) =>
  sendGroupStatusShared(ctx, jid, opts, { includePtt: false });

export default {
  commands: ['broadcast', 'broadcastgc', 'broadcastgcsw', 'jobs'],
  category: 'owner',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await manageGate(ctx, send, OWNER_ONLY)) return;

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
        `Plugin termuat ${ctx.registry.loadedCount()}/${ctx.registry.entries.length} file • uptime ${ctx.fmt.uptime()}`,
        ...(ctx.jobs?.list().filter((job) => job.type === 'amrender').map((job) =>
          `🎬 Render AM ${job.payload?.metadata?.title || job.payload?.presetUrl || job.id}: fase ${job.payload?.phase || '?'}`
          + `${job.payload?.phase === 'queued' ? ' (antre prioritas)' : ''}, sejak ${Math.round((Date.now() - job.createdAt) / 1000)} dtk lalu. Batal oleh user: ${prefix}jjam batal`) || []),
        ...(ctx.jobs?.list().filter((job) => job.type === 'capcut-render').map((job) =>
          `✂️ Render CapCut ${job.payload?.title || job.payload?.detail?.title || job.payload?.templateId || job.id}: fase ${job.payload?.phase || '?'}`
          + `${job.payload?.phase === 'queued' ? ' (antre prioritas)' : ''}, sejak ${Math.round((Date.now() - job.createdAt) / 1000)} dtk lalu. Batal oleh user: ${prefix}capcut batal`) || []),
        'Job render AM/CapCut persisten lintas restart (SQLite lokal); recovery otomatis saat koneksi terbuka.',
      ].join('\n'));
      return;
    }
  },
};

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

  const media = await ctx.downloadMedia().catch(() => null);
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
  const media = pending.media ? await ctx.downloadMedia().catch(() => null) : null;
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

