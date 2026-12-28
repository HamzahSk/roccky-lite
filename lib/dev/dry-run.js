// Dry-run: mock client + mock fetch membuktikan semua command, hook,
// antrean, database, dan transport tanpa WhatsApp/jaringan asli.
// Dipakai `bun run dry` dan binary `--dry-run` di folder bersih.
// Dipisah dari index.js (v0.7.0) agar entry point fokus ke runtime;
// dependensi runtime disuntik dari index.js lewat objek deps.
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { createQueue } from '../core/queue.js';

export async function runDry(deps) {
  const {
    HOME, config, registry, state, db, sessions, events, ui,
    createNet, createDatabase, createEvents, friendlyError,
    handleMessage, handleGroup, setClient, setNet, startedAt, getRegistry,
  } = deps;
  const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const json = (obj) => new Response(JSON.stringify(obj), { headers: { 'content-type': 'application/json' } });
  const mockFetch = async (url) => {
    const u = String(url);
    if (u.includes('geocoding-api.open-meteo')) return json({ results: [{ name: 'Pontianak', latitude: -0.02, longitude: 109.34 }] });
    if (u.includes('api.open-meteo')) return json({ current: { temperature_2m: 31.2, relative_humidity_2m: 78, weather_code: 61, wind_speed_10m: 9 } });
    if (u.includes('frankfurter')) return json({ amount: 100, base: 'USD', date: '2026-12-28', rates: { IDR: 1_600_000 } });
    if (u.includes('mymemory')) return json({ responseData: { translatedText: 'hello world' } });
    if (u.includes('wikipedia')) return json({ title: 'Pontianak', extract: 'Kota di Kalimantan Barat.', content_urls: { desktop: { page: 'https://id.wikipedia.org/wiki/Pontianak' } } });
    if (u.includes('aladhan')) return json({ data: { timings: { Fajr: '04:30', Dhuhr: '11:50', Asr: '15:10', Maghrib: '18:05', Isha: '19:20' }, date: { readable: '28 Dec 2026' } } });
    if (u.includes('qrserver') || u.includes('img.example')) {
      return new Response(PNG, { headers: { 'content-type': 'image/png', 'content-length': String(PNG.length) } });
    }
    if (u.includes('video.example')) {
      return new Response(new Uint8Array(2048), { headers: { 'content-type': 'video/mp4', 'content-length': '2048' } });
    }
    if (u.includes('audio.example')) {
      // OGG/Opus asli 1 detik: sniff lib/media/audio.js harus mengenalinya
      // sebagai VN valid tanpa konversi/unduhan ffmpeg saat dry-run.
      const ogg = Buffer.from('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', 'base64');
      return new Response(ogg, { headers: { 'content-type': 'audio/ogg', 'content-length': String(ogg.length) } });
    }
    if (u.includes('doc.example')) {
      return new Response(new Uint8Array(1024), { headers: { 'content-type': 'application/pdf', 'content-length': '1024' } });
    }
    if (u.includes('nekos.best')) return json({ results: [{ url: 'https://img.example/reaction.png' }] });
    if (u.includes('api.nexray.loc.cc/maker/attp')) {
      return new Response(PNG, { headers: { 'content-type': 'image/png', 'content-length': String(PNG.length) } });
    }
    if (u.includes('raw.githubusercontent.com/HamzahSk/Aiyam-media')) {
      // Thumbnail menu default (config DEFAULT_MENU_IMAGE).
      return new Response(PNG, { headers: { 'content-type': 'image/png', 'content-length': String(PNG.length) } });
    }
    if (u.includes('capcut.com/kep/api/getSimilarTemplates')) {
      return json({ status: 1000, data: { videoTemplateList: { videoTemplates: [{ templateId: '7123456789012345678' }] } } });
    }
    if (u.includes('capcut.com/kep/api/getTemplateRelatedKep')) {
      return json({ status: 1000, data: { pageInfoList: [{ pageID: 'page-1' }] } });
    }
    if (u.includes('capcut.com/kep/api/getKepTemplateList')) {
      return json({ status: 1000, data: { videoTemplates: [{
        templateId: '7123456789012345678', title: 'JJ Foto Viral', biz_vip_pay: 0,
        templateDuration: 15000, coverWidth: 1080, coverHeight: 1920,
      }] } });
    }
    if (u.includes('yt-meta.convert1s.com/search')) {
      return json({ items: [{
        id: 'jNQXAC9IVRw', title: 'Lagu Tes', uploaderName: 'Channel Tes',
        duration: 187, thumbnailUrl: 'https://i.ytimg.com/vi/jNQXAC9IVRw/hqdefault.jpg',
      }] });
    }
    if (u.includes('hub.convert1s.com/api/app-policy')) return json({});
    if (u.includes('hub.convert1s.com/api/download')) {
      return json({ status: 'done', title: 'Lagu Tes', duration: '3:07',
        downloadUrl: 'https://audio.example/lagu.ogg' });
    }
    if (u.includes('i.ytimg.com')) {
      return new Response(PNG, { headers: { 'content-type': 'image/png', 'content-length': String(PNG.length) } });
    }
    if (u.includes('thumb-huge.example')) { // >512 KB dan bukan gambar valid
      const junk = Buffer.alloc(600_000, 7);
      return new Response(junk, { headers: { 'content-type': 'image/png', 'content-length': String(junk.length) } });
    }
    return new Response('not found', { status: 404 });
  };
  const net = createNet({ home: HOME, config, fetchImpl: mockFetch });
  setNet(net);
  if (!config.owner) config.owner = '628111111111';

  const sent = [];
  const GROUP = '120363000000000000@g.us';
  const client = {
    message: {
      send: async (jid, content, opts) => { sent.push({ jid, content, opts }); return { id: `mock-${sent.length}` }; },
      downloadToFile: async (_source, path) => { writeFileSync(path, PNG); },
      // Descriptor upload untuk header card (bentuk WaMediaUploadResult).
      upload: async (_path, opts) => ({
        url: 'https://mmg.example/thumb', directPath: '/thumb',
        mediaKey: new Uint8Array(32), fileSha256: new Uint8Array(32),
        fileEncSha256: new Uint8Array(32), fileLength: PNG.length,
        mediaKeyTimestamp: 1, mimetype: opts?.mimetype,
      }),
    },
    profile: {
      setPushName: async () => {}, setStatus: async () => {},
      setProfilePicture: async () => {},
      getStatus: async () => ({ status: 'bio dry' }),
      getProfilePicture: async () => null,
    },
    privacy: {
      blocked: [],
      blockUser: async (jid) => { client.privacy.blocked.push(jid); },
      unblockUser: async (jid) => {
        client.privacy.blocked = client.privacy.blocked.filter((b) => b !== jid);
      },
    },
    group: {
      left: [],
      leaveGroup: async (jids) => { client.group.left.push(...jids); },
      queryGroupMetadata: async (jid) => ({
        jid, subject: 'Grup Tes', desc: 'deskripsi', size: 3,
        participants: [
          { jid: '628111111111@s.whatsapp.net', phoneNumber: '628111111111@s.whatsapp.net', isAdmin: true, isSuperAdmin: false },
          { jid: '628222222222@s.whatsapp.net', phoneNumber: '628222222222@s.whatsapp.net', isAdmin: false, isSuperAdmin: false },
          { jid: '628333333333@s.whatsapp.net', phoneNumber: '628333333333@s.whatsapp.net', isAdmin: false, isSuperAdmin: false },
        ],
      }),
    },
  };
  setClient(client);

  let seq = 0;
  const ev = (text, { jid = '628111111111@s.whatsapp.net', sender, message } = {}) => ({
    key: {
      remoteJid: jid, id: `dry-${seq += 1}`, fromMe: false,
      participant: sender || (jid.endsWith('@g.us') ? '628111111111@s.whatsapp.net' : undefined),
    },
    message: message || { conversation: text },
  });
  const failures = [];
  const check = (label, cond) => { if (!cond) failures.push(label); };
  const lastText = () => {
    const c = sent[sent.length - 1]?.content;
    return typeof c === 'string' ? c : c?.text || JSON.stringify(c || '');
  };
  const run = async (label, event, expect) => {
    const before = sent.length;
    await handleMessage(event);
    const ok = sent.length > before && (!expect || expect(sent.slice(before)));
    check(label, ok);
    if (!ok) console.error(`[dry-run] ✗ ${label} -> ${lastText().slice(0, 160)}`);
  };

  check('lazy: belum ada plugin termuat saat start', registry.loadedCount() === 0);
  await run('ping', ev('.ping'), () => lastText().includes('pong!'));
  check('lazy: hanya basic+hook termuat setelah .ping', registry.loadedCount() >= 1 && registry.loadedCount() < registry.entries.length);
  // Menu interaktif (bentuk awal v0.7.0, dikembalikan di v0.7.5):
  // SATU pesan — header thumbnail URL default + info user/bot +
  // tombol Profile/Premium + list (All Menu di list, bukan tombol)
  // + kategori; payload tap = command terdaftar.
  const payloadIds = (msgs) => [...JSON.stringify(msgs).matchAll(/\\?"id\\?":\\?"(\.[^"\\]+)\\?"/g)].map((m) => m[1]);
  const registered = (id) => registry.entries.some((e) => e.commands.includes(id.slice(1).split(' ')[0]));
  await run('help-menu', ev('.help'), (s) => {
    const all = JSON.stringify(s);
    return all.includes('Status:') && all.includes('Limit:') && all.includes('command')
      && payloadIds(s).includes('.allmenu') && payloadIds(s).includes('.profile')
      && payloadIds(s).some((id) => id.startsWith('.menu '))
      && payloadIds(s).every(registered);
  });
  await run('menu', ev('.menu'), (s) => {
    if (s.length !== 1) return false;
    const im = s[0].content.interactiveMessage;
    if (!im?.header?.hasMediaAttachment || !im.header.imageMessage?.url) return false;
    const names = im.nativeFlowMessage.buttons.map((b) => b.name);
    if (names.join(',') !== 'quick_reply,quick_reply,single_select') return false;
    const quickIds = im.nativeFlowMessage.buttons.slice(0, 2)
      .map((b) => JSON.parse(b.buttonParamsJson).id);
    const list = JSON.parse(im.nativeFlowMessage.buttons[2].buttonParamsJson);
    return quickIds.join(',') === '.profile,.buyprem'
      && list.sections[0].title === 'Cepat'
      && list.sections[0].rows[0].id === '.allmenu'
      && list.sections[1].rows.some((r) => r.id.startsWith('.menu '))
      && payloadIds(s).every(registered);
  });
  await run('menu-kategori', ev('.menu main'), (s) => {
    const ids = payloadIds(s);
    return ids.includes('.help ping') && ids.every(registered);
  });
  await run('menu-tap-kategori', ev('', { message: { listResponseMessage: { singleSelectReply: { selectedRowId: '.menu main' } } } }),
    (s) => payloadIds(s).includes('.help menu'));
  await run('help-command', ev('.help ping'), (s) => JSON.stringify(s).includes('.ping')
    && payloadIds(s).includes('.menu main') && payloadIds(s).includes('.menu'));
  await run('menu-kategori-asing', ev('.menu ngawur'), () => lastText().includes('tidak ada'));
  await run('list', ev('.list'), () => Boolean(sent[sent.length - 1].content.interactiveMessage));
  await run('button-reply', ev('', { message: { interactiveResponseMessage: { nativeFlowResponseMessage: { paramsJson: '{"id":".ping"}' } } } }),
    () => lastText().includes('pong!'));
  await run('progress', ev('.progress'), (s) => s.length === 4);
  await run('poll', ev('.poll Makan? | Nasi | Mie'), () => sent[sent.length - 1].content.type === 'poll');
  await run('album', ev('.album https://img.example/a.png https://img.example/b.png'), (s) => s.length === 2);
  await run('cuaca', ev('.cuaca Pontianak'), () => lastText().includes('31.2'));
  await run('kurs', ev('.kurs 100 USD IDR'), () => lastText().includes('IDR'));
  await run('tr', ev('.tr en halo dunia'), () => lastText().includes('hello world'));
  await run('wiki', ev('.wiki Pontianak'), () => lastText().includes('Kalimantan'));
  await run('qr', ev('.qr https://example.com'), () => sent[sent.length - 1].content.type === 'image');
  await run('sholat', ev('.sholat Pontianak'), () => lastText().includes('Maghrib 18:05'));
  await run('dl', ev('.dl https://video.example/v.mp4'), () => sent[sent.length - 1].content.type === 'video');
  await run('sticker-url', ev('.sticker https://img.example/a.png'),
    () => sent[sent.length - 1].content.type === 'sticker');
  await run('sticker-quote', ev('', {
    message: { extendedTextMessage: { text: '.sticker', contextInfo: { quotedMessage: { imageMessage: { mimetype: 'image/png' } } } } },
  }), () => sent[sent.length - 1].content.type === 'sticker');

  // --- Fondasi media: vn/ptv/doc/audio/video/img + helper ui -------
  await run('vn', ev('.vn https://audio.example/a.ogg halo vn'),
    (s) => s[0].content.type === 'audio' && s[0].content.ptt === true
      && s[0].content.mimetype === 'audio/ogg; codecs=opus' && s[1]?.content === 'halo vn');
  await run('ptv', ev('.ptv https://video.example/v.mp4'),
    () => sent[sent.length - 1].content.type === 'ptv');
  await run('doc', ev('.doc https://doc.example/laporan.pdf Ini laporan'),
    () => { const c = sent[sent.length - 1].content; return c.type === 'document' && c.fileName === 'laporan.pdf' && c.caption === 'Ini laporan'; });
  await run('audio', ev('.audio https://audio.example/a.ogg'),
    () => { const c = sent[sent.length - 1].content; return c.type === 'audio' && !c.ptt; });
  await run('video', ev('.video https://video.example/v.mp4 caption video'),
    () => { const c = sent[sent.length - 1].content; return c.type === 'video' && c.caption === 'caption video'; });
  await run('img', ev('.img https://img.example/a.png caption gambar'),
    () => { const c = sent[sent.length - 1].content; return c.type === 'image' && c.caption === 'caption gambar'; });
  await run('vn-bukan-audio', ev('.vn https://img.example/a.png'),
    () => lastText().includes('bukan audio'));
  {
    const JID = '628111111111@s.whatsapp.net';
    const card = await ui.sendCard(client, JID, {
      title: 'Judul', body: 'Isi *card*', footer: 'roccky-lite',
      buttons: [{ text: 'Ping', id: '.ping' }],
      thumbnailUrl: 'https://img.example/thumb.png', net,
    });
    const cardMsg = sent[sent.length - 1].content.interactiveMessage;
    check('card-thumbnail', card.withThumbnail === true
      && cardMsg.header.hasMediaAttachment === true
      && Boolean(cardMsg.header.imageMessage.url)
      && cardMsg.nativeFlowMessage.buttons.length === 1);
    const bad = await ui.sendCard(client, JID, {
      title: 'Judul', body: 'Isi card', buttons: [{ text: 'Ping', id: '.ping' }],
      thumbnailUrl: 'https://thumb-huge.example/big.png', net,
    });
    const badMsg = sent[sent.length - 1].content.interactiveMessage;
    check('card-thumbnail-gagal-fallback', bad.withThumbnail === false
      && !badMsg.header.imageMessage
      && badMsg.body.text === 'Isi card'
      && badMsg.nativeFlowMessage.buttons.length === 1);
    // URL thumbnail gagal (404) -> fallback media/profile.jpg lokal.
    const fbCard = await ui.sendCard(client, JID, {
      title: 'Judul', body: 'Isi fallback', buttons: [{ text: 'Ping', id: '.ping' }],
      thumbnailUrl: 'https://thumb-404.example/x.jpg',
      thumbnailFallbackPath: join(HOME, 'media', 'profile.jpg'), net, home: HOME,
    });
    check('card-thumbnail-fallback-lokal', fbCard.withThumbnail === true
      && Boolean(sent[sent.length - 1].content.interactiveMessage.header.imageMessage?.url));
    // File lokal >512 KB di-resize, bukan dibuang.
    {
      const { mkdtempSync, rmSync: rmT, statSync: statT, writeFileSync: wfBig } = await import('node:fs');
      const { tmpdir: tmpT } = await import('node:os');
      const homeT = mkdtempSync(join(tmpT(), 'lite-thumb-'));
      const bigPath = join(homeT, 'big.jpg');
      // JPEG valid + padding setelah EOI: >512 KB tapi metadata terbaca.
      const src = Buffer.from(await Bun.file(join(HOME, 'media', 'profile.jpg')).arrayBuffer());
      wfBig(bigPath, Buffer.concat([src, Buffer.alloc(600_000, 3)]));
      const bigSize = statT(bigPath).size;
      const bigCard = await ui.sendCard(client, JID, {
        title: 'Judul', body: 'Isi besar', buttons: [{ text: 'Ping', id: '.ping' }],
        thumbnailPath: bigPath, home: homeT,
      });
      check('card-thumbnail-resize-512kb', bigSize > 512 * 1024 && bigCard.withThumbnail === true);
      rmT(homeT, { recursive: true, force: true });
    }
    await ui.sendCard(client, JID, {
      title: 'Judul', body: 'Isi tanpa tombol',
      thumbnailUrl: 'https://img.example/thumb.png', net,
    });
    check('card-tanpa-tombol-gambar',
      Boolean(sent[sent.length - 1].content.imageMessage?.caption?.includes('Isi tanpa tombol')));
    await ui.sendList(client, JID, {
      text: 'Pilih satu:', buttonTitle: 'Lihat opsi',
      sections: [{ title: 'Basic', rows: [{ title: 'Ping', description: 'tes', id: '.ping' }] }],
    });
    check('sendList', sent[sent.length - 1].content.interactiveMessage
      .nativeFlowMessage.buttons[0].name === 'single_select');
    await ui.sendMedia(client, JID, { type: 'gif', media: '/tmp/x.mp4', caption: 'gif!' });
    const gif = sent[sent.length - 1].content;
    check('sendMedia-gif', gif.type === 'video' && gif.gifPlayback === true && gif.mimetype === 'video/mp4');
    // Preview link native zapo (typed text + linkPreview override):
    // teks memuat URL = matchedText, title/description, thumbnail
    // JPEG kecil hasil resize; URL thumb gagal -> preview tanpa byte.
    const pv = await ui.sendLinkPreview(client, JID, {
      title: 'Lagu Tes', body: 'Channel Tes • ⏱️ 3:07',
      thumbnailUrl: 'https://i.ytimg.com/vi/jNQXAC9IVRw/hqdefault.jpg',
      sourceUrl: 'https://www.youtube.com/watch?v=jNQXAC9IVRw',
      text: '🎵 *Lagu Tes*\n⏳ Mengirim audio…', net,
    });
    const pvMsg = sent[sent.length - 1].content;
    const lp = pvMsg?.linkPreview;
    check('link-preview', pv.withPreview === true && pv.withThumbnailBytes === true
      && pvMsg.type === 'text'
      && lp?.matchedText === 'https://www.youtube.com/watch?v=jNQXAC9IVRw'
      && pvMsg.text.includes(lp.matchedText) && pvMsg.text.includes('Lagu Tes')
      && lp?.title === 'Lagu Tes' && lp?.description.includes('3:07')
      && lp?.thumbnail?.bytes?.length > 0 && lp.thumbnail.bytes.length <= 64 * 1024
      && lp.thumbnail.bytes[0] === 0xff && lp.thumbnail.bytes[1] === 0xd8
      && !pvMsg.interactiveMessage && !pvMsg.extendedTextMessage);
    const pvBad = await ui.sendLinkPreview(client, JID, {
      title: 'Tanpa Thumb', body: 'x', thumbnailUrl: 'https://thumb-404.example/x.jpg',
      sourceUrl: 'https://example.com', text: 'teks preview', net,
    });
    const lpBad = sent[sent.length - 1].content?.linkPreview;
    check('link-preview-thumb-gagal', pvBad.withPreview === true
      && pvBad.withThumbnailBytes === false
      && lpBad?.matchedText === 'https://example.com' && !lpBad?.thumbnail);
    check('parseButtonId',
      ui.parseButtonId({ interactiveResponseMessage: { nativeFlowResponseMessage: { paramsJson: '{"id":".ping"}' } } }) === '.ping'
      && ui.parseButtonId({ listResponseMessage: { singleSelectReply: { selectedRowId: '.help' } } }) === '.help'
      && ui.parseButtonId({ conversation: 'halo' }) === null);
  }

  // .play: pesan teks metadata + thumbnail preview link (TANPA
  // tombol/interactiveMessage) dikirim duluan, baru audio.
  const previewKinds = (s) => s.map((m) => m.content.type === 'text' && m.content.linkPreview
    ? 'preview'
    : m.content.type === 'audio' ? 'audio'
      : m.content.interactiveMessage ? 'interactive' : 'text');
  await run('play-preview-audio', ev('.play lagu tes'), (s) => {
    const kinds = previewKinds(s);
    const pv = s[kinds.indexOf('preview')]?.content;
    const lp = pv?.linkPreview;
    return kinds.indexOf('preview') > -1
      && kinds.indexOf('preview') < kinds.indexOf('audio')
      && kinds.filter((k) => k === 'preview').length === 1
      && !kinds.includes('interactive')
      && lp.matchedText.includes('watch?v=jNQXAC9IVRw')
      && pv.text.includes(lp.matchedText)
      && pv.text.includes('Lagu Tes') && pv.text.includes('3:07')
      && lp.title === 'Lagu Tes' && lp.description.includes('Channel Tes')
      && lp.description.includes('3:07')
      && lp.thumbnail?.bytes?.length > 0
      && !pv.text.includes('Pilihan:');
  });
  await run('ytmp3-preview-audio', ev('.ytmp3 https://youtu.be/jNQXAC9IVRw'), (s) => {
    const kinds = previewKinds(s);
    const pv = s[kinds.indexOf('preview')]?.content;
    return kinds.indexOf('preview') > -1
      && kinds.indexOf('preview') < kinds.indexOf('audio')
      && kinds.filter((k) => k === 'preview').length === 1
      && !kinds.includes('interactive')
      && pv.text.includes('MP3 128kbps')
      && pv.text.includes(pv.linkPreview.matchedText)
      && !pv.text.includes('Pilihan:');
  });

  await run('math', ev('.math'), () => lastText().includes('Berapa'));
  await run('jawab-salah', ev('.jawab -999'), () => lastText().includes('Belum tepat'));
  const quiz = state.get('quiz:628111111111@s.whatsapp.net');
  await run('jawab-benar', ev(`.jawab ${quiz?.answer}`), () => lastText().includes('Benar'));
  await run('tebak', ev('.tebak'), () => lastText().includes('Tebak kata'));
  const word = state.get('quiz:628111111111@s.whatsapp.net');
  await run('jawab-kata', ev(`.jawab ${word?.answer}`), () => lastText().includes('Benar'));

  await run('antilink-on', ev('.antilink on', { jid: GROUP }), () => lastText().includes('ON'));
  await run('welcome-on', ev('.welcome on', { jid: GROUP }), () => lastText().includes('ON'));
  const beforeLink = sent.length;
  await handleMessage(ev('cek https://spam.example/x', { jid: GROUP, sender: '628222222222@s.whatsapp.net' }));
  check('antilink-revoke', sent.slice(beforeLink).some((s) => s.content.type === 'revoke'));
  const beforeWelcome = sent.length;
  await handleGroup({
    groupJid: GROUP, action: 'add',
    participants: [{ jid: '628444444444@s.whatsapp.net', phoneJid: '628444444444@s.whatsapp.net' }],
  });
  check('welcome-send', sent.length > beforeWelcome && lastText().includes('@628444444444'));
  await run('groupinfo', ev('.groupinfo', { jid: GROUP }), () => lastText().includes('Grup Tes'));
  await run('tagall', ev('.tagall halo', { jid: GROUP }),
    () => (sent[sent.length - 1].content.contextInfo?.mentionedJid?.length || 0) === 3);
  // --- Events: anticall, welcome custom, goodbye, premium, sewa ------
  await run('anticall-status', ev('.anticall'), () => lastText().includes('Anticall'));
  await run('anticall-on', ev('.anticall on'), () => lastText().includes('ON'));
  const beforeCall = sent.length;
  await events.handleCall({ type: 'offer', callerPnJid: '628777777777@s.whatsapp.net', isVideo: false });
  check('anticall-block', client.privacy.blocked.includes('628777777777@s.whatsapp.net')
    && sent.slice(beforeCall).some((x) => String(x.content).includes('tidak menerima panggilan')));
  await events.handleCall({ type: 'offer', callerPnJid: '628111111111@s.whatsapp.net' }); // owner bebas
  check('anticall-owner-bebas', !client.privacy.blocked.includes('628111111111@s.whatsapp.net'));
  await run('unblock', ev('.unblock 628777777777'), () => lastText().includes('dibuka blokirnya')
    && !client.privacy.blocked.includes('628777777777@s.whatsapp.net'));

  await run('welcome-set', ev('.welcome set Halo @user di @group, anggota ke-@count!', { jid: GROUP }),
    () => lastText().includes('Template welcome'));
  const beforeWelcome2 = sent.length;
  await handleGroup({
    groupJid: GROUP, action: 'add',
    participants: [
      { jid: '628444444444@s.whatsapp.net', phoneJid: '628444444444@s.whatsapp.net' },
      { jid: '628555555555@s.whatsapp.net', phoneJid: '628555555555@s.whatsapp.net' },
    ],
  });
  check('welcome-batch-custom', sent.length === beforeWelcome2 + 1
    && lastText().includes('@628444444444') && lastText().includes('@628555555555')
    && lastText().includes('Grup Tes') && lastText().includes('ke-3'));
  await run('goodbye-on', ev('.goodbye on', { jid: GROUP }), () => lastText().includes('ON'));
  const beforeGoodbye = sent.length;
  await handleGroup({
    groupJid: GROUP, action: 'remove',
    participants: [{ jid: '628444444444@s.whatsapp.net', phoneJid: '628444444444@s.whatsapp.net' }],
  });
  check('goodbye-send', sent.length > beforeGoodbye && lastText().includes('keluar dari'));
  await run('groupevent-on', ev('.groupevent on', { jid: GROUP }), () => lastText().includes('ON'));
  const beforePromote = sent.length;
  await handleGroup({
    groupJid: GROUP, action: 'promote',
    participants: [{ jid: '628222222222@s.whatsapp.net', phoneJid: '628222222222@s.whatsapp.net' }],
  });
  check('promote-notif', sent.length > beforePromote && lastText().includes('sekarang admin'));

  await run('addprem', ev('.addprem 628555555555 7d'), (x) => x.some((m) => String(m.content).includes('premium sampai')));
  check('addprem-db', (await db.users.get('628555555555@s.whatsapp.net')).premium === true);
  await run('cekprem', ev('.cekprem 628555555555'), () => lastText().includes('premium sampai'));
  await run('listprem', ev('.listprem'), () => lastText().includes('User premium'));
  await run('buyprem', ev('.buyprem'), () => lastText().includes('Premium roccky-lite'));
  await run('sewa-add', ev('.sewa add 30d', { jid: GROUP }), () => lastText().includes('Sewa grup aktif'));
  await run('sewa-cek', ev('.sewa cek', { jid: GROUP }), () => lastText().includes('Sewa grup ini aktif'));
  await run('delprem', ev('.delprem 628555555555'), () => lastText().includes('dicabut'));

  // Expiry deterministik: db temp + jam palsu + timer injeksi.
  {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const homeE = mkdtempSync(join(tmpdir(), 'lite-ev-'));
    const dbE = createDatabase({ home: homeE, config: {} });
    await dbE.init();
    let fakeNow = 1_800_000_000_000;
    const sentE = [];
    const leftE = [];
    const clientE = {
      message: { send: async (jid, content) => { sentE.push({ jid, content }); } },
      group: { leaveGroup: async (jids) => { leftE.push(...jids); },
        queryGroupMetadata: async () => ({ subject: 'Grup E', size: 2, participants: [] }) },
      privacy: { blockUser: async () => {} },
    };
    const evE = createEvents({
      db: dbE, state, config: { ...config, phone: '628111111111' },
      getClient: () => clientE, nowFn: () => fakeNow,
      setTimer: () => ({ unref() {} }), clearTimer: () => {},
    });
    await evE.grantPremium('628666666666@s.whatsapp.net', 3_600_000); // 1 jam
    await evE.setRent(GROUP, 3_600_000, 'owner');
    check('expiry-terjadwal', evE._test.entries().length === 2);
    fakeNow += 3_600_001; // lewati expiry
    await evE.runDue();
    check('premium-expire', (await dbE.users.get('628666666666@s.whatsapp.net')).premium === false
      && sentE.some((x) => String(x.content).includes('Premium kamu sudah berakhir')));
    check('sewa-expire-leave', leftE.includes(GROUP)
      && (await dbE.groups.get(GROUP, { light: true })).rentUntil === 0);
    // Bot ditambah ke grup -> intro
    const beforeIntro = sentE.length;
    await evE.handleGroup({
      groupJid: GROUP, action: 'add',
      participants: [{ jid: '628111111111@s.whatsapp.net', phoneJid: '628111111111@s.whatsapp.net' }],
    });
    check('bot-join-intro', sentE.length > beforeIntro
      && String(sentE[sentE.length - 1].content).includes('roccky-lite'));
    evE.stop();
    await dbE.close();
    rmSync(homeE, { recursive: true, force: true });
  }

  // --- Porting v0.6.0: perwakilan tiap batch kategori ---------------
  await run('maker-attp', ev('.attp halo lite'), (s) => s.some((m) => m.content.type === 'sticker'));
  await run('maker-reaction', ev('.hug'), (s) => s.some((m) => ['image','sticker'].includes(m.content.type)));
  await run('tools-morse', ev('.morse sos'), () => /[•.]/.test(lastText()));
  await run('download-usage', ev('.tiktok'), () => lastText().includes('.tiktok'));
  await run('explore-usage', ev('.ytsearch'), () => sent.length > 0);
  await run('ai-tanpa-key', ev('.ai halo'), () => lastText().includes('AI_GATEWAY_KEY'));
  await run('quiz-mulai', ev('.caklontong', { jid: GROUP }), () => sent.length > 0);
  await run('quiz-skip', ev('.skipcak', { jid: GROUP }), () => sent.length > 0);
  await run('user-allmenu', ev('.allmenu'), (s) => s.some((m) => String(m.content).includes('.tiktok')));
  await run('admin-antitoxic', ev('.antitoxic on', { jid: GROUP }), () => lastText().length > 0);

  await run('profile', ev('.profile'), () => lastText().includes('Profil') && lastText().includes('Limit'));
  await run('db-owner', ev('.db'), () => lastText().includes('Database') && lastText().includes('local'));
  await run('stats-owner', ev('.stats'), () => lastText().includes('stats') && lastText().includes('Database:'));
  await run('reload-owner', ev('.reload'), () => lastText().includes('di-reload'));
  await run('stats-nonowner', ev('.stats', { jid: '628999999999@s.whatsapp.net' }),
    () => lastText().includes('khusus owner'));
  await run('statistic-owner', ev('.statistic'), () => lastText().includes('statistic') && lastText().includes('RSS'));
  await run('setname-owner', ev('.setname roccky-lite'), () => lastText().includes('Nama bot diganti'));
  await run('left-alias-goodbye', ev('.left on', { jid: GROUP }), () => lastText().includes('goodbye ON'));
  await run('chatbot-status-off', ev('.chatbot'), () => lastText().includes('Chatbot di chat ini') && lastText().includes('OFF'));

  const beforeIgnored = sent.length;
  await handleMessage(ev('halo tanpa prefix'));
  await handleMessage({ key: { remoteJid: 'status@broadcast', id: 'x', fromMe: false }, message: { conversation: '.ping' } });
  await handleMessage({ key: { remoteJid: '628111111111@s.whatsapp.net', id: 'y', fromMe: true }, message: { conversation: '.ping' } });
  check('abaikan non-command/status/fromMe', sent.length === beforeIgnored);

  // --- Database: lokal, fallback Mongo mati, degraded->retry ----------
  {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const tmp = () => mkdtempSync(join(tmpdir(), 'lite-db-'));

    // Lokal murni: default lengkap, CRUD, inc, settings, touch coalesce.
    const home1 = tmp();
    const local = createDatabase({ home: home1, config: {} });
    check('db-local-mode', await local.init() === 'local');
    const fresh = await local.users.get('6281@s.whatsapp.net');
    check('db-user-default', fresh.limit === 20 && fresh.level === 1 && fresh.premium === false && fresh.afk === -1);
    await local.users.upsert('6281@s.whatsapp.net', { name: 'Tes', premium: true });
    await local.users.inc('6281@s.whatsapp.net', 'xp', 15);
    const afterInc = await local.users.inc('6281@s.whatsapp.net', 'xp', 5);
    check('db-user-inc', afterInc.xp === 20 && afterInc.name === 'Tes' && afterInc.premium === true);
    const cachedCopy = await local.users.get('6281@s.whatsapp.net');
    cachedCopy.xp = -999; // mutasi hasil get tidak boleh meracuni cache
    check('db-cache-isolasi', (await local.users.get('6281@s.whatsapp.net')).xp === 20);
    const chat = await local.chats.upsert(GROUP, { antilink: true });
    check('db-chat-default', chat.isGroup === true && chat.antilink === true && chat.messageCount === 0);
    const grp = await local.groups.upsert(GROUP, { subject: 'G', participants: ['a', 'b'], memberCount: 2 });
    check('db-group', grp.subject === 'G' && grp.participants.length === 2 && grp.welcome === false);
    check('db-setting-default', await local.settings.get('mode') === 'public'
      && await local.settings.get('tidakada', 'fallback') === 'fallback');
    await local.settings.set('autoread', true);
    await local.settings.set('customKey', 42);
    check('db-setting-set', await local.settings.get('autoread') === true
      && await local.settings.get('customKey') === 42);
    local.touch({ userId: '6281@s.whatsapp.net', name: 'Tes2', chatId: GROUP, isGroup: true, isCommand: true });
    local.touch({ userId: '6281@s.whatsapp.net', chatId: GROUP, isGroup: true, isCommand: true });
    await local.flushTouch();
    check('db-touch-coalesce',
      (await local.users.get('6281@s.whatsapp.net')).commandCount === 2
      && (await local.chats.get(GROUP)).messageCount === 2);
    const st1 = await local.stats();
    check('db-stats', st1.mode === 'local' && st1.counts.users === 1 && st1.counts.groups === 1);
    await local.close();
    rmSync(home1, { recursive: true, force: true });

    // Fallback: URI Mongo unreachable -> tetap start lokal, operasi jalan.
    const home2 = tmp();
    const fb = createDatabase({
      home: home2,
      config: {
        mongoUri: 'mongodb://user:rahasia@127.0.0.1:1/roccky_lite',
        mongoTimeoutMs: 300, mongoRetryMs: 60_000,
      },
    });
    check('db-fallback-mode', await fb.init() === 'local (mongo degraded)');
    check('db-fallback-host-masking', fb.host() === '127.0.0.1:1/roccky_lite');
    await fb.users.upsert('6282@s.whatsapp.net', { name: 'Offline' });
    check('db-fallback-ops', (await fb.users.get('6282@s.whatsapp.net')).name === 'Offline');
    await fb.close();
    rmSync(home2, { recursive: true, force: true });

    // Degraded -> retry dengan fake Mongo: tulis saat down (dirty) harus
    // ter-push saat reconnect, mode kembali mongo.
    const store = new Map(); // name -> Map(id -> doc)
    let mongoDown = false;
    const fakeCollection = (name) => {
      if (!store.has(name)) store.set(name, new Map());
      const docs = store.get(name);
      const guard = () => { if (mongoDown) throw new Error('fake mongo down'); };
      return {
        async createIndex() { guard(); return 'id_1'; },
        async findOne({ id }) { guard(); const d = docs.get(id); return d ? { ...d } : null; },
        async updateOne({ id }, update, opts) {
          guard();
          const cur = docs.get(id) || { ...(opts?.upsert ? update.$setOnInsert || {} : {}), id };
          Object.assign(cur, update.$set || {});
          for (const [k, v] of Object.entries(update.$inc || {})) cur[k] = (cur[k] || 0) + v;
          docs.set(id, cur);
          return { acknowledged: true };
        },
        async bulkWrite(ops) {
          guard();
          for (const op of ops) {
            const { filter, update } = op.updateOne;
            docs.set(filter.id, { ...(docs.get(filter.id) || {}), ...update.$set });
          }
          return { acknowledged: true };
        },
        async countDocuments() { guard(); return docs.size; },
      };
    };
    const home3 = tmp();
    const fake = createDatabase({
      home: home3,
      config: { mongoUri: 'mongodb://fake.invalid/roccky_lite', mongoRetryMs: 50 },
      connectMongo: async () => {
        if (mongoDown) throw new Error('fake connect down');
        return { collection: fakeCollection, close: async () => {} };
      },
    });
    check('db-fake-mongo-mode', await fake.init() === 'mongo');
    await fake.users.upsert('6283@s.whatsapp.net', { xp: 5 });
    check('db-fake-dual-write', store.get('users').get('6283@s.whatsapp.net')?.xp === 5);
    mongoDown = true;
    await fake.users.upsert('6283@s.whatsapp.net', { xp: 99 }); // operasi gagal -> degraded
    check('db-fake-degraded', fake.mode() === 'local (mongo degraded)'
      && (await fake.users.get('6283@s.whatsapp.net')).xp === 99);
    mongoDown = false;
    fake._test.expireCooldown();
    await fake.users.get('6283@s.whatsapp.net'); // memicu reconnect background
    await Bun.sleep(120);
    check('db-fake-retry-push-dirty', fake.mode() === 'mongo'
      && store.get('users').get('6283@s.whatsapp.net')?.xp === 99);
    await fake.close();
    rmSync(home3, { recursive: true, force: true });
  }

  // --- v0.6.1: error ramah, circuit breaker, transport cookie jar -----
  {
    check('error-ramah-enotfound', !/ENOTFOUND|getaddrinfo/.test(
      friendlyError(new Error('getaddrinfo ENOTFOUND api.contoh.id'), '.tiktok'))
      && friendlyError(new Error('getaddrinfo ENOTFOUND x'), '.tiktok').includes('.tiktok'));
    check('error-ramah-403', !/403|tikwm/.test(
      friendlyError(new Error('HTTP 403 dari www.tikwm.com'), '.tiktok')));
    check('error-ramah-timeout', /kelamaan/.test(
      friendlyError(new Error('The operation timed out'), '.ytmp3')));

    const { apiJson, providerStatus, resetBreaker } = await import('../net/apis.js');
    let calls = 0;
    const deadNet = { fetchBytes: async () => { calls += 1; throw new Error('HTTP 503 dari provider'); } };
    resetBreaker();
    for (let i = 0; i < 3; i += 1) await apiJson(deadNet, 'nexray', 'x').catch(() => {});
    const callsAfter3 = calls;
    const blocked = await apiJson(deadNet, 'nexray', 'x').catch((e) => e);
    check('circuit-breaker-buka', providerStatus('nexray').open === true
      && calls === callsAfter3 && blocked.code === 'PROVIDER_DOWN');
    resetBreaker();
    check('circuit-breaker-reset', providerStatus('nexray').open === false);

    // Cookie jar: Set-Cookie langkah 1 diteruskan ke langkah 2 + redirect,
    // UA browser (bukan bot), POST form encoding benar.
    const seen = [];
    const jarFetch = async (url, init) => {
      seen.push({ url: String(url), headers: init.headers, method: init.method, body: init.body });
      if (String(url).endsWith('/login')) {
        return new Response('ok', { headers: { 'set-cookie': 'sess=abc123; Path=/; HttpOnly' } });
      }
      if (String(url).endsWith('/redir')) {
        return new Response(null, { status: 302, headers: { location: '/tujuan', 'set-cookie': 'hop=1; Path=/' } });
      }
      return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json' } });
    };
    const jarNet = createNet({ home: HOME, config, fetchImpl: jarFetch });
    const sess = jarNet.session();
    await sess.fetchText('https://provider.example/login');
    await sess.postForm('https://provider.example/api', { url: 'https://x.example/a b', hd: '1' });
    await sess.fetchJson('https://provider.example/redir');
    const apiCall = seen.find((s) => s.url.endsWith('/api'));
    const tujuan = seen.find((s) => s.url.endsWith('/tujuan'));
    check('transport-cookie-jar', apiCall.headers.cookie === 'sess=abc123'
      && tujuan.headers.cookie.includes('sess=abc123') && tujuan.headers.cookie.includes('hop=1'));
    check('transport-ua-browser', /Mozilla\/5\.0/.test(apiCall.headers['user-agent'])
      && Boolean(apiCall.headers['accept-language']));
    check('transport-post-form', apiCall.method === 'POST'
      && apiCall.body === 'url=https%3A%2F%2Fx.example%2Fa+b&hd=1'
      && apiCall.headers['content-type'].startsWith('application/x-www-form-urlencoded'));
  }


  // --- v0.6.2: sniff audio, konversi VN, cache, fallback --------------
  {
    const { sniffAudio, prepareAudioFile } = await import('../media/audio.js');
    const { mkdtempSync, rmSync: rm2 } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const homeA = mkdtempSync(join(tmpdir(), 'lite-audio-'));
    const oggBytes = Buffer.from(
      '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',
      'base64');
    // MP3 sintetis: ID3 + frame MPEG1 L3 128k 44.1k (seperti TikTok/YT).
    const mp3 = Buffer.concat([
      Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0]),
      Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(16000, 0x55),
    ]);
    const mp3Path = join(homeA, 'lagu.mp3'); writeFileSync(mp3Path, mp3);
    const sniffMp3 = sniffAudio(mp3Path);
    check('audio-sniff-mp3', sniffMp3.format === 'mp3'
      && sniffMp3.mimetype === 'audio/mpeg' && sniffMp3.seconds > 0.5);
    // M4A DASH FB: ftyp mp41 + mvhd 60 dtk (content-type aslinya video/mp4).
    const mvhd = Buffer.alloc(40); mvhd.write('mvhd', 0, 'latin1');
    mvhd.writeUInt32BE(1000, 16); mvhd.writeUInt32BE(60000, 20);
    const m4a = Buffer.concat([
      Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp41', 'latin1'), Buffer.alloc(16), mvhd,
    ]);
    const m4aPath = join(homeA, 'fb.mp4'); writeFileSync(m4aPath, m4a);
    const sniffM4a = sniffAudio(m4aPath);
    check('audio-sniff-m4a', sniffM4a.format === 'm4a'
      && sniffM4a.mimetype === 'audio/mp4' && Math.round(sniffM4a.seconds) === 60);
    const oggPath = join(homeA, 'vn.ogg'); writeFileSync(oggPath, oggBytes);
    check('audio-sniff-ogg-opus', sniffAudio(oggPath).format === 'ogg-opus');
    const webmPath = join(homeA, 'a.webm');
    writeFileSync(webmPath, Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]));
    check('audio-sniff-webm', sniffAudio(webmPath).format === 'webm');
    const wav = Buffer.alloc(64); wav.write('RIFF', 0, 'latin1');
    wav.write('WAVE', 8, 'latin1'); wav.writeUInt32LE(176400, 28);
    const wavPath = join(homeA, 'a.wav'); writeFileSync(wavPath, wav);
    check('audio-sniff-wav', sniffAudio(wavPath).format === 'wav');
    // VN dari MP3: konversi (impl palsu menulis OGG/Opus asli) + waveform.
    let converts = 0;
    const fakeConvert = async (_bin, _input, output) => {
      converts += 1; writeFileSync(output, oggBytes);
      return new Uint8Array(64).fill(50);
    };
    const vn = await prepareAudioFile(mp3Path, { ptt: true, home: homeA, convertImpl: fakeConvert });
    check('audio-vn-mp3-konversi', vn.ptt === true && vn.converted === true
      && vn.mimetype === 'audio/ogg; codecs=opus'
      && sniffAudio(vn.path).format === 'ogg-opus' && vn.waveform.length === 64);
    // Cache hit: konverter yang meledak pun tidak dipanggil lagi.
    const vn2 = await prepareAudioFile(mp3Path, {
      ptt: true, home: homeA,
      convertImpl: async () => { throw new Error('tidak boleh dipanggil'); },
    });
    check('audio-vn-cache-hit', vn2.cached === true && converts === 1 && vn2.ptt === true);
    // Audio biasa MP3/M4A tidak dikonversi, mimetype dari sniff.
    const plain = await prepareAudioFile(m4aPath, { ptt: false, home: homeA, convertImpl: fakeConvert });
    check('audio-biasa-m4a-tanpa-konversi', plain.converted === false
      && plain.mimetype === 'audio/mp4' && Math.round(plain.seconds) === 60);
    // Gagal konversi VN -> audio biasa + fallback (bukan VN rusak).
    const homeB = mkdtempSync(join(tmpdir(), 'lite-audio-b-'));
    const fb = await prepareAudioFile(mp3Path, {
      ptt: true, home: homeB,
      convertImpl: async () => { throw new Error('ffmpeg tidak ada'); },
    });
    check('audio-vn-gagal-fallback', fb.ptt === false && fb.fallback === true
      && fb.mimetype === 'audio/mpeg');
    rm2(homeA, { recursive: true, force: true });
    rm2(homeB, { recursive: true, force: true });
  }

  // --- v0.7.0: loader rekursif + kategori registry + config menuImage --
  {
    const { mkdtempSync, mkdirSync: mk2, rmSync: rm3, writeFileSync: wf2 } = await import('node:fs');
    const { tmpdir: tmp3 } = await import('node:os');
    const { loadPlugins } = await import('../core/plugins.js');
    const { loadConfig, DEFAULT_MENU_IMAGE } = await import('../core/config.js');
    const homeP = mkdtempSync(join(tmp3(), 'lite-plugins-'));
    const pdir = join(homeP, 'plugins');
    mk2(join(pdir, 'fun'), { recursive: true });
    wf2(join(pdir, 'flat.js'),
      "// commands: haloflat\n// category: basic\n// description: flat lama\nexport default { commands: ['haloflat'], category: 'basic', run: async (ctx) => ctx.client.message.send(ctx.jid, 'flat') };\n");
    wf2(join(pdir, 'fun', 'sub.js'),
      "// commands: halosub\n// category: salah\n// description: subfolder\nexport default { commands: ['halosub'], category: 'salah', run: async (ctx) => ctx.client.message.send(ctx.jid, 'sub') };\n");
    wf2(join(pdir, 'fun', 'eager.js'),
      "export default { commands: ['haloeager'], category: 'salah', run: async () => {} };\n");
    const reg2 = await loadPlugins(pdir);
    const cats2 = reg2.categories();
    check('loader-rekursif-flat+subfolder', reg2.size === 3
      && reg2.entry('haloflat').category === 'basic'
      && reg2.entry('halosub').category === 'fun'
      && reg2.entry('halosub').file === 'fun/sub.js'
      && cats2.get('fun').commands.join(',') === 'haloeager,halosub'
      && cats2.get('basic').commands.join(',') === 'haloflat');
    check('loader-lazy-subfolder', reg2.loadedCount() === 1); // hanya eager
    const subPlugin = await reg2.resolve('halosub');
    check('loader-resolve-subfolder', typeof subPlugin.run === 'function'
      && reg2.loadedCount() === 2);
    // Registry utama: total kategori = 458 command terdaftar
    // (386 v0.7.x + 55 ffmpeg v0.8.0 + 3 busuu/duolingo v0.9.0
    // + 2 amrender/jjam v0.10.0 + 3 capcut/ccrender/cc v0.11.0
    // + 2 chatgpt/gpt + 7 sisa kecil: setpp/setname/setbio/setcover/
    // statistic/left/chatbot).
    const mainCats = registry.categories();
    check('registry-kategori-458', registry.size === 458
      && [...mainCats.values()].reduce((n, g) => n + g.commands.length, 0) === 458);
    // menuImage: default URL; config.json override/kosong/path; env menang.
    check('config-menuimage-default', loadConfig(homeP).menuImage === DEFAULT_MENU_IMAGE
      && loadConfig(homeP).menuImageFallback === join(homeP, 'media', 'profile.jpg'));
    wf2(join(homeP, 'config.json'), JSON.stringify({ menuImage: '' }));
    check('config-menuimage-kosong-teks', loadConfig(homeP).menuImage === '');
    wf2(join(homeP, 'config.json'), JSON.stringify({ menuImage: 'media/custom.jpg' }));
    check('config-menuimage-path-lokal',
      loadConfig(homeP).menuImage === join(homeP, 'media', 'custom.jpg'));
    process.env.MENU_IMAGE = 'https://contoh.example/menu.jpg';
    check('config-menuimage-env-menang',
      loadConfig(homeP).menuImage === 'https://contoh.example/menu.jpg');
    delete process.env.MENU_IMAGE;
    rm3(homeP, { recursive: true, force: true });
  }

  // --- v0.8.0 ffmpeg pack: usage tanpa media (tanpa limit/ffmpeg) ---
  await run('ffmpeg-bass-usage', ev('.bass'),
    () => lastText().includes('Reply audio/VN/video'));
  await run('ffmpeg-tovideo-usage', ev('.tovideo'),
    () => lastText().includes('Reply sticker'));
  await run('ffmpeg-toaudio-usage', ev('.toaudio'),
    () => lastText().includes('Reply video/audio'));
  await run('ffmpeg-ytcut-usage', ev('.ytcut ngawur'),
    () => lastText().includes('Contoh:'));
  await run('ffmpeg-bratvid-usage', ev('.bratvid'),
    () => lastText().includes('Contoh:'));
  await run('ffmpeg-asticker-usage', ev('.asticker'),
    () => lastText().includes('Reply audio'));
  {
    // Data sound-effect 41 + antrean ffmpeg 1 jalan/4 antre/busy jujur.
    const { SOUND_EFFECTS } = await import('../../plugins/tools/sound-effect.js');
    const { withFfmpegSlot, ffmpegQueueStats, FFMPEG_MAX_PENDING } =
      await import('../media/ffmpeg.js');
    check('ffmpeg-sound-effect-41', Object.keys(SOUND_EFFECTS).length === 41
      && SOUND_EFFECTS.tupai && SOUND_EFFECTS.bass);
    let releaseSlot;
    const gateSlot = new Promise((r) => { releaseSlot = r; });
    const first = withFfmpegSlot(null, () => gateSlot);
    const queuedPos = [];
    const rest = Array.from({ length: FFMPEG_MAX_PENDING }, () =>
      withFfmpegSlot((pos) => queuedPos.push(pos), async () => 'ok'));
    const busy = await withFfmpegSlot(null, async () => 'x')
      .then(() => null, (e) => e);
    check('ffmpeg-antrean-busy', busy?.code === 'FFMPEG_BUSY' && busy.userError === true
      && queuedPos.join(',') === '1,2,3,4'
      && ffmpegQueueStats().running === 1);
    releaseSlot('done');
    check('ffmpeg-antrean-selesai', (await first) === 'done'
      && (await Promise.all(rest)).every((v) => v === 'ok')
      && ffmpegQueueStats().running === 0);
  }

  // --- v0.9.0 session + Busuu/Duolingo: tanpa login + guard grup ---
  // (alur login->learn->submit mock penuh di test/busuu-lite.test.js +
  // test/duolingo-lite.test.js; di sini dispatch nyata + session store)
  await run('busuu-belum-login', ev('.busuu status'),
    () => lastText().includes('belum login Busuu'));
  await run('duolingo-help', ev('.duolingo help'),
    () => lastText().includes('.duolingo login'));
  await run('busuu-login-grup-ditolak',
    ev('.busuu login cookie=rahasia', { jid: GROUP }),
    () => lastText().includes('chat pribadi') && !lastText().includes('rahasia'));
  await run('duolingo-login-grup-ditolak',
    ev('.duolingo login user@example.com passwordrahasia', { jid: GROUP }),
    () => lastText().includes('chat pribadi') && !lastText().includes('passwordrahasia'));
  {
    sessions.set('busuu', 'dry-user', 'cookie=dry-rahasia');
    const raw = JSON.stringify(state.get('session:busuu:dry-user'));
    check('session-terenkripsi-di-state', !raw.includes('dry-rahasia')
      && sessions.get('busuu', 'dry-user') === 'cookie=dry-rahasia'
      && sessions.del('busuu', 'dry-user') === true);
  }

  // --- v0.10.0 AM render: tanpa GITHUB_TOKEN menolak jujur --------
  // (alur sesi/antrean/recovery mock penuh di test/amrender-lite.test.js)
  await run('amrender-token-belum-diset', ev('.jjam https://alight.link/abc123'),
    () => lastText().includes('belum diatur owner'));
  await run('amrender-status-kosong', ev('.amrender status'),
    () => lastText().includes('Tidak ada sesi render aktif'));

  // --- v0.11.0 CapCut: free search jalan, render/login gate premium --
  // (alur premium render/antrean/recovery mock di test/capcut-lite.test.js)
  await run('capcut-help', ev('.capcut help'),
    () => lastText().includes('.capcut cari'));
  await run('capcut-free-search', ev('.capcut cari jj', { jid: '628777777777@s.whatsapp.net' }),
    (x) => JSON.stringify(x).includes('JJ Foto Viral'));
  await run('capcut-free-render-gate',
    ev('.capcut render 7123456789012345678', { jid: '628777777777@s.whatsapp.net' }),
    () => lastText().includes('khusus pengguna premium') && lastText().includes('.buyprem'));
  await run('capcut-free-login-gate',
    ev('.capcut login', { jid: '628777777777@s.whatsapp.net' }),
    () => lastText().includes('khusus pengguna premium'));
  await run('capcut-status-kosong', ev('.capcut status'),
    () => lastText().includes('Tidak ada sesi render CapCut aktif'));

  // --- ChatGPT: help/status tanpa login + guard login grup ----------
  // (alur login->chat/gambar/model/chatbot mock penuh di
  // test/chatgpt-lite.test.js; di sini dispatch nyata saja)
  await run('chatgpt-help', ev('.chatgpt help'),
    () => lastText().includes('.chatgpt login'));
  await run('chatgpt-belum-login', ev('.chatgpt akun'),
    () => lastText().includes('belum login ChatGPT'));
  await run('chatgpt-login-grup-ditolak',
    ev('.chatgpt login cookie=<redacted>', { jid: GROUP }),
    () => lastText().includes('chat pribadi') && !lastText().includes('rahasia'));

  // Antrean: 3 jalan + cap antre; kelebihan ditolak, bukan ditumpuk.
  const q = createQueue({ concurrency: 1, cap: 1, perChat: 5 });
  let release;
  const gate = new Promise((r) => { release = r; });
  const j1 = q.run('a', () => gate);
  const j2 = q.run('b', async () => 'ok');
  check('queue-tolak-penuh', q.run('c', async () => 'x') === null);
  release('done');
  check('queue-selesai', (await j1) === 'done' && (await j2) === 'ok');

  if (failures.length) {
    console.error(`[dry-run] GAGAL: ${failures.join(', ')}`);
    process.exit(1);
  }
  const reg = getRegistry();
  console.log(`[dry-run] ${sent.length} pesan mock terkirim, ${reg.size} command, `
    + `plugin termuat ${reg.loadedCount()}/${reg.entries.length}, `
    + `RSS ${Math.round(process.memoryUsage().rss / 1048576)} MB, `
    + `total ${Math.round(performance.now() - startedAt)} ms`);
}
