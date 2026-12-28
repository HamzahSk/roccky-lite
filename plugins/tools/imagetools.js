// commands: imagetools
// description: katalog ImageTools.org
// Pecahan tools-extra.js lama; helper bersama lib/core/tools-shared.js.
import { clean } from '../../lib/core/tools-shared.js';
import { LOCAL_OPS, imageToolsCatalog, searchImageTools } from '../../lib/net/scrapers/tools.js';

export default {
  commands: ['imagetools'],
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();
    const args = arg.split(/\s+/).filter(Boolean);
    const catalog = imageToolsCatalog();
    const [first = '', ...rest] = args;
    const lower = first.toLowerCase();
    const query = rest.join(' ');
    if (!first || ['help', 'bantuan'].includes(lower)) {
      await send('🖼️ *ImageTools.org*\n49 tool • 6 kategori • 21 halaman konversi.\n\n'
        + `• ${prefix}imagetools kategori\n• ${prefix}imagetools <kategori>\n`
        + `• ${prefix}imagetools cari <kata>\n• ${prefix}imagetools info <slug>\n`
        + `• ${prefix}imagetools formats | all\n\n`
        + `• ${prefix}imgedit <tool> — edit lokal: ${LOCAL_OPS.join(', ')}\n`
        + `• ${prefix}gallery <url> [--page 2|--send 1,3]\n`
        + `• ${prefix}ytthumb <url|id> [max|sd|hq|mq|default|list]`);
      return;
    }
    if (['kategori', 'categories', 'list'].includes(lower)) {
      await send('🖼️ *Kategori ImageTools*\n'
        + catalog.categories.map((c) => `• ${c.id} — ${c.name} (${c.count})`).join('\n'));
      return;
    }
    if (['format', 'formats', 'konversi'].includes(lower)) {
      await send('🖼️ *21 halaman konversi*\n'
        + catalog.convertPages.map((p) => `• ${p.slug}: ${p.url}`).join('\n'));
      return;
    }
    if (['all', 'tools', 'semua'].includes(lower)) {
      await send('🖼️ *49 tool ImageTools* ([lokal] = bisa di bot lite)\n'
        + catalog.categories.map((c) => `*${c.id}* (${c.count}): `
          + catalog.tools.filter((t) => t.category === c.id)
            .map((t) => t.slug + (t.local ? ' [lokal]' : '')).join(', ')).join('\n'));
      return;
    }
    if (['cari', 'search'].includes(lower)) {
      if (!query) { await send(`Contoh: ${prefix}imagetools cari resize`); return; }
      const found = searchImageTools(query);
      await send(found.length
        ? `🖼️ *Hasil: ${clean(query, 60)}* (${found.length})\n`
          + found.map((t) => `• ${t.slug} — ${t.name}${t.local ? ' [lokal]' : t.downloader ? ' [unduh]' : ' [web]'}`).join('\n')
        : 'Tool tidak ditemukan. Coba kata lain atau lihat kategori.');
      return;
    }
    const category = catalog.categories.find((c) => c.id === lower);
    if (category && lower !== 'info') {
      await send(`🖼️ *${category.name}* (${category.count})\n`
        + catalog.tools.filter((t) => t.category === category.id)
          .map((t) => `• ${t.slug} — ${t.name}${t.local ? ' [lokal]' : t.downloader ? ' [unduh]' : ' [web]'}`).join('\n'));
      return;
    }
    const slug = (lower === 'info' ? query : first).toLowerCase().replace(/_/g, '-');
    const tool = catalog.tools.find((t) => t.slug === slug);
    if (!tool) {
      await send(`Tool "${clean(slug, 60)}" tidak ditemukan. Gunakan ${prefix}imagetools cari <kata>.`);
      return;
    }
    await send([`🖼️ *${tool.name}*`, `Slug: ${tool.slug}`,
      `Kategori: ${tool.categoryName}`,
      `Status: ${tool.local ? `lokal di bot (${prefix}imgedit ${tool.slug})` : tool.downloader ? 'unduhan via command galeri/ytthumb' : 'hanya di web (tidak lokal di lite)'}`,
      tool.url].join('\n'));
    return;
  },
};
