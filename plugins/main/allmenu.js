// commands: allmenu, command, commands
// description: semua command per kategori (teks)
import { clearAfk, me } from '../../lib/core/user-shared.js';
// --- Menu dari registry --------------------------------------------------
// Kategori -> commands dari registry loader (bukan hardcode).
const groupedCommands = (ctx) => ctx.registry?.categories() || new Map();
const totalCommands = (grouped) => [...grouped.values()]
  .reduce((n, g) => n + g.commands.length, 0);

async function sendAllmenu(ctx, categoryArg) {
  const { client, jid, prefix } = ctx;
  const send = (t) => client.message.send(jid, t);
  const grouped = groupedCommands(ctx);
  const wanted = String(categoryArg || '').trim().toLowerCase();
  if (wanted) {
    const group = grouped.get(wanted);
    if (!group) {
      await send(`❌ Kategori *${wanted}* tidak ada. Kategori: ${[...grouped.keys()].join(', ')}\nLihat semua: ${prefix}allmenu`);
      return;
    }
    const lines = group.entries.map((e) => `• ${e.commands.map((c) => prefix + c).join(' / ')}${e.description ? ` — ${e.description}` : ''}`);
    await send(`📁 *${wanted.toUpperCase()}* (${group.commands.length} command)\n\n${lines.join('\n')}`);
    return;
  }
  const sections = [...grouped.entries()].map(([cat, g]) => (
    `📁 *${cat.toUpperCase()}* (${g.commands.length})\n${g.commands.map((c) => prefix + c).join('  ')}`));
  const header = `🤖 *roccky-lite — semua command* (${totalCommands(grouped)} command, ${grouped.size} kategori)\nDetail per kategori: ${prefix}allmenu <kategori>\n`;
  // Pecah per kategori agar pesan tidak raksasa saat fitur bertambah.
  let chunk = header;
  for (const section of sections) {
    if (chunk.length + section.length + 2 > 3000 && chunk !== header) {
      await send(chunk.trim());
      chunk = '';
    }
    chunk += `\n${section}\n`;
  }
  if (chunk.trim()) await send(chunk.trim());
}

export default {
  commands: ['allmenu', 'command', 'commands'],
  category: 'main',
  async run(ctx) {
    const { client, jid, command, prefix, ui } = ctx;
    const text = String(ctx.text || '').trim();
    const send = (content, opts) => client.message.send(jid, content, opts);
    const id = me(ctx);

    // Aktivitas command = kembali dari AFK (selain .afk itu sendiri,
    // persis preamble run() user.js lama).
    await clearAfk(ctx, id).catch(() => {});

    if (command === 'commands') {
      const grouped = groupedCommands(ctx);
      const lines = [...grouped.entries()].map(([cat, g]) => `📁 ${cat}: ${g.commands.length} command`);
      await send(`📏 *COMMANDS* — total ${totalCommands(grouped)} command\n\n${lines.join('\n')}\n\nSemua nama: ${prefix}allmenu • per kategori: ${prefix}command`);
      return;
    }

    if (command === 'command') {
      if (text) { await sendAllmenu(ctx, text); return; }
      const grouped = groupedCommands(ctx);
      const fallback = [...grouped.entries()]
        .map(([cat, g]) => `• ${cat} (${g.commands.length}) — ${prefix}menu ${cat}`).join('\n');
      const body = `🤖 *roccky-lite* — ${totalCommands(grouped)} command dalam ${grouped.size} kategori.\nPilih kategori:\n${fallback}\nSemua sekaligus: ${prefix}allmenu`;
      if (ui.sendList) {
        await ui.sendList(client, jid, {
          text: body, footer: 'roccky-lite', buttonTitle: 'Pilih kategori',
          sections: [{
            title: 'Kategori',
            rows: [...grouped.entries()].map(([cat, g]) => ({
              title: cat, description: `${g.commands.length} command`, id: `${prefix}menu ${cat}`,
            })),
          }],
        });
      } else await send(body);
      return;
    }

    if (command === 'allmenu') { await sendAllmenu(ctx, text); return; }
  },
};
