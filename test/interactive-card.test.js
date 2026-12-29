// Regresi 2026-12-29: .tviral capcut list render, tap row detail ->
// kartu detail tampil "You received a message but your version of
// WhatsApp doesn't support it" di HP user. Penyebab: header card
// memakai cover JPEG asli raksasa (3414x1922/2,4 MB, 622x1106/
// 497 KB) tanpa jpegThumbnail/dimensi, dan nativeFlow tanpa
// messageParamsJson — menyimpang dari bentuk terbukti roccky_bot
// (prepareHeader + buildNativeFlow) dan menu lite yang render.
// Fix di helper bersama: header dinormalisasi JPEG <=720px +
// jpegThumbnail <=64 KB + width/height, messageParamsJson '{}',
// header selalu ada, fallback kartu teks -> teks polos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  cardMessage, listMessage, quickReplyMessage, sendCard, sendList,
  sendButtons, sendMedia,
} from '../lib/media/interactive.js';
import tviralPlugin from '../plugins/maker/tviral.js';

const HOME = join(import.meta.dir, '..');
const descriptor = (extra = {}) => ({
  url: 'https://mmg.example/h', directPath: '/h', mediaKey: new Uint8Array(32),
  fileSha256: new Uint8Array(32), fileEncSha256: new Uint8Array(32),
  fileLength: 12345, mediaKeyTimestamp: 99, mimetype: 'image/jpeg',
  jpegThumbnail: new Uint8Array([0xff, 0xd8, 1, 2]), width: 405, height: 720,
  ...extra,
});
const buttonsOf = (msg) => msg.interactiveMessage.nativeFlowMessage.buttons;
const paramsOf = (btn) => JSON.parse(btn.buttonParamsJson);

function assertGoldenCard(msg, { buttonNames, hasImage = true }) {
  const im = msg.interactiveMessage;
  assert.ok(im, 'interactiveMessage ada');
  assert.equal(typeof im.header.title, 'string');
  assert.equal(im.header.hasMediaAttachment, hasImage);
  if (hasImage) {
    const img = im.header.imageMessage;
    assert.ok(img.url && img.directPath && img.mediaKey, 'descriptor lengkap');
    assert.ok(img.jpegThumbnail?.length > 0 && img.jpegThumbnail.length <= 64 * 1024,
      'jpegThumbnail inline <=64 KB');
    assert.ok(img.width > 0 && img.width <= 720 && img.height > 0 && img.height <= 720,
      'dimensi header <=720');
    assert.equal(img.mimetype, 'image/jpeg');
  } else assert.equal(im.header.imageMessage, undefined);
  assert.deepEqual(im.contextInfo, {});
  assert.equal(im.nativeFlowMessage.messageParamsJson, '{}');
  assert.equal(im.nativeFlowMessage.messageVersion, 1);
  assert.deepEqual(buttonsOf(msg).map((b) => b.name), buttonNames);
}

test('golden payload: menu / tviral detail / capcut / busuu / list / buttons', () => {
  // Menu terbukti render: header gambar + 2 quick_reply + list.
  assertGoldenCard(cardMessage({
    title: '🤖 roccky-lite', body: 'Halo', footer: 'Bun + zapo-js',
    headerImage: descriptor(),
    buttons: [{ text: '👤 Profile', id: '.profile' }, { text: '⭐ Premium', id: '.buyprem' }],
    list: { buttonTitle: '📂 Lihat menu', sections: [{ title: 'Cepat', rows: [{ title: 'All', id: '.allmenu' }] }] },
  }), { buttonNames: ['quick_reply', 'quick_reply', 'single_select'] });
  // Detail tviral (kasus screenshot): header gambar + 3 quick_reply.
  const detail = cardMessage({
    title: '🔥 Template Viral', body: 'JJ AM 3 FOTO KECE', footer: '✂️ CapCut',
    headerImage: descriptor(),
    buttons: [
      { text: '▶️ Preview', id: '.tviral preview 1' },
      { text: '🎬 Panduan render', id: '.tviral render 1' },
      { text: '🔀 Terkait', id: '.tviral terkait 1' },
    ],
  });
  assertGoldenCard(detail, { buttonNames: ['quick_reply', 'quick_reply', 'quick_reply'] });
  assert.deepEqual(buttonsOf(detail).map((b) => paramsOf(b).id),
    ['.tviral preview 1', '.tviral render 1', '.tviral terkait 1']);
  // Sesi CapCut: header cover + 3 quick_reply, bentuk sama.
  assertGoldenCard(cardMessage({
    title: '🎬 CapCut Render', body: 'sesi', footer: 'premium', headerImage: descriptor(),
    buttons: [{ text: '▶️ Gas render', id: '.capcut gas' },
      { text: '🖼️ Mode foto', id: '.capcut mode' }, { text: '❌ Batal', id: '.capcut batal' }],
  }), { buttonNames: ['quick_reply', 'quick_reply', 'quick_reply'] });
  // Busuu soal bergambar: header + list jawaban.
  assertGoldenCard(cardMessage({
    title: '🦉 Busuu', body: 'soal', footer: 'Busuu', headerImage: descriptor(),
    list: { buttonTitle: 'Pilih jawaban', sections: [{ title: '🦉 Busuu', rows: [{ title: 'A', id: 'a' }] }] },
  }), { buttonNames: ['single_select'] });
  // Kartu tanpa gambar: header teks eksplisit, bukan header hilang.
  assertGoldenCard(cardMessage({
    title: 'Judul', body: 'isi', buttons: [{ text: 'Ping', id: '.ping' }],
  }), { buttonNames: ['quick_reply'], hasImage: false });
  // Descriptor cacat tidak ditempel.
  assertGoldenCard(cardMessage({
    title: 'Judul', body: 'isi', headerImage: { url: 'https://x/y.jpg' },
    buttons: [{ text: 'Ping', id: '.ping' }],
  }), { buttonNames: ['quick_reply'], hasImage: false });
  // List & buttons polos: messageParamsJson + contextInfo sama.
  for (const msg of [
    listMessage('Pilih', 'f', 'Pilih template',
      [{ title: 'CapCut', rows: [{ title: 'JJ', description: '✂️ CapCut', id: '.tviral detail 1' }] }]),
    quickReplyMessage('Halo', 'f', [{ text: 'Ping', id: '.ping' }]),
  ]) {
    assert.equal(msg.interactiveMessage.nativeFlowMessage.messageParamsJson, '{}');
    assert.deepEqual(msg.interactiveMessage.contextInfo, {});
  }
});

test('sendCard fallback: kartu penuh ditolak -> kartu teks -> teks polos', async () => {
  const sent = [];
  let calls = 0;
  const client = { message: {
    upload: async () => descriptor(),
    send: async (jid, content) => {
      calls += 1;
      if (calls === 1) throw new Error('ditolak');
      sent.push(content); return { id: 'x' };
    },
  } };
  const net = { spool: async () => { throw new Error('tidak dipakai'); } };
  const r = await sendCard(client, '628@s.whatsapp.net', {
    title: 'T', body: 'detail teks', thumbnailPath: join(HOME, 'media', 'profile.jpg'),
    home: HOME, net, buttons: [{ text: 'Ping', id: '.ping' }],
  });
  assert.equal(r.fallback, 'card-text');
  assert.equal(sent[0].interactiveMessage.header.hasMediaAttachment, false);
  assert.equal(sent[0].interactiveMessage.body.text, 'detail teks');

  const sent2 = [];
  let calls2 = 0;
  const client2 = { message: {
    upload: async () => descriptor(),
    send: async (jid, content) => {
      calls2 += 1;
      if (calls2 <= 2) throw new Error('ditolak');
      sent2.push(content); return { id: 'y' };
    },
  } };
  const r2 = await sendCard(client2, '628@s.whatsapp.net', {
    title: 'T', body: 'detail teks', thumbnailPath: join(HOME, 'media', 'profile.jpg'),
    home: HOME, net, buttons: [{ text: 'Ping', id: '.ping' }],
  });
  assert.equal(r2.fallback, 'text');
  assert.match(sent2[0], /detail teks/);
});

test('reproduksi screenshot: list tviral capcut -> tap row -> kartu detail ternormalisasi', async () => {
  const home = mkdtempSync(join(tmpdir(), 'lite-tviral-card-'));
  try {
    // Cover raksasa seperti aslinya (3414x1922, >512 KB).
    const coverPath = join(home, 'cover.jpg');
    const src = await Bun.file(join(HOME, 'media', 'profile.jpg')).arrayBuffer();
    await new Bun.Image(src).resize(3414, 1922).jpeg({ quality: 95 }).write(coverPath);
    // Padding setelah EOI: dimensi raksasa + ukuran >512 KB seperti
    // cover asli (metadata/resize Bun.Image tetap membaca JPEG-nya).
    const { appendFileSync } = await import('node:fs');
    appendFileSync(coverPath, Buffer.alloc(2_400_000, 7));
    assert.ok(statSync(coverPath).size > 512 * 1024, 'cover uji memang besar');

    const listingHtml = '<html><h1>CapCut</h1>' + [
      [7190, 'BUAT GAME PLAY CUY'], [202, 'ini anak kedua'], [178, 'JJ TEKOMU'],
      [190, 'jelek jelek gini'], [11821, 'JJ AM 3 FOTO KECE'],
    ].map(([id, title]) => `<a href="/id/t/${id}">${title}</a>`).join('') + '</html>';
    const detailHtml = '<html><h1>JJ AM 3 FOTO KECE</h1>'
      + '<p>Pakai template CapCut ini (3 foto, 15 detik, 9:16)</p>'
      + '<div class="tv-entry"></div></html>';
    const sent = [];
    const uploads = [];
    const client = { message: {
      send: async (jid, content) => { sent.push(content); return { id: `m${sent.length}` }; },
      upload: async (path, opts) => {
        const meta = await new Bun.Image(await Bun.file(path).arrayBuffer()).metadata();
        uploads.push({ path, opts, meta, size: statSync(path).size });
        return descriptor({ fileLength: statSync(path).size });
      },
    } };
    const net = {
      fetchText: async (url) => (url.includes('/id/t/') ? detailHtml : listingHtml),
      spool: async () => ({
        path: coverPath, contentType: 'image/jpeg',
        size: statSync(coverPath).size, cleanup() {},
      }),
      tmpPath: (ext) => join(home, `tmp${ext}`),
    };
    const ui = { sendCard, sendList, sendButtons, sendMedia };
    const base = {
      client, jid: '628222@s.whatsapp.net', prefix: '.', command: 'tviral',
      net, ui, config: { mediaMaxBytes: 16 * 1048576 }, host: { home },
    };
    // 1) .tviral capcut -> list "Pilih template" (render di screenshot).
    await tviralPlugin.run({ ...base, text: 'capcut' });
    const list = sent[sent.length - 1];
    const listBtn = buttonsOf(list).find((b) => b.name === 'single_select');
    assert.ok(listBtn, 'list single_select terkirim');
    const rows = paramsOf(listBtn).sections[0].rows;
    const row = rows.find((r) => r.title.includes('JJ AM 3 FOTO'));
    assert.ok(row, 'row JJ AM 3 FOTO KECE ada');
    assert.equal(row.id, '.tviral detail 11821');
    // 2) Tap row -> command detail -> kartu detail (yang unsupported).
    await tviralPlugin.run({ ...base, text: row.id.replace('.tviral ', '') });
    const detail = sent[sent.length - 1];
    assertGoldenCard(detail, { buttonNames: ['quick_reply', 'quick_reply', 'quick_reply'] });
    assert.match(detail.interactiveMessage.body.text, /JJ AM 3 FOTO KECE/);
    // Upload header sudah ternormalisasi sebelum dikirim.
    assert.equal(uploads.length, 1);
    assert.ok(Math.max(uploads[0].meta.width, uploads[0].meta.height) <= 720,
      `header ter-upload ${uploads[0].meta.width}x${uploads[0].meta.height} <=720`);
    assert.ok(uploads[0].size <= 512 * 1024, 'header ter-upload <=512 KB');
    const img = detail.interactiveMessage.header.imageMessage;
    assert.ok(img.jpegThumbnail.length <= 64 * 1024);
    assert.ok(img.width <= 720 && img.height <= 720);
  } finally { rmSync(home, { recursive: true, force: true }); }
});
