// Tes offline sisa kecil: profile-bot, statistic, alias left, chatbot.
// Jalankan: bun test test/small-items.test.js
import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import profileBot from '../plugins/owner/profile-bot.js';
import statistic from '../plugins/owner/statistic.js';
import goodbye from '../plugins/group/goodbye.js';
import chatbot from '../plugins/ai/chatbot.js';
import { fmt } from '../lib/core/format.js';
import { mediaOf } from '../lib/core/dispatch.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const GROUP = '120363000000000000@g.us';
let seq = 0;

function mockCtx(over = {}) {
  const sent = [];
  const calls = { setPushName: [], setStatus: [], setProfilePicture: [] };
  const kv = new Map();
  const users = new Map();
  const home = mkdtempSync(join(tmpdir(), 'lite-small-'));
  const imgPath = join(home, 'in.png');
  writeFileSync(imgPath, PNG);
  const ctx = {
    client: {
      message: { send: async (jid, content, opts) => { sent.push({ jid, content, opts }); return { id: 'm' }; } },
      profile: {
        setPushName: async (n) => { calls.setPushName.push(n); },
        setStatus: async (s) => { calls.setStatus.push(s); },
        setProfilePicture: async (bytes, target) => { calls.setProfilePicture.push({ bytes, target }); },
      },
      group: { queryGroupMetadata: async () => ({ participants: [] }) },
    },
    jid: '628111111111@s.whatsapp.net',
    sender: '628111111111@s.whatsapp.net',
    senderAlt: '',
    isGroup: false,
    isOwner: true,
    command: '',
    text: '',
    prefix: '.',
    config: { owner: '628111111111', features: { hooksAllMessages: true } },
    state: {
      get: (k, fb = null) => (kv.has(k) ? kv.get(k) : fb),
      set: (k, v) => kv.set(k, v),
      del: (k) => kv.delete(k),
    },
    db: {
      users: {
        get: async (id) => users.get(id) || { limit: 5, premium: false },
        inc: async (id, field, delta) => {
          const u = users.get(id) || { limit: 5 };
          u[field] = (u[field] || 0) + delta;
          users.set(id, u);
          return u;
        },
      },
      groups: { upsert: async () => {} },
      chats: { upsert: async () => {} },
      stats: async () => ({ mode: 'local', counts: { users: 3, chats: 2, groups: 1, settings: 4 } }),
    },
    registry: { size: 455, loadedCount: () => 7, entries: new Array(160) },
    host: { version: '0.11.0', home, queueStats: () => ({ running: 1, concurrency: 3, waiting: 0, cap: 12, done: 9, rejected: 1 }) },
    net: { tmpPath: (ext) => join(home, `tmp-${seq += 1}${ext}`) },
    fmt,
    mediaOf,
    isPremium: async () => false,
    downloadMedia: async () => ({ path: imgPath, kind: 'image', cleanup: () => {} }),
    event: { key: { fromMe: false }, message: { conversation: 'halo' } },
    ...over,
  };
  return { ctx, sent, calls, kv, users, home };
}
const lastText = (sent) => String(sent[sent.length - 1]?.content || '');

describe('profile-bot owner', () => {
  test('non-owner ditolak, setPushName tidak terpanggil', async () => {
    const { ctx, sent, calls } = mockCtx({ isOwner: false, command: 'setname', text: 'Baru' });
    await profileBot.run(ctx);
    expect(lastText(sent)).toContain('khusus owner');
    expect(calls.setPushName).toEqual([]);
  });
  test('setname/setbio benar + batas 25/50', async () => {
    const a = mockCtx({ command: 'setname', text: 'roccky-lite' });
    await profileBot.run(a.ctx);
    expect(a.calls.setPushName).toEqual(['roccky-lite']);
    const b = mockCtx({ command: 'setname', text: 'x'.repeat(26) });
    await profileBot.run(b.ctx);
    expect(b.calls.setPushName).toEqual([]);
    expect(lastText(b.sent)).toContain('Maks 25');
    const c = mockCtx({ command: 'setbio', text: 'WhatsApp Automation' });
    await profileBot.run(c.ctx);
    expect(c.calls.setStatus).toEqual(['WhatsApp Automation']);
    const d = mockCtx({ command: 'setbio', text: 'x'.repeat(51) });
    await profileBot.run(d.ctx);
    expect(d.calls.setStatus).toEqual([]);
    expect(lastText(d.sent)).toContain('Maks 50');
  });
  test('setpp kirim bytes JPEG ke profile bot sendiri (tanpa target)', async () => {
    const { ctx, calls } = mockCtx({ command: 'setpp' });
    await profileBot.run(ctx);
    expect(calls.setProfilePicture.length).toBe(1);
    expect(calls.setProfilePicture[0].target).toBeUndefined();
    const bytes = calls.setProfilePicture[0].bytes;
    expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]); // magic JPEG
  });
  test('setcover tulis .auth/cover.jpg + flag, off mematikan flag', async () => {
    const { ctx, kv, home } = mockCtx({ command: 'setcover' });
    await profileBot.run(ctx);
    const cover = join(home, '.auth', 'cover.jpg');
    expect(existsSync(cover)).toBe(true);
    const bytes = readFileSync(cover);
    expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
    expect(kv.get('cover:local')).toBe(true);
    ctx.text = 'off';
    await profileBot.run(ctx);
    expect(kv.get('cover:local')).toBe(false);
    rmSync(home, { recursive: true, force: true });
  });
});

describe('statistic owner-only', () => {
  test('owner lihat angka nyata lite', async () => {
    const { ctx, sent } = mockCtx({ command: 'statistic' });
    await statistic.run(ctx);
    const t = lastText(sent);
    expect(t).toContain('statistic');
    expect(t).toContain('RSS');
    expect(t).toContain('hooksAllMessages ON');
    expect(t).toContain('Command terdaftar 455');
    expect(t).toContain('users 3');
  });
  test('non-owner ditolak', async () => {
    const { ctx, sent } = mockCtx({ isOwner: false, command: 'statistic' });
    await statistic.run(ctx);
    expect(lastText(sent)).toContain('khusus owner');
    expect(lastText(sent)).not.toContain('RSS');
  });
});

describe('alias left = goodbye', () => {
  test('.left on menulis key goodbye, bukan key left', async () => {
    const { ctx, sent, kv } = mockCtx({ command: 'left', text: 'on', jid: GROUP, isGroup: true });
    await goodbye.run(ctx);
    expect(kv.get(`goodbye:${GROUP}`)).toBe(true);
    expect(kv.has(`left:${GROUP}`)).toBe(false);
    expect(lastText(sent)).toContain('goodbye ON');
  });
});

describe('chatbot opt-in', () => {
  const gatewayCfg = { owner: '628111111111', aiGateway: { apiKey: 'test-key', url: 'https://gateway.example/v1', model: 'm' } };
  const withFetch = async (fn) => {
    const orig = globalThis.fetch;
    let hits = 0;
    globalThis.fetch = async () => {
      hits += 1;
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Halo juga!' } }] }),
        { headers: { 'content-type': 'application/json' } });
    };
    try { await fn(() => hits); } finally { globalThis.fetch = orig; }
  };
  const hookCtx = (over = {}) => mockCtx({
    isOwner: false, config: gatewayCfg, text: 'halo bot',
    jid: `628${100000000 + (seq += 1)}@s.whatsapp.net`,
    sender: `628${200000000 + seq}@s.whatsapp.net`,
    isPremium: async () => true,
    ...over,
  });

  test('default OFF: hook diam walau premium + gateway siap', async () => {
    await withFetch(async (hits) => {
      const { ctx, sent } = hookCtx();
      await chatbot.onMessage(ctx);
      expect(sent).toEqual([]);
      expect(hits()).toBe(0);
    });
  });
  test('opt-in premium menjawab + charge 1 limit; cooldown menahan pesan kedua', async () => {
    await withFetch(async (hits) => {
      const { ctx, sent, kv, users } = hookCtx();
      kv.set(`chatbot:${ctx.jid}`, true);
      users.set(ctx.sender, { limit: 5, premium: true });
      await chatbot.onMessage(ctx);
      expect(lastText(sent)).toBe('Halo juga!');
      expect(users.get(ctx.sender).limit).toBe(4);
      await chatbot.onMessage(ctx); // masih cooldown 5 dtk
      expect(sent.length).toBe(1);
      expect(hits()).toBe(1);
    });
  });
  test('non-premium, prefix, dan media diam walau opt-in', async () => {
    await withFetch(async (hits) => {
      const a = hookCtx({ isPremium: async () => false });
      a.kv.set(`chatbot:${a.ctx.jid}`, true);
      await chatbot.onMessage(a.ctx);
      const b = hookCtx({ text: '.ping' });
      b.kv.set(`chatbot:${b.ctx.jid}`, true);
      await chatbot.onMessage(b.ctx);
      const c = hookCtx({ event: { key: { fromMe: false }, message: { imageMessage: { caption: 'halo' } } } });
      c.kv.set(`chatbot:${c.ctx.jid}`, true);
      await chatbot.onMessage(c.ctx);
      expect(a.sent).toEqual([]);
      expect(b.sent).toEqual([]);
      expect(c.sent).toEqual([]);
      expect(hits()).toBe(0);
    });
  });
  test('.chatbot on tanpa gateway ditolak jujur; private non-owner ditolak', async () => {
    const saved = process.env.AI_GATEWAY_KEY;
    delete process.env.AI_GATEWAY_KEY;
    try {
      const a = mockCtx({ command: 'chatbot', text: 'on', config: { owner: '628111111111' } });
      await chatbot.run(a.ctx);
      expect(lastText(a.sent)).toContain('AI_GATEWAY_KEY');
      expect(a.kv.has(`chatbot:${a.ctx.jid}`)).toBe(false);
    } finally {
      if (saved !== undefined) process.env.AI_GATEWAY_KEY = saved;
    }
    const b = mockCtx({ command: 'chatbot', text: 'on', isOwner: false, config: gatewayCfg });
    await chatbot.run(b.ctx);
    expect(lastText(b.sent)).toContain('hanya owner');
    const c = mockCtx({ command: 'chatbot', text: 'on', config: gatewayCfg });
    await chatbot.run(c.ctx);
    expect(c.kv.get(`chatbot:${c.ctx.jid}`)).toBe(true);
  });
});
