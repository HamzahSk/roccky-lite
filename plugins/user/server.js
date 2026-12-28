// commands: disk, ram, server, run
// description: info runtime/server (disk/ram/server khusus owner)
import { statfsSync } from 'node:fs';
import { arch, cpus, freemem, platform, release, totalmem, uptime as osUptime } from 'node:os';
import { clearAfk, me } from '../../lib/core/user-shared.js';

export default {
  commands: ['disk', 'ram', 'server', 'run'],
  category: 'user',
  async run(ctx) {
    const { client, jid, command, prefix, ui } = ctx;
    const text = String(ctx.text || '').trim();
    const send = (content, opts) => client.message.send(jid, content, opts);
    const id = me(ctx);

    // Aktivitas command = kembali dari AFK (selain .afk itu sendiri,
    // persis preamble run() user.js lama).
    await clearAfk(ctx, id).catch(() => {});

    if (command === 'run') {
      // Info runtime aman — BUKAN eval/shell (sumber pun hanya uptime).
      const mem = process.memoryUsage();
      await send([
        `🕒 *Runtime*: ${ctx.fmt.dur(process.uptime() * 1000)}`,
        `⚙️ Bun ${typeof Bun !== 'undefined' ? Bun.version : process.version} • RSS ${ctx.fmt.bytes(mem.rss)} • heap ${ctx.fmt.bytes(mem.heapUsed)}/${ctx.fmt.bytes(mem.heapTotal)}`,
        `📚 Command terdaftar: ${ctx.registry?.size ?? '-'} • plugin termuat ${ctx.registry?.loadedCount?.() ?? '-'}/${ctx.registry?.entries?.length ?? '-'}`,
      ].join('\n'));
      return;
    }

    if (['disk', 'ram', 'server'].includes(command)) {
      // Detail host khusus owner, sama seperti other/test.js sumber.
      if (!ctx.isOwner) { await send('🔒 Command ini khusus owner.'); return; }
      const mem = process.memoryUsage();
      if (command === 'ram') {
        await send(`💾 *RAM*: proses RSS ${ctx.fmt.bytes(mem.rss)} • heap ${ctx.fmt.bytes(mem.heapUsed)}/${ctx.fmt.bytes(mem.heapTotal)} • sistem bebas ${ctx.fmt.bytes(freemem())}/${ctx.fmt.bytes(totalmem())}`);
        return;
      }
      let diskLine = '🗂️ *Disk*: tidak terbaca';
      try {
        const st = statfsSync(process.cwd());
        const total = st.blocks * st.bsize;
        const free = st.bavail * st.bsize;
        diskLine = `🗂️ *Disk*: terpakai ${ctx.fmt.bytes(total - free)} / ${ctx.fmt.bytes(total)} (bebas ${ctx.fmt.bytes(free)})`;
      } catch { /* tetap jujur di atas */ }
      if (command === 'disk') { await send(diskLine); return; }
      const cpu = cpus();
      await send([
        '🗄️ *SERVER roccky-lite*',
        `OS: ${platform()} ${arch()} ${release()} • uptime sistem ${ctx.fmt.dur(osUptime() * 1000)}`,
        `CPU: ${cpu[0]?.model || '-'} (${cpu.length} core)`,
        `RAM sistem: terpakai ${ctx.fmt.bytes(totalmem() - freemem())} / ${ctx.fmt.bytes(totalmem())}`,
        diskLine,
        `Proses: Bun ${typeof Bun !== 'undefined' ? Bun.version : process.version} • RSS ${ctx.fmt.bytes(mem.rss)} • heap ${ctx.fmt.bytes(mem.heapUsed)}/${ctx.fmt.bytes(mem.heapTotal)} • runtime ${ctx.fmt.dur(process.uptime() * 1000)}`,
      ].join('\n'));
    }
  },
};
