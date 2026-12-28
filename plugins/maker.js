// commands: attp, ttp, balogo, brathd, bratanime, bratgirl, brat, carbonify, fakecall, fakedana, fakefbcomment, fakeff, fakeml, fakestory, fakethreads, fakettcomment, fakettprofile, fakewachannel, fakewagroup, fakeytcomment, iqc, msg, qc, kiss, cry, wave, poke, waifu, neko, shinobu, megumin, bully, cuddle, hug, awoo, kicked, pat, smug, bonk, yeet, blush, smile, highfive, handhold, nom, bite, glomp, slap, kill, happy, wink, dance, cringe, smeme, tviral, templateviral, text2qr, wanted, wasted
// category: maker
// description: sticker teks/brat/qc, fake profil/komentar, reaksi anime, katalog Template Viral
// Port FETCH maker roccky_bot: endpoint provider publik (nexray/faa +
// aqul-brat + nekos.best; deline/zenzxz/waifu.pics mati 2026-12-28,
// spec tanpa pengganti ditandai providerDown di lib/scrapers-lite/
// maker.js dan dijawab jujur di sini), media
// lewat spool ctx.net (cap + SSRF guard), sticker webp via Bun.Image.
// Avatar fake/qc: gambar quote/caption bila ada, selain itu foto profil
// pengirim — di-upload ke uguu.se seperti roccky_bot karena provider
// menerima URL. HEAVY tidak ikut: amrender/jjam/bratvid*/audiosticker/
// asticker (ffmpeg/render CI) dan render AM/CapCut tviral (panduan saja).
import { closeSync, openSync, readSync, rmSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { apiUrl, pickText, pickUrl } from '../lib/apis.js';
import {
  MAKER_SPECS, REACTIONS, REACTION_HEADERS, parseReaction,
  parseTvId, reactionUrl, sniffMedia, tvDetail, tvListing, tvSearch,
  uploadUguu,
} from '../lib/scrapers-lite/maker.js';

const COMMANDS = [
  'attp', 'ttp', 'balogo', 'brathd', 'bratanime', 'bratgirl', 'brat', 'carbonify',
  'fakecall', 'fakedana', 'fakefbcomment', 'fakeff', 'fakeml', 'fakestory',
  'fakethreads', 'fakettcomment', 'fakettprofile', 'fakewachannel', 'fakewagroup',
  'fakeytcomment', 'iqc', 'msg', 'qc',
  ...Object.keys(REACTIONS),
  'smeme', 'tviral', 'templateviral', 'text2qr', 'wanted', 'wasted',
];

// Baca kepala file saja (sniff/JSON error) tanpa menelan spool utuh.
function readHead(path, max = 65536) {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(max);
    return buf.subarray(0, readSync(fd, buf, 0, max, 0));
  } finally { closeSync(fd); }
}
const mediaCap = (ctx, hard = 8 * 1048576) => Math.min(ctx.config?.mediaMaxBytes || hard, hard);
const pushNameOf = (ctx) => ctx.event?.pushName || ctx.event?.notifyName || 'User';
const numOf = (jid) => String(jid || '').split('@')[0].split(':')[0];

// Spool URL hasil provider lalu periksa isinya: provider kadang
// mengembalikan JSON {result:{download_url}} atau JSON error dengan
// HTTP 200 — jangan kirim itu sebagai gambar rusak. JSON berisi URL
// media di-spool sekali lagi (tetap lewat guard ctx.net).
async function spoolMaker(ctx, url, depth = 0, maxBytes) {
  const spool = await ctx.net.spool(url,
    { maxBytes: maxBytes || mediaCap(ctx), timeoutMs: 30_000 });
  let head; try { head = readHead(spool.path); } catch { head = Buffer.alloc(0); }
  if (sniffMedia(head)) return spool;
  const text = head.toString('utf8').trim();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* bukan JSON */ }
  const inner = parsed ? pickUrl(parsed) : null;
  spool.cleanup();
  if (inner && depth < 1) return spoolMaker(ctx, inner, depth + 1, maxBytes);
  const reason = (parsed && pickText(parsed)) || text.slice(0, 120);
  throw new Error(`provider tidak mengembalikan gambar${reason ? `: ${reason}` : ''}`);
}

// Kirim spool sebagai gambar/sticker. Sticker: webp apa adanya
// (animasi attp utuh), format lain di-convert Bun.Image fit 512
// (gif jadi frame pertama); convert gagal -> kirim gambar aslinya.
async function sendSpool(ctx, spool, { sticker = false, caption } = {}) {
  const sniff = sniffMedia(readHead(spool.path, 64));
  if (!sniff) throw new Error('hasil provider bukan gambar yang dikenali');
  if (sticker && sniff.kind !== 'webp') {
    const outPath = ctx.net.tmpPath('.webp');
    try {
      const bytes = await readFile(spool.path);
      const image = new Bun.Image(bytes);
      const meta = await image.metadata();
      const scale = Math.min(512 / (meta.width || 512), 512 / (meta.height || 512), 1);
      const w = Math.max(1, Math.round((meta.width || 512) * scale));
      const h = Math.max(1, Math.round((meta.height || 512) * scale));
      await new Bun.Image(bytes).resize(w, h).webp().write(outPath);
      return await ctx.ui.sendMedia(ctx.client, ctx.jid,
        { type: 'sticker', media: outPath, mimetype: 'image/webp' });
    } catch {
      // jatuh ke gambar asli di bawah (mis. gif yang tidak terbaca)
    } finally { rmSync(outPath, { force: true }); }
  }
  if (sticker && sniff.kind === 'webp') {
    return ctx.ui.sendMedia(ctx.client, ctx.jid,
      { type: 'sticker', media: spool.path, mimetype: 'image/webp' });
  }
  return ctx.ui.sendMedia(ctx.client, ctx.jid, {
    type: sniff.kind === 'mp4' ? 'video' : 'image',
    media: spool.path, mimetype: sniff.mime, caption,
  });
}

async function sendMakerUrl(ctx, url, opts = {}) {
  // bigImage (fakedana): hasil provider ~15 MB/3935px — spool cap
  // dinaikkan lalu downscale jpeg lebar maks 1080 agar ringan dikirim.
  const spool = await spoolMaker(ctx, url, 0, opts.bigImage ? 20 * 1048576 : undefined);
  try {
    if (opts.bigImage) {
      const outPath = ctx.net.tmpPath('.jpg');
      try {
        const bytes = await readFile(spool.path);
        const meta = await new Bun.Image(bytes).metadata();
        const w = Math.min(meta.width || 1080, 1080);
        const h = Math.max(1, Math.round((meta.height || w) * w / (meta.width || w)));
        await new Bun.Image(bytes).resize(w, h).jpeg().write(outPath);
        return await ctx.ui.sendMedia(ctx.client, ctx.jid,
          { type: 'image', media: outPath, mimetype: 'image/jpeg', caption: opts.caption });
      } catch { /* jatuh ke kirim asli di bawah */ } finally { rmSync(outPath, { force: true }); }
    }
    return await sendSpool(ctx, spool, opts);
  } finally { spool.cleanup(); }
}

// Gambar sumber user: quote/caption (image/sticker) -> download lokal.
// Return path tmp atau null bila tidak ada gambar terlampir.
async function attachedImagePath(ctx) {
  const message = ctx.event?.message || {};
  const quoted = message.extendedTextMessage?.contextInfo?.quotedMessage;
  let source = null;
  if (message.imageMessage || message.stickerMessage) source = ctx.event;
  else if (quoted?.imageMessage) source = { imageMessage: quoted.imageMessage };
  else if (quoted?.stickerMessage) source = { stickerMessage: quoted.stickerMessage };
  if (!source || typeof ctx.client?.message?.downloadToFile !== 'function') return null;
  const path = ctx.net.tmpPath('.img');
  try {
    await ctx.client.message.downloadToFile(source, path, { maxBytes: 5 * 1048576 });
    if (!statSync(path).size) throw new Error('gambar kosong');
    return path;
  } catch (error) {
    rmSync(path, { force: true });
    throw new Error(`gagal mengambil gambar terlampir: ${error.message}`);
  }
}

// Kecilkan lebar ke 720 (wanted/wasted) pakai Bun.Image; gambar yang
// sudah kecil / gagal dibaca diteruskan apa adanya.
async function resize720(ctx, path) {
  try {
    const bytes = await readFile(path);
    const meta = await new Bun.Image(bytes).metadata();
    if (!meta.width || meta.width <= 720) return path;
    const outPath = ctx.net.tmpPath('.jpg');
    const h = Math.max(1, Math.round(meta.height * 720 / meta.width));
    await new Bun.Image(bytes).resize(720, h).jpeg().write(outPath);
    rmSync(path, { force: true });
    return outPath;
  } catch { return path; }
}

// URL avatar publik untuk provider: gambar terlampir di-upload uguu;
// tanpa gambar, foto profil pengirim (spool -> upload; upload gagal ->
// URL CDN WhatsApp diteruskan langsung). needsImage = tanpa fallback PP.
async function avatarUrl(ctx, { needsImage = false, resize = false } = {}) {
  const attached = await attachedImagePath(ctx);
  if (attached) {
    const path = resize ? await resize720(ctx, attached) : attached;
    try { return await uploadUguu(path); } finally { rmSync(path, { force: true }); }
  }
  if (needsImage) {
    throw new Error(`reply gambar (atau kirim gambar dengan caption ${ctx.prefix}${ctx.command}) dulu ya`);
  }
  const me = ctx.senderAlt || ctx.sender;
  let ppUrl = null;
  try {
    ppUrl = (await ctx.client?.profile?.getProfilePicture?.(me))?.url || null;
  } catch { ppUrl = null; }
  if (!ppUrl) {
    throw new Error('foto profilmu tidak tersedia untuk avatar — reply gambar dengan command ini sebagai gantinya');
  }
  try {
    const spool = await ctx.net.spool(ppUrl, { maxBytes: 2 * 1048576, timeoutMs: 15_000 });
    try { return await uploadUguu(spool.path); } finally { spool.cleanup(); }
  } catch { return ppUrl; }
}

async function runSpec(ctx, spec) {
  const { command, text, prefix } = ctx;
  if (spec.providerDown) {
    await ctx.client.message.send(ctx.jid,
      `❌ ${prefix}${command} lagi tidak bisa: ${spec.providerDown}.`);
    return;
  }
  const arg = text.trim();
  if (!arg && !spec.noText) {
    await ctx.client.message.send(ctx.jid, `👉🏻 *Contoh*: ${prefix}${command} ${spec.example}`);
    return;
  }
  if (spec.max && arg.length > spec.max) {
    await ctx.client.message.send(ctx.jid, `❌ Maksimal ${spec.max} karakter.`);
    return;
  }
  const resolved = spec.resolve(arg, { pushName: pushNameOf(ctx) });
  const params = { ...(resolved.params || {}) };
  if (spec.avatarKey) {
    params[spec.avatarKey] = await avatarUrl(ctx,
      { needsImage: spec.needsImage, resize: spec.resize720 });
  }
  const url = resolved.url || apiUrl(resolved.provider, resolved.path, params);
  await sendMakerUrl(ctx, url, { sticker: spec.sticker, bigImage: spec.bigImage });
}

// brathd (premium di roccky_bot): nexray maker/brathd langsung
// (dulu brat -> upload -> tools/remini; remini live error 500).
async function runBratHd(ctx) {
  const { text, prefix } = ctx;
  const arg = text.trim();
  if (!arg) {
    await ctx.client.message.send(ctx.jid, `👉🏻 *Contoh*: ${prefix}brathd i'm here`);
    return;
  }
  if (arg.length > 150) {
    await ctx.client.message.send(ctx.jid, '❌ Maksimal 150 karakter.');
    return;
  }
  if (!ctx.isOwner) {
    const u = await ctx.db.users.get(ctx.senderAlt || ctx.sender);
    const premium = ctx.events?.isPremiumUser
      ? ctx.events.isPremiumUser(u)
      : Boolean(u?.premium || u?.premiumUntil > Date.now());
    if (!premium) {
      await ctx.client.message.send(ctx.jid,
        `⭐ ${prefix}brathd khusus premium. Ketik ${prefix}buyprem untuk info, atau pakai ${prefix}brat (gratis).`);
      return;
    }
  }
  await sendMakerUrl(ctx, apiUrl('nexray', 'maker/brathd', { text: arg }), { sticker: true });
}

async function runReaction(ctx) {
  const data = await ctx.net.fetchJson(reactionUrl(ctx.command),
    { headers: REACTION_HEADERS, maxBytes: 64 * 1024, timeoutMs: 15_000 });
  const url = parseReaction(data);
  if (!url) throw new Error('nekos.best tidak mengembalikan gambar');
  await sendMakerUrl(ctx, url, { sticker: true });
  const target = ctx.mentions?.[0] || ctx.quotedSender || '';
  if (target) {
    const me = ctx.senderAlt || ctx.sender;
    const same = numOf(target) === numOf(me);
    await ctx.client.message.send(ctx.jid,
      `✨ @${numOf(me)} ${REACTIONS[ctx.command]} ${same ? 'themselves' : `@${numOf(target)}`}`,
      { mentions: same ? [me] : [me, target] });
  }
}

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
    `🎬 ${prefix}tviral render <id> — panduan render (lite tidak render AM/CapCut)`,
    '',
    'Catatan jujur: Template Viral tidak membuka link preset alight.link / template_id CapCut di halaman publik, dan roccky-lite tidak punya render AM/CapCut — katalog, cover, dan preview saja; render lewat editor Template Viral / aplikasi AM/CapCut.',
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
  const detailCard = (d) => ui.sendCard(client, jid, {
    title: '🔥 Template Viral',
    body: detailBody(d),
    footer: tvAppLabel(d.app),
    thumbnailUrl: d.cover,
    net,
    buttons: [
      { text: '▶️ Preview', id: `${prefix}tviral preview ${d.id}` },
      { text: '🎬 Panduan render', id: `${prefix}tviral render ${d.id}` },
      { text: '🔀 Terkait', id: `${prefix}tviral terkait ${d.id}` },
    ],
  });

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
    const body = [
      `🎬 *Render${appName ? ` ${appName}` : ''}: ${data.title}*`,
      tvMeta(data) || null, '',
      'Render AM/CapCut tidak ikut di roccky-lite (butuh render CI/session CapCut), dan Template Viral tidak membuka link preset alight.link / template_id CapCut di halaman publik — jadi bot tidak bisa render langsung dari id ini.',
      '',
      '*Cara render manual:*',
      `1. Buka editor Template Viral: ${data.editorUrl}`,
      appName
        ? `2. Ikuti tombol/link di halaman itu untuk membuka template di aplikasi ${appName}, lalu ganti foto sejumlah slot${data.slots ? ` (${data.slots} foto)` : ''} dan ekspor.`
        : '2. Ikuti tombol/link di halaman itu untuk membuka template di aplikasinya, lalu ganti foto dan ekspor.',
      `3. Cek hasil geraknya dulu: ${prefix}tviral preview ${data.id}`,
      '',
      `🔀 Terkait: ${prefix}tviral terkait ${data.id} • 📄 Detail: ${prefix}tviral detail ${data.id}`,
    ].filter((line) => line != null).join('\n');
    await ui.sendCard(client, jid, {
      title: '🎬 Panduan render', body, footer: tvAppLabel(data.app),
      thumbnailUrl: data.cover, net,
      buttons: [
        { text: '▶️ Preview', id: `${prefix}tviral preview ${data.id}` },
        { text: '🔀 Terkait', id: `${prefix}tviral terkait ${data.id}` },
        { text: '📄 Detail', id: `${prefix}tviral detail ${data.id}` },
      ],
    });
    return;
  }

  await send(usage);
}

export default {
  commands: COMMANDS,
  category: 'maker',
  async run(ctx) {
    const { command } = ctx;
    try {
      ctx.ui.react?.(ctx.client, ctx.event, '🕒').catch(() => {});
      if (command === 'tviral' || command === 'templateviral') await runTviral(ctx);
      else if (command === 'brathd') await runBratHd(ctx);
      else if (REACTIONS[command]) await runReaction(ctx);
      else if (MAKER_SPECS[command]) await runSpec(ctx, MAKER_SPECS[command]);
      else await ctx.client.message.send(ctx.jid, `❌ Command maker tidak dikenal: ${command}`);
    } catch (error) {
      await ctx.client.message.send(ctx.jid,
        `❌ ${String(error?.message || error).slice(0, 300)}`).catch(() => {});
    }
  },
};
