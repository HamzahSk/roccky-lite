// Tes offline parser explore+maker (fixture live tersanitasi 2026-12-28).
// Jalankan: bun test test/explore-maker.test.js
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { parseLrclibResults, parseNexraySpotify } from '../lib/scrapers-lite/explore.js';
import {
  MAKER_SPECS, REACTIONS, parseReaction, reactionPath, reactionUrl,
} from '../lib/scrapers-lite/maker.js';

const fixture = (name) => JSON.parse(readFileSync(
  new URL(`./fixtures/explore-maker/${name}`, import.meta.url), 'utf8'));

describe('parseLrclibResults', () => {
  test('fixture LRCLIB -> track/artist/lyrics', () => {
    const items = parseLrclibResults(fixture('lrclib-search.json'));
    expect(items.length).toBeGreaterThan(0);
    expect(items[0].track).toContain('Army Dreamers');
    expect(items[0].artist).toBe('Kate Bush');
    expect(items[0].lyrics.length).toBeGreaterThan(0);
  });
  test('filter tanpa lirik + dedupe judul/artis', () => {
    const items = parseLrclibResults([
      { trackName: 'A', artistName: 'X', plainLyrics: 'la' },
      { trackName: 'A', artistName: 'X', plainLyrics: 'la lagi' },
      { trackName: 'B', artistName: 'Y', plainLyrics: null },
      { trackName: 'C', artistName: 'Z', plainLyrics: '  ' },
      null,
    ]);
    expect(items).toEqual([{ track: 'A', artist: 'X', lyrics: 'la' }]);
  });
  test('bukan array -> kosong', () => {
    expect(parseLrclibResults(null)).toEqual([]);
    expect(parseLrclibResults({})).toEqual([]);
  });
});

describe('parseNexraySpotify', () => {
  test('fixture nexray -> id 22 char + url track', () => {
    const items = parseNexraySpotify(fixture('nexray-spotify-search.json'));
    expect(items.length).toBe(3);
    expect(items[0].id).toMatch(/^[a-zA-Z0-9]{22}$/);
    expect(items[0].url).toBe(`https://open.spotify.com/track/${items[0].id}`);
    expect(items[0].title.length).toBeGreaterThan(0);
  });
  test('url bukan track dibuang', () => {
    expect(parseNexraySpotify({ result: [{ title: 'x', url: 'https://example.com' }] }))
      .toEqual([]);
    expect(parseNexraySpotify(null)).toEqual([]);
  });
});

describe('reaction nekos.best', () => {
  // Daftar kategori dari GET nekos.best/api/v2/endpoints (2026-12-28).
  const CATEGORIES = new Set(['angry', 'baka', 'bite', 'bleh', 'blowkiss', 'blush',
    'bonk', 'bored', 'carry', 'clap', 'confused', 'cry', 'cuddle', 'dance',
    'facepalm', 'feed', 'handhold', 'handshake', 'happy', 'highfive', 'hug',
    'husbando', 'kabedon', 'kick', 'kiss', 'kitsune', 'lappillow', 'laugh',
    'lurk', 'neko', 'nod', 'nom', 'nope', 'nya', 'pat', 'peck', 'poke', 'pout',
    'punch', 'run', 'salute', 'shake', 'shocked', 'shoot', 'shrug', 'sip',
    'slap', 'sleep', 'smile', 'smug', 'spin', 'stare', 'tableflip', 'teehee',
    'think', 'thumbsup', 'tickle', 'wag', 'waifu', 'wave', 'wink', 'yawn', 'yeet']);
  test('semua command reaksi memetakan ke kategori yang ada', () => {
    for (const command of Object.keys(REACTIONS)) {
      expect(CATEGORIES.has(reactionPath(command))).toBe(true);
      expect(reactionUrl(command)).toStartWith('https://nekos.best/api/v2/');
    }
  });
  test('parseReaction fixture + invalid', () => {
    expect(parseReaction(fixture('nekosbest-hug.json')))
      .toMatch(/^https:\/\/nekos\.best\/api\/v2\/hug\/.+\.gif$/);
    expect(parseReaction({ results: [] })).toBeNull();
    expect(parseReaction(null)).toBeNull();
  });
});

describe('MAKER_SPECS remap 2026-12-28', () => {
  const DOWN = ['bratgirl', 'fakecall', 'fakefbcomment', 'fakettcomment',
    'fakettprofile', 'fakewachannel', 'fakewagroup', 'fakeytcomment',
    'msg', 'wanted'];
  test('providerDown persis yang belum ada pengganti, tanpa resolve', () => {
    const down = Object.entries(MAKER_SPECS)
      .filter(([, s]) => s.providerDown).map(([k]) => k).sort();
    expect(down).toEqual([...DOWN].sort());
    for (const k of DOWN) expect(MAKER_SPECS[k].resolve).toBeUndefined();
  });
  test('tidak ada spec ke provider mati deline/zenzxz/nekolabs', () => {
    for (const spec of Object.values(MAKER_SPECS)) {
      if (!spec.resolve) continue;
      const r = spec.resolve('hello | x', { pushName: 'Rocky' });
      expect(['deline', 'zenzxz', 'nekolabs']).not.toContain(r.provider);
    }
  });
  test('remap kunci: attp/qc/smeme/fakedana ke nexray', () => {
    expect(MAKER_SPECS.attp.resolve('hi', {}))
      .toEqual({ provider: 'nexray', path: 'maker/attp', params: { text: 'hi' } });
    expect(MAKER_SPECS.qc.avatarKey).toBe('avatar');
    expect(MAKER_SPECS.qc.resolve('hi', { pushName: 'Rocky' }).params.color).toBe('hitam');
    expect(MAKER_SPECS.smeme.avatarKey).toBe('background');
    expect(MAKER_SPECS.smeme.resolve('atas | bawah', {}).params)
      .toEqual({ text_atas: 'atas', text_bawah: 'bawah' });
    expect(MAKER_SPECS.fakedana.bigImage).toBe(true);
    expect(MAKER_SPECS.fakedana.resolve('100000 --crop', {}).params)
      .toEqual({ nominal: '100000' });
  });
});
