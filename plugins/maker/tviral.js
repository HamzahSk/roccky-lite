// commands: tviral, templateviral
// description: katalog Template Viral (preset AM & template CapCut)
// Pecahan maker.js lama: katalog/cover/preview + panduan render.
// Template Viral tidak membuka link preset alight.link / template_id
// CapCut di halaman publik, jadi render tidak bisa langsung dari id:
// AM diarahkan ke sesi .jjam <link preset> (render CI lite v0.10.0);
// CapCut dicocokkan judulnya ke pencarian CapCut — padanan kuat
// non-Pro masuk sesi render .capcut asli (gate premium/limit/antrean
// tetap di handler CapCut), selain itu fallback search/editor jujur.
import { mediaCap, readHead, runMaker } from '../../lib/core/maker-shared.js';
import {
  parseTvId, pickTvCapcutMatch, sniffMedia, tvDetail, tvListing, tvSearch,
} from '../../lib/net/scrapers/maker.js';
import { capcutSearch } from '../../lib/net/scrapers/capcut.js';

// ---------------- Template Viral ----------------
const TV_PAGE_SIZE = 9;
const truncate = (value, max) => {
  const s = String(value || '');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};
const tvAppLabel = (app) => (app === 'capcut' ? '✂️ CapCut'
  : app === 'alight-motion' ? '🎬 Alight Motion' : '❔ App tidak diketahui');
const tvDuration = (seconds) => {
  const v = Number(seconds);
  if (!Number.isFinite(v) || v <= 0) return null;
  const r = Math.round(v);
  return r >= 60 ? `${Math.floor(r / 60)}m ${r % 60}d` : `${r} detik`;
};
const tvMeta = (item) => [
  item.app ? tvAppLabel(item.app) : null,
  item.slots ? `🖼️ ${item.slots} foto` : null,
  tvDuration(item.durationS) ? `⏱️ ${tvDuration(item.durationS)}` : null,
  item.ratio ? `📐 ${item.ratio}` : null,
].filter(Boolean).join(' • ');

const TV_SUBS = ['menu', 'help', 'bantuan', 'cara', 'am', 'capcut', 'cc', 'cari',
  'search', 'detail', 'info', 'preview', 'terkait', 'related', 'acak', 'random', 'render'];
function parseTvCommand(text) {
  const input = String(text || '').trim();
  if (!input) return { sub: 'menu', rest: '' };
  const [first = '', ...rest] = input.split(/\s+/).filter(Boolean);
  if (TV_SUBS.includes(first.toLowerCase())) return { sub: first.toLowerCase(), rest: rest.join(' ') };
  try { parseTvId(first); return { sub: 'detail', rest: first }; } catch { /* kata kunci */ }
  return { sub: 'cari', rest: input };
}
function parseTvBrowse(rest) {
  const tokens = String(rest || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  let facet = null;
  let page = 1;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (/^\d+$/.test(token) && tokens[i + 1] === 'foto') { facet = `${token}-foto`; i += 1; }
    else if (/^\d{1,2}:\d{1,2}$/.test(token)) facet = token.replace(':', '-');
    else if (/^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(token)) facet = token;
    else if (/^\d+$/.test(token)) page = Math.max(1, Number(token));
    else facet = token;
  }
  return { facet, page };
}

async function runTviral(ctx) {
  const { client, jid, net, ui, prefix } = ctx;
  const send = (content, opts) => client.message.send(jid, content, opts);
  const { sub, rest } = parseTvCommand(ctx.text);

  const usage = [
    '🔥 *Template Viral — preset AM & template CapCut*', '',
    `🎬 ${prefix}tviral am [facet] [halaman] — preset Alight Motion (facet: 3-foto, 9-16)`,
    `✂️ ${prefix}tviral capcut [facet] [halaman] — template CapCut`,
    `🔎 ${prefix}tviral cari <kata> — cari judul di katalog`,
    `📄 ${prefix}tviral detail <id/url> (atau ${prefix}tviral <id>) — kartu template + tombol`,
    `▶️ ${prefix}tviral preview <id> — video preview`,
    `🔀 ${prefix}tviral terkait <id> — template terkait`,
    `🎲 ${prefix}tviral acak [am|capcut] — template acak`,
    `🎬 ${prefix}tviral render <id> — render/panduan (AM: .jjam <link preset>; CapCut: padanan kuat masuk .capcut render)`,
    '',
    'Catatan jujur: Template Viral tidak membuka link preset alight.link / template_id CapCut di halaman publik. AM lanjut .jjam <link preset>; CapCut dicocokkan judulnya — hanya padanan kuat non-Pro yang masuk sesi render .capcut (premium), selain itu fallback pencarian/editor.',
  ].join('\n');

  const listText = (items, heading, extra = []) => [
    heading, '',
    ...items.map((item, i) => [
      `${i + 1}. *${item.title}*`,
      tvMeta(item) ? `   ${tvMeta(item)}` : null,
      `   ${prefix}tviral detail ${item.id}`,
    ].filter(Boolean).join('\n')),
    ...extra,
  ].join('\n');
  const rowsOf = (items) => items.map((item) => ({
    title: truncate(item.title, 24),
    description: truncate(tvMeta(item) || `ID ${item.id}`, 72),
    id: `${prefix}tviral detail ${item.id}`,
  }));
  // Body list = fallback teks bernomor (tombol bisa tidak render).
  const sendItemList = (items, heading, footer, extraRows = [], extraLines = []) => ui.sendList(
    client, jid, {
      text: listText(items, heading, extraLines),
      footer, buttonTitle: 'Pilih template',
      sections: [{ title: truncate(heading.replace(/\*/g, ''), 24), rows: [...rowsOf(items), ...extraRows] }],
    });

  const detailBody = (d) => {
    const lines = [`🔥 *${d.title}*`, tvAppLabel(d.app)];
    const meta = [
      d.slots ? `🖼️ Slot foto: *${d.slots}*` : null,
      tvDuration(d.durationS) ? `⏱️ Durasi: ${tvDuration(d.durationS)}` : null,
      d.ratio ? `📐 Rasio: ${d.ratio}` : null,
    ].filter(Boolean);
    if (meta.length) lines.push(meta.join(' • '));
    if (d.author) lines.push(`👤 Kreator: ${d.author}`);
    if (d.songs?.length) lines.push(`🎵 Lagu: ${d.songs.join(' · ')}`);
    if (d.texts?.length) lines.push(`💬 Teks di template: ${d.texts.join(' · ')}`);
    lines.push(`🆔 ID: ${d.id}`, '',
      `▶️ Preview: ${prefix}tviral preview ${d.id}`,
      `🎬 Panduan render: ${prefix}tviral render ${d.id}`,
      `🔀 Terkait: ${prefix}tviral terkait ${d.id}`,
      `🌐 Buka editor Template Viral: ${d.editorUrl}`);
    return lines.join('\n');
  };
  // Kartu detail gagal apa pun -> cover+caption, lalu teks detail.
  // (2026-12-29 kartu ini tampil "unsupported" di HP user; header
  // kini dinormalisasi di lib/media/thumbnail.js, fallback ini
  // pengaman terakhir agar detail tetap sampai.)
  const detailFallback = async (d) => {
    let spool;
    try {
      spool = await net.spool(d.cover, { maxBytes: mediaCap(ctx, 16 * 1048576), timeoutMs: 30_000 });
      await ui.sendMedia(client, jid, {
        type: 'image', media: spool.path, mimetype: 'image/jpeg', caption: detailBody(d),
      });
    } catch { await send(detailBody(d)); } finally { spool?.cleanup(); }
  };
  const detailCard = async (d) => {
    try {
      await ui.sendCard(client, jid, {
        title: '🔥 Template Viral',
        body: detailBody(d),
        footer: tvAppLabel(d.app),
        thumbnailUrl: d.cover,
        net, home: ctx.host?.home,
        buttons: [
          { text: '▶️ Preview', id: `${prefix}tviral preview ${d.id}` },
          { text: '🎬 Panduan render', id: `${prefix}tviral render ${d.id}` },
          { text: '🔀 Terkait', id: `${prefix}tviral terkait ${d.id}` },
        ],
      });
    } catch { await detailFallback(d); }
  };

  if (['menu', 'help', 'bantuan', 'cara'].includes(sub)) {
    await ui.sendButtons(client, jid, {
      text: usage, footer: 'Preset AM • Template CapCut',
      buttons: [
        { text: '🎬 Preset AM', id: `${prefix}tviral am` },
        { text: '✂️ Template CapCut', id: `${prefix}tviral capcut` },
        { text: '🎲 Acak', id: `${prefix}tviral acak` },
      ],
    });
    return;
  }

  if (sub === 'am' || sub === 'capcut' || sub === 'cc') {
    const app = sub === 'am' ? 'alight-motion' : 'capcut';
    const { facet, page } = parseTvBrowse(rest);
    const listing = await tvListing(net, app, facet);
    const totalPages = Math.max(1, Math.ceil(listing.items.length / TV_PAGE_SIZE));
    const current = Math.min(page, totalPages);
    const items = listing.items.slice((current - 1) * TV_PAGE_SIZE, current * TV_PAGE_SIZE);
    const nextCommand = current < totalPages
      ? `${prefix}tviral ${sub}${facet ? ` ${facet}` : ''} ${current + 1}` : null;
    const heading = `${app === 'capcut' ? '✂️' : '🎬'} *Template Viral — ${app === 'capcut' ? 'template CapCut' : 'preset Alight Motion'}${facet ? ` (${facet})` : ''}* halaman ${current}/${totalPages}`;
    await sendItemList(items, heading, 'Detail • Preview • Panduan render',
      nextCommand ? [{ title: '➡️ Halaman berikutnya', description: `Halaman ${current + 1} dari ${totalPages}`, id: nextCommand }] : [],
      ['', nextCommand ? `➡️ Halaman berikutnya: ${nextCommand}` : '🏁 Halaman terakhir.',
        `Facet lain: ${prefix}tviral ${sub} 3-foto • ${prefix}tviral ${sub} 9-16`]);
    return;
  }

  if (sub === 'cari' || sub === 'search') {
    if (!rest) { await send(`👉🏻 *Contoh*: ${prefix}tviral cari jj foto`); return; }
    const results = await tvSearch(net, rest);
    if (!results.length) {
      await send(`❌ Tidak ada template yang cocok dengan “${rest}” di katalog publik Template Viral. Coba kata lain, atau browse: ${prefix}tviral am / ${prefix}tviral capcut`);
      return;
    }
    await sendItemList(results.slice(0, 10),
      `🔎 *Template Viral: ${rest}* (${results.length} hasil)`, 'Preset AM • Template CapCut',
      [], ['', `Ketuk hasil / ketik ${prefix}tviral detail <id> untuk kartu + tombol preview.`]);
    return;
  }

  if (sub === 'detail' || sub === 'info') {
    const input = rest.split(/\s+/)[0];
    if (!input) { await send(`👉🏻 *Contoh*: ${prefix}tviral detail 532`); return; }
    await detailCard(await tvDetail(net, input));
    return;
  }

  if (sub === 'terkait' || sub === 'related') {
    const input = rest.split(/\s+/)[0];
    if (!input) { await send(`👉🏻 *Contoh*: ${prefix}tviral terkait 532`); return; }
    const data = await tvDetail(net, input);
    if (!data.related?.length) {
      await send(`🔀 Belum ada template terkait untuk *${data.title}*. Browse lain: ${prefix}tviral am / ${prefix}tviral capcut`);
      return;
    }
    await sendItemList(data.related.slice(0, 10), `🔀 *Terkait: ${data.title}*`, 'Template Viral',
      [], ['', `Detail asal: ${prefix}tviral detail ${data.id}`]);
    return;
  }

  if (sub === 'preview') {
    const input = rest.split(/\s+/)[0];
    if (!input) { await send(`👉🏻 *Contoh*: ${prefix}tviral preview 532`); return; }
    const data = await tvDetail(net, input);
    const caption = [
      `▶️ *${data.title}*`,
      tvMeta(data) || null,
      `🎬 Panduan render: ${prefix}tviral render ${data.id} • 🔀 Terkait: ${prefix}tviral terkait ${data.id}`,
      `🌐 Editor: ${data.editorUrl}`,
    ].filter(Boolean).join('\n');
    let spool;
    try {
      spool = await net.spool(data.previewUrl,
        { maxBytes: mediaCap(ctx, 16 * 1048576), timeoutMs: 30_000 });
      let head; try { head = readHead(spool.path, 64); } catch { head = Buffer.alloc(0); }
      if (sniffMedia(head)?.kind !== 'mp4' && !/^video\//.test(spool.contentType || '')) {
        throw new Error('preview bukan video');
      }
      await ui.sendMedia(client, jid,
        { type: 'video', media: spool.path, mimetype: 'video/mp4', caption });
    } catch (error) {
      await send(`❌ Preview *${data.title}* gagal diambil (${error.message}).\n▶️ Tonton di editor: ${data.editorUrl}\n📄 Detail: ${prefix}tviral detail ${data.id}`);
      return;
    } finally { spool?.cleanup(); }
    await ui.sendButtons(client, jid, {
      text: `Lanjut dari *${data.title}*?\n🎬 Panduan render: ${prefix}tviral render ${data.id}\n🔀 Terkait: ${prefix}tviral terkait ${data.id}\n📄 Detail: ${prefix}tviral detail ${data.id}`,
      footer: tvAppLabel(data.app),
      buttons: [
        { text: '🎬 Panduan render', id: `${prefix}tviral render ${data.id}` },
        { text: '🔀 Terkait', id: `${prefix}tviral terkait ${data.id}` },
        { text: '📄 Detail', id: `${prefix}tviral detail ${data.id}` },
      ],
    });
    return;
  }

  if (sub === 'acak' || sub === 'random') {
    const wanted = rest.trim().toLowerCase();
    const app = ['capcut', 'cc'].includes(wanted) ? 'capcut'
      : ['am', 'alight-motion'].includes(wanted) ? 'alight-motion' : null;
    const listing = await tvListing(net, app, null);
    const pick = listing.items[Math.floor(Math.random() * listing.items.length)] || listing.items[0];
    await detailCard(await tvDetail(net, pick.id));
    return;
  }

  if (sub === 'render') {
    const input = rest.split(/\s+/)[0];
    if (!input) { await send(`👉🏻 *Contoh*: ${prefix}tviral render 532`); return; }
    const data = await tvDetail(net, input);
    const appName = data.app === 'capcut' ? 'CapCut' : data.app === 'alight-motion' ? 'Alight Motion' : null;
    const isAm = data.app === 'alight-motion';
    const isCapcut = data.app === 'capcut';
    // CapCut: katalog tidak membuka template_id, jadi cari judul yang
    // sama di CapCut. Kandidat Pro dibuang; hanya padanan kuat
    // (skor judul >= 75) yang ditawari render langsung.
    let match = null;
    let searchFailed = false;
    if (isCapcut) {
      try {
        const deps = ctx.host?.tviralDeps || {};
        const search = deps.capcutSearch || ((query) => capcutSearch(net, query));
        const { results } = await search(data.title);
        const free = (results || []).filter((item) => !(item.premium === true || item.free === false));
        match = pickTvCapcutMatch(data, free);
      } catch (error) {
        searchFailed = true;
        console.error('[lite] tviral capcut match gagal:', error.message);
      }
    }
    const strong = Boolean(match?.strong && match.candidate?.id);
    const body = [
      `🎬 *Render${appName ? ` ${appName}` : ''}: ${data.title}*`,
      tvMeta(data) || null, '',
      isAm
        ? 'Template Viral tidak membuka link preset alight.link di halaman publik, jadi bot tidak bisa render langsung dari id ini — tapi render AM ada di lite lewat .jjam.'
        : strong
          ? `Template Viral tidak membuka template_id CapCut, tapi judul ini ketemu padanan kuat di CapCut: *${match.candidate.title || data.title}* (id ${match.candidate.id}). Render lanjut di sesi .capcut asli (khusus premium, limit 3).`
          : 'Template Viral tidak membuka template_id CapCut di halaman publik, dan tidak ada padanan judul yang cukup kuat/non-Pro di pencarian CapCut, jadi bot tidak bisa render langsung dari id ini.',
      '',
      ...(isAm ? [
        '*Cara render di bot:*',
        `1. Buka editor Template Viral: ${data.editorUrl} lalu ikuti tombol/link preset-nya sampai dapat link alight.link.`,
        `2. Kirim link itu ke bot: ${prefix}jjam <link preset> — bot mengecek preset, kamu kirim foto sejumlah slot${data.slots ? ` (${data.slots} foto)` : ''}, ketik gas, hasil MP4 dikirim balik.`,
        `3. Cek hasil geraknya dulu: ${prefix}tviral preview ${data.id}`,
      ] : strong ? [
        '*Cara render di bot:*',
        `1. Ketuk tombol Render CapCut / ketik ${prefix}capcut render ${match.candidate.id}`,
        `2. Kirim foto sejumlah slot${data.slots ? ` (${data.slots} foto)` : ''}, ketik gas, hasil MP4 dikirim balik.`,
        `3. Cek hasil geraknya dulu: ${prefix}tviral preview ${data.id}`,
      ] : [
        '*Cara render manual:*',
        `1. Buka editor Template Viral: ${data.editorUrl}`,
        isCapcut
          ? `2. Atau cari judulnya di CapCut bot: ${prefix}capcut cari ${data.title}`
          : appName
            ? `2. Ikuti tombol/link di halaman itu untuk membuka template di aplikasi ${appName}, lalu ganti foto sejumlah slot${data.slots ? ` (${data.slots} foto)` : ''} dan ekspor.`
            : '2. Ikuti tombol/link di halaman itu untuk membuka template di aplikasinya, lalu ganti foto dan ekspor.',
        `3. Cek hasil geraknya dulu: ${prefix}tviral preview ${data.id}`,
        searchFailed ? '⚠️ Pencarian CapCut barusan gagal, jadi padanan belum bisa dipastikan.' : null,
      ]),
      '',
      `🔀 Terkait: ${prefix}tviral terkait ${data.id} • 📄 Detail: ${prefix}tviral detail ${data.id}`,
    ].filter((line) => line != null).join('\n');
    await ui.sendCard(client, jid, {
      title: strong ? '🎬 Render CapCut' : '🎬 Panduan render', body, footer: tvAppLabel(data.app),
      thumbnailUrl: data.cover, net, home: ctx.host?.home,
      buttons: [
        ...(strong ? [{ text: '▶️ Render CapCut', id: `${prefix}capcut render ${match.candidate.id}` }] : []),
        { text: '▶️ Preview', id: `${prefix}tviral preview ${data.id}` },
        ...(isCapcut && !strong
          ? [{ text: '🔎 Cari di CapCut', id: `${prefix}capcut cari ${truncate(data.title, 40)}` }]
          : [{ text: '🔀 Terkait', id: `${prefix}tviral terkait ${data.id}` }]),
      ].slice(0, 3),
    });
    return;
  }

  await send(usage);
}

export default {
  commands: ['tviral', 'templateviral'],
  async run(ctx) { await runMaker(ctx, runTviral); },
};
