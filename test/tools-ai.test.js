// Tes offline parser tools+ai (fixture live tersanitasi 2026-12-28).
// Jalankan: bun test test/tools-ai.test.js
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { parseGtx, parseMyMemory } from '../plugins/tools/translate.js';
import { formatStalk } from '../lib/core/tools-shared.js';
import { generateImage, parseSongResult } from '../lib/net/scrapers/ai.js';
import { UPLOAD_ORDER, extractImages } from '../lib/net/scrapers/tools.js';

const fixture = (name) => JSON.parse(readFileSync(
  new URL(`./fixtures/tools-ai/${name}`, import.meta.url), 'utf8'));

describe('translate parser', () => {
  test('gtx asli -> teks + bahasa terdeteksi', () => {
    expect(parseGtx(fixture('gtx-translate.json')))
      .toEqual({ text: 'hello world, how are you?', detected: 'id' });
  });
  test('mymemory pesan kuota ditolak, bukan ditampilkan sebagai hasil', () => {
    expect(parseMyMemory({ responseData: { translatedText: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS' } })).toBeNull();
    expect(parseMyMemory({ responseData: { translatedText: 'halo' } })?.text).toBe('halo');
  });
});

describe('stalk nexray', () => {
  test('tiktok bentuk asli (name/verified/stats)', () => {
    const { title, body, thumb } = formatStalk('ttstalk', fixture('nexray-stalk-tiktok.json').result);
    expect(title).toContain('Khabane');
    expect(body).toContain('@khaby.lame ✅');
    expect(body).toContain('Followers: 162.900.000');
    expect(body).not.toContain('-1.587'); // raw_likes negatif upstream
    expect(thumb).toStartWith('https://');
  });
  test('roblox bentuk asli (basic/social/headshot)', () => {
    const { body, thumb } = formatStalk('robloxstalk', fixture('nexray-stalk-roblox.json').result);
    expect(body).toContain('builderman');
    expect(body).toContain('Followers: 69.944.447');
    expect(thumb).toContain('rbxcdn.com');
  });
  test('error nexray status:false dikenali', () => {
    const data = fixture('nexray-error.json');
    expect(data.status).toBe(false);
    expect(data.error).toContain('429');
  });
});

describe('provider lain', () => {
  test('faa qr-detect result string', () => {
    expect(fixture('faa-qr-detect.json').result).toBe('halo-roccky');
  });
  test('frankfurter .dev rates', () => {
    expect(fixture('frankfurter.json').rates.IDR).toBeGreaterThan(0);
  });
  test('open-meteo geo+wx', () => {
    expect(fixture('open-meteo-geo.json').results[0].name).toContain('Pontianak');
    expect(fixture('open-meteo-wx.json').current.temperature_2m).toBeNumber();
  });
  test('wiki + aladhan', () => {
    expect(fixture('wiki-summary.json').extract.length).toBeGreaterThan(50);
    expect(fixture('aladhan.json').data.timings.Fajr).toMatch(/^\d{2}:\d{2}$/);
  });
  test('mindgrasp SUCCESS result.summary', () => {
    const data = fixture('mindgrasp-summary.json');
    expect(data.status).toBe('SUCCESS');
    expect(data.result.summary).toContain('Fotosintesis');
  });
  test('extractImages kirim header origin/referer + parse galeri', async () => {
    let seen;
    const net = { fetchJson: async (url, opts) => { seen = opts; return fixture('imagetools-extract.json'); } };
    const out = await extractImages(net, 'https://en.wikipedia.org/wiki/Cat');
    expect(seen.headers.origin).toBe('https://www.imagetools.org');
    expect(seen.headers.referer).toContain('imagetools.org');
    expect(out.total).toBe(47);
    expect(out.images[0].url).toStartWith('https://upload.wikimedia.org/');
  });
  test('urutan uploader dari bukti live: catbox > qu.ax > uguu', () => {
    expect(UPLOAD_ORDER.map(([host]) => host)).toEqual(['catbox.moe', 'qu.ax', 'uguu.se']);
  });
});

describe('ai parser', () => {
  test('parseSongResult array audio_url + status false kosong', () => {
    expect(parseSongResult({ status: true, result: [{ audio_url: 'https://x.test/a.mp3', image_url: 'https://x.test/c.jpg', title: 'Lagu' }] }, 'Judul'))
      .toEqual([{ audioUrl: 'https://x.test/a.mp3', imageUrl: 'https://x.test/c.jpg', title: 'Lagu' }]);
    expect(parseSongResult({ status: false, error: 'x' }, 'Judul')).toEqual([]);
    expect(parseSongResult({ result: { url: 'https://x.test/b.mp3' } }, 'Judul')[0].title).toBe('Judul');
  });
  test('nekolabs tidur (HTML spinner) -> providerDown jujur', async () => {
    const net = {
      fetchBytes: async () => ({
        bytes: Buffer.from('<!DOCTYPE html><title>Hugging Face</title>'),
        contentType: 'text/html; charset=utf-8',
      }),
    };
    await expect(generateImage(net, 'animagine', 'cat')).rejects.toMatchObject({ code: 'PROVIDER_DOWN' });
  });
});
