// Tes parser offline memakai fixture respons ASLI tersanitasi
// (ditangkap live 2026-12-28, query bertanda tangan/token dibuang).
// Jalan: bun test/download-fixtures.mjs  (tanpa jaringan)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseTikwm, parseSnaptik, parseSavetik, parseNexrayTiktok, parseDouyin,
  parseNexrayDouyin, parseNexrayFacebook, parseNexrayInstagram,
  parseFxtwitter, cleanPin, parseRedditEmbed, parseMediafire,
  parseNexraySpotify, parseTeraboxList, parseHubStatus, parseY2mateToken,
  parseYtPlaylist, parseDurationText, videy,
} from '../lib/net/scrapers/download/index.js';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'download');
const json = (name) => JSON.parse(readFileSync(join(dir, name), 'utf8'));
const text = (name) => readFileSync(join(dir, name), 'utf8');
let passed = 0;
const check = (name, fn) => { fn(); passed += 1; console.log(`ok ${name}`); };

check('tikwm', () => {
  const d = parseTikwm(json('tikwm.json'));
  assert.match(d.title, /funny/);
  assert.ok(d.play.startsWith('https://'));
  assert.ok(d.music);
  assert.ok(d.thumbnail);
  assert.equal(d.source, 'tikwm');
});
check('snaptik', () => {
  const d = parseSnaptik(json('snaptik.json'));
  assert.ok(d.play.includes('snaptik'));
  assert.ok(d.music);
  assert.equal(d.duration, 11);
});
check('savetik', () => {
  const d = parseSavetik(json('savetik.json'));
  assert.match(d.title, /funny/);
  assert.ok(d.play || d.music);
});
check('nexray tiktok', () => {
  const d = parseNexrayTiktok(json('nexray-tiktok.json'));
  assert.ok(d.play.includes('stream.nexray'));
  assert.ok(d.music);
  assert.equal(d.duration, 11);
});
check('douyin direct', () => {
  const d = parseDouyin(text('douyin.html'));
  assert.ok(d.media.length >= 1);
  assert.equal(d.media[0].type, 'video');
  assert.ok(d.author);
});
check('nexray douyin', () => {
  const d = parseNexrayDouyin(json('nexray-douyin.json'));
  assert.ok(d.media[0].url);
  assert.ok(d.music);
});
check('nexray facebook', () => {
  const d = parseNexrayFacebook(json('nexray-facebook.json'));
  assert.ok(d.variants[0].url.includes('fbcdn'));
  assert.ok(d.audio.url);
  assert.equal(d.duration, 292);
  assert.equal(d.author, 'Kacaurus');
});
check('nexray instagram v2', () => {
  const d = parseNexrayInstagram(json('nexray-instagram-v2.json'));
  assert.ok(d.media[0].url.includes('cdninstagram'));
  assert.equal(d.author, 'hosico_cat');
});
check('nexray instagram rusak ditolak', () => {
  assert.throws(() => parseNexrayInstagram(json('nexray-instagram.json')), /tidak ditemukan/);
});
check('fxtwitter', () => {
  const d = parseFxtwitter(json('fxtwitter.json'));
  assert.equal(d.media[0].type, 'video');
  assert.ok(d.media[0].url.includes('video.twimg.com'));
  assert.ok(!d.media[0].url.includes('.m3u8'));
});
check('pin', () => {
  const pin = cleanPin(json('pin.json').resource_response.data);
  assert.ok(pin.media.length >= 1);
  assert.ok(pin.media[0].url.includes('pinimg.com'));
});
check('reddit embed', () => {
  const d = parseRedditEmbed(text('reddit.html'), 'aww', '1yudzz9');
  assert.ok(d.title);
  assert.ok(d.media.length >= 1);
  assert.ok(d.media[0].url.includes('i.redd.it'));
});
check('mediafire', () => {
  const d = parseMediafire(text('mediafire.html'));
  assert.equal(d.name, 'YOWA.v8.87_By.SamMods.apk');
  assert.ok(d.size > 40 * 1024 * 1024);
});
check('nexray spotify', () => {
  const d = parseNexraySpotify(json('nexray-spotify.json'));
  assert.equal(d.title, 'Membasuh');
  assert.equal(d.duration, 374);
  assert.ok(d.downloadUrl.endsWith('.mp3'));
});
check('terabox list', () => {
  const list = parseTeraboxList(json('terabox-list.json'));
  assert.equal(list.length, 1);
  assert.equal(list[0].isDir, true);
});
check('hub status', () => {
  const d = parseHubStatus(json('hub-status.json'));
  assert.equal(d.status, 'completed');
  assert.ok(d.downloadUrl.endsWith('output.mp3'));
  const job = parseHubStatus(json('hub-download.json'));
  assert.ok(job.statusUrl.includes('/api/status/'));
});
check('y2mate token objek', () => {
  const token = parseY2mateToken(text('y2mate-token.html'));
  assert.match(token, /^\[redacted\],\d+$/);
  assert.equal(parseY2mateToken("var token='abc123';"), 'abc123');
  assert.equal(parseY2mateToken('<html></html>'), null);
});
check('yt playlist', () => {
  const d = parseYtPlaylist(json('yt-playlist.json'), 'PLjp0AEEJ0-fGKG_3skl0e1FQlJfnx-TJz');
  assert.equal(d.items.length, 3);
  assert.ok(d.items[0].url.includes('youtube.com/watch?v='));
});
check('durasi teks', () => {
  assert.equal(parseDurationText('292 s'), 292);
  assert.equal(parseDurationText('11 seconds'), 11);
  assert.equal(parseDurationText('6:14'), 374);
  assert.equal(parseDurationText(19), 19);
  assert.equal(parseDurationText('abc'), null);
});
check('videy', () => {
  assert.deepEqual(videy('https://videy.co/v?id=7ZH1ZRIF').candidates,
    ['https://cdn.videy.co/7ZH1ZRIF.mp4', 'https://cdn.videy.co/7ZH1ZRIF.mov']);
});
console.log(`\n${passed} fixture parser lolos`);
