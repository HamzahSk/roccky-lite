// Tes tahap 3 AM render lite: klien GitHub mock (dispatch/poll/
// artifact zip spool), metadata, alur sesi plugin (kumpul media ->
// gas -> hasil), antrean prioritas, recovery job, cancel/refund,
// token belum diset. Tanpa jaringan/CI asli.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import {
  AmrenderError, amrenderConfig, createAmrenderClient, estimateRenderSeconds,
  extractArtifactZip, normalizePresetMetadata, normalizeRepo, validatePresetUrl,
} from '../lib/net/scrapers/amrender.js';
import { createJobs } from '../lib/data/jobs.js';
import plugin, {
  _resetAmrenderForTest, _amrenderStateForTest, parseAmrenderArgs,
  parseResolutionChoice, recoverAmrenderJobs, resolutionOptions, whenAmrenderIdle,
} from '../plugins/maker/amrender.js';

const TOKEN = 'github_pat_testtoken1234567890';
const PRESET = 'https://alightcreative.com/am/share/u/abc/p/xyz';
const inspectJson = {
  ok: true, url: PRESET, title: 'PRESET JJ', width: 1080, height: 1920,
  durationMs: 26400, fps: 60, slotCount: 2,
  slots: [{ type: 'image', startMs: 0 }, { type: 'video', startMs: 5000 }],
  xmlFileName: 'jj.xml', ratios: ['9:16'], cc: { has: true, layers: 3, coloring: true },
  hasAudio: true, creator: 'kreator',
};
const tmp = () => mkdtempSync(join(tmpdir(), 'lite-amrender-'));

// ZIP builder minimal (method 8 deflate) untuk artifact mock.
function zipBuffer(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content);
    const compressed = deflateRawSync(data);
    const nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, compressed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + compressed.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

test('config/repo/url/metadata/estimasi', () => {
  assert.equal(amrenderConfig({}).configured, false);
  assert.deepEqual(amrenderConfig({}).missing, ['githubToken']);
  const cfg = amrenderConfig({ githubToken: TOKEN });
  assert.equal(cfg.configured, true);
  assert.equal(cfg.owner, 'rockyyrec');
  assert.equal(cfg.repo, 'rockybot-tools');
  assert.equal(normalizeRepo('git@github.com:a/b.git').repo, 'b');
  assert.equal(normalizeRepo('https://evil.example/a/b'), null);
  assert.equal(validatePresetUrl('https://alight.link/abc'), 'https://alight.link/abc');
  assert.throws(() => validatePresetUrl('https://alight.link.evil.example/abc'), AmrenderError);
  assert.throws(() => validatePresetUrl('http://alight.link/abc'), AmrenderError);
  const meta = normalizePresetMetadata(inspectJson, PRESET);
  assert.equal(meta.slotCount, 2);
  assert.deepEqual(meta.slots[1], { type: 'video', startMs: 5000 });
  assert.equal(meta.creator, 'kreator');
  assert.throws(() => normalizePresetMetadata({ ...inspectJson, slotCount: 99 }, PRESET), AmrenderError);
  assert.equal(estimateRenderSeconds(26400, 1080), 404);
  assert.deepEqual(resolutionOptions('free', cfg), [{ res: 480, fps: 30 }]);
  assert.ok(resolutionOptions('owner', cfg).some((o) => o.fps === 60));
  assert.deepEqual(parseResolutionChoice('1080@60', resolutionOptions('owner', cfg)), { res: 1080, fps: 60 });
  assert.equal(parseAmrenderArgs(`${PRESET} --res 720`, cfg).res, 720);
});

test('extractArtifactZip: mp4 spool + json, traversal ditolak', async () => {
  const dir = tmp();
  const zipPath = join(dir, 'artifact.zip');
  writeFileSync(zipPath, zipBuffer({
    'inspect.json': JSON.stringify(inspectJson),
    'amrender_out.mp4': Buffer.from([0, 1, 2, 3, 4]),
    'lain.txt': 'abaikan',
  }));
  const files = await extractArtifactZip(zipPath, { tmpDir: dir });
  assert.equal(JSON.parse(files['inspect.json']).title, 'PRESET JJ');
  assert.equal(files.mp4.size, 5);
  assert.deepEqual([...readFileSync(files.mp4.path)], [0, 1, 2, 3, 4]);
  files.mp4.cleanup();
  assert.equal(existsSync(files.mp4.path), false);
  const evilPath = join(dir, 'evil.zip');
  writeFileSync(evilPath, zipBuffer({ '../amrender_out.mp4': Buffer.from([1]) }));
  await assert.rejects(extractArtifactZip(evilPath, { tmpDir: dir }), /path tidak aman/);
});

// Mock GitHub API + net.spool (artifact zip ke file).
function mockGithub({ conclusion = 'success' } = {}) {
  const calls = [];
  let requestId = null;
  const dir = tmp();
  const zip = zipBuffer({
    'inspect.json': JSON.stringify(inspectJson),
    'render.json': JSON.stringify({
      ok: true, width: 608, height: 1080, durationSec: 26.4, slotsUsed: 2, audioReplaced: true,
    }),
    'amrender_out.mp4': Buffer.from([9, 9, 9]),
  });
  const json = (status, value) => new Response(value == null ? null : JSON.stringify(value), {
    status, headers: { 'content-type': 'application/json' },
  });
  const fetchImpl = async (url, init = {}) => {
    const headers = new Headers(init.headers);
    calls.push({ url: String(url), method: init.method || 'GET', auth: headers.get('authorization') });
    const path = new URL(url).pathname;
    if (path.endsWith('/dispatches')) {
      requestId = JSON.parse(init.body).inputs.request_id;
      return json(204, null);
    }
    if (path.endsWith('/actions/runs')) {
      return json(200, {
        workflow_runs: [{ id: 42, name: `amrender ${requestId}`, created_at: new Date().toISOString() }],
      });
    }
    if (path.endsWith('/actions/runs/42/jobs')) {
      return json(200, { jobs: [{ steps: [{ name: 'Render MP4', status: 'in_progress' }] }] });
    }
    if (path.endsWith('/actions/runs/42')) {
      return json(200, { id: 42, status: 'completed', conclusion });
    }
    if (path.endsWith('/actions/runs/42/artifacts')) {
      return json(200, { artifacts: [{ id: 7, name: `amrender-${requestId}`, expired: false }] });
    }
    return json(404, { message: 'not found' });
  };
  const net = {
    spool: async (url, opts) => {
      calls.push({ url: String(url), method: 'SPOOL', auth: opts.headers?.authorization });
      const path = join(dir, 'artifact.zip');
      writeFileSync(path, zip);
      return { path, size: zip.length, cleanup: () => {} };
    },
  };
  return { calls, fetchImpl, net, dir };
}

test('client inspect+render: dispatch, run via request_id, artifact spool', async () => {
  const { calls, fetchImpl, net, dir } = mockGithub();
  const client = createAmrenderClient(amrenderConfig({ githubToken: TOKEN }), {
    net, tmpDir: dir, fetchImpl, sleep: async () => {}, pollIntervalMs: 1,
  });
  const meta = await client.inspectPreset(PRESET);
  assert.equal(meta.title, 'PRESET JJ');
  const result = await client.renderPreset({
    presetUrl: PRESET, mediaUrls: ['https://files.example/a.jpg'], audioUrl: 'https://files.example/a.mp3', res: 720,
  });
  assert.equal(result.mp4.size, 3);
  assert.equal(result.render.height, 1080);
  assert.equal(result.render.audioReplaced, true);
  result.mp4.cleanup();
  for (const call of calls) assert.equal(call.auth, `Bearer ${TOKEN}`);
  assert.ok(calls.some((c) => c.url.includes('/repos/rockyyrec/rockybot-tools/actions/workflows/amrender.yml/dispatches')));
});

test('client run gagal = error jujur', async () => {
  const { fetchImpl, net, dir } = mockGithub({ conclusion: 'failure' });
  const client = createAmrenderClient(amrenderConfig({ githubToken: TOKEN }), {
    net, tmpDir: dir, fetchImpl, sleep: async () => {}, pollIntervalMs: 1,
  });
  await assert.rejects(client.inspectPreset(PRESET), /berakhir dengan status failure/);
});

// --- Mock ctx plugin ---------------------------------------------------
function mockCtx({
  userId = '628222@s.whatsapp.net', premium = false, partner = false,
  owner = false, limit = 5, config = { amrender: { githubToken: TOKEN, maxConcurrentRenders: 2 } },
  deps, text = '', command = 'jjam',
} = {}) {
  const dir = tmp();
  const sent = [];
  const users = new Map([[userId, { limit, partner, premium }]]);
  const stateMap = new Map();
  const state = {
    get: (k, fb = null) => (stateMap.has(k) ? stateMap.get(k) : fb),
    set: (k, v) => stateMap.set(k, v),
    del: (k) => stateMap.delete(k),
  };
  const ctx = {
    client: { message: { send: async (jid, content, opts) => { sent.push({ jid, content, opts }); return { id: `m${sent.length}` }; } } },
    jid: userId, sender: userId, senderAlt: '', isGroup: false, isOwner: owner,
    text, command, prefix: '.', config, state,
    jobs: createJobs(state),
    db: {
      users: {
        get: async (id) => users.get(id) || { limit: 0 },
        inc: async (id, field, n) => {
          const u = users.get(id) || { limit: 0 };
          u[field] = (u[field] || 0) + n;
          users.set(id, u);
        },
      },
    },
    net: {
      spool: async () => { throw new Error('spool tidak dipakai di mock ini'); },
      fetchBytes: async () => ({ contentType: 'image/jpeg' }),
      tmpPath: (ext = '') => join(dir, `tmp${ext}`),
    },
    ui: {
      sendButtons: async (client, jid, opts) => { sent.push({ jid, content: opts }); return { id: 'btn' }; },
      sendList: async (client, jid, opts) => { sent.push({ jid, content: opts }); return { id: 'list' }; },
      sendMedia: async (client, jid, opts) => { sent.push({ jid, content: { media: opts } }); return { id: 'media' }; },
      sendProgress: async (client, jid, text0) => {
        sent.push({ jid, content: text0 });
        return { id: 'prog', update: async (t) => { sent.push({ jid, content: t }); } };
      },
    },
    isPremium: async () => owner || premium,
    mediaOf: (msg) => (msg?.imageMessage ? { field: 'imageMessage', kind: 'image', node: msg.imageMessage } : null),
    quotedMessage: () => ({ ci: {}, quoted: null }),
    downloadMedia: async () => {
      const path = join(dir, `media-${sent.length}.jpg`);
      writeFileSync(path, Buffer.from([0xff, 0xd8, 0xff, 1]));
      return {
        path, kind: 'image', mimetype: 'image/jpeg', caption: '',
        cleanup: () => {},
      };
    },
    host: { home: dir, amrenderDeps: deps },
    event: { message: { conversation: text } },
  };
  return { ctx, sent, users, state, dir };
}

const cachedMeta = (state) => state.set('amrender:presets', {
  [PRESET]: { ...normalizePresetMetadata(inspectJson, PRESET), cachedAt: Date.now() },
});
const textOf = (sent) => sent.map((s) => (typeof s.content === 'string'
  ? s.content : JSON.stringify(s.content))).join('\n');

test('token belum diset: menolak jujur, tidak charge limit', async () => {
  _resetAmrenderForTest();
  const { ctx, sent, users } = mockCtx({ config: { amrender: {} }, text: PRESET });
  await plugin.run(ctx);
  assert.match(textOf(sent), /belum diatur owner/);
  assert.equal(users.get(ctx.jid).limit, 5);
});

test('alur free: metadata cache -> kumpul media -> gas 480p -> MP4, limit -1', async () => {
  _resetAmrenderForTest();
  const renderCalls = [];
  const deps = {
    uploadMedia: async () => 'https://files.example/foto.jpg',
    makeClient: () => ({
      renderPreset: async (args) => {
        renderCalls.push(args);
        const path = join(tmp(), 'out.mp4');
        writeFileSync(path, Buffer.from([1, 2, 3]));
        return {
          mp4: { path, size: 3, cleanup: () => {} },
          render: { width: 270, height: 480, durationSec: 26.4, audioReplaced: false },
          inspect: null,
        };
      },
    }),
  };
  const { ctx, sent, users, state } = mockCtx({ deps, text: PRESET });
  cachedMeta(state);
  await plugin.run(ctx);
  assert.match(textOf(sent), /PRESET JJ/);
  assert.equal(users.get(ctx.jid).limit, 4);
  assert.equal(ctx.jobs.list().length, 1);
  // Kirim foto langsung (hook), lalu gas.
  await plugin.onMessage({ ...ctx, text: '', event: { message: { imageMessage: {} } } });
  assert.match(textOf(sent), /1\/2 terpasang/);
  await plugin.onMessage({ ...ctx, text: 'gas', event: { message: { conversation: 'gas' } } });
  await whenAmrenderIdle();
  assert.equal(renderCalls.length, 1);
  assert.equal(renderCalls[0].res, 480);
  assert.deepEqual(renderCalls[0].mediaUrls, ['https://files.example/foto.jpg']);
  assert.match(textOf(sent), /terkunci di \*480p\*/);
  assert.ok(sent.some((s) => s.content?.media?.type === 'video'));
  assert.equal(ctx.jobs.list().length, 0, 'job selesai dihapus');
});

test('cancel sesi collecting: limit kembali, job dihapus', async () => {
  _resetAmrenderForTest();
  const { ctx, sent, users, state } = mockCtx({ text: PRESET });
  cachedMeta(state);
  await plugin.run(ctx);
  assert.equal(users.get(ctx.jid).limit, 4);
  await plugin.run({ ...ctx, text: 'batal' });
  assert.match(textOf(sent), /dibatalkan\. Limit dikembalikan/);
  assert.equal(users.get(ctx.jid).limit, 5);
  assert.equal(ctx.jobs.list().length, 0);
});

test('antrean prioritas: premium lompat free yang antre, owner bypass', async () => {
  _resetAmrenderForTest();
  const order = [];
  let releaseFirst;
  const firstGate = new Promise((resolve) => { releaseFirst = resolve; });
  let renderCount = 0;
  const deps = {
    uploadMedia: async () => 'https://files.example/foto.jpg',
    makeClient: () => ({
      renderPreset: async (args) => {
        renderCount += 1;
        order.push(args.mediaUrls[0]);
        if (renderCount === 1) await firstGate;
        const path = join(tmp(), 'out.mp4');
        writeFileSync(path, Buffer.from([1]));
        return {
          mp4: { path, size: 1, cleanup: () => {} },
          render: { width: 270, height: 480, durationSec: 1 },
          inspect: null,
        };
      },
    }),
  };
  const config = { amrender: { githubToken: TOKEN, maxConcurrentRenders: 1 } };
  const mkUser = async (id, opts = {}) => {
    const m = mockCtx({ userId: id, deps, config, text: PRESET, ...opts });
    cachedMeta(m.state);
    // Upload URL membedakan urutan render per user.
    m.ctx.host.amrenderDeps = {
      ...deps,
      uploadMedia: async () => `https://files.example/${id.split('@')[0]}.jpg`,
    };
    await plugin.run(m.ctx);
    await plugin.onMessage({ ...m.ctx, text: '', event: { message: { imageMessage: {} } } });
    return m;
  };
  const free1 = await mkUser('628001@s.whatsapp.net');
  await plugin.onMessage({ ...free1.ctx, text: 'gas', event: { message: { conversation: 'gas' } } });
  const free2 = await mkUser('628002@s.whatsapp.net');
  await plugin.onMessage({ ...free2.ctx, text: 'gas', event: { message: { conversation: 'gas' } } });
  const prem = await mkUser('628003@s.whatsapp.net', { premium: true });
  await plugin.onMessage({ ...prem.ctx, text: 'gas', event: { message: { conversation: 'gas' } } });
  // Premium memilih resolusi (list) -> nomor 1.
  await plugin.onMessage({ ...prem.ctx, text: '1', event: { message: { conversation: '1' } } });
  assert.deepEqual(
    _amrenderStateForTest().renderQueue.map((s) => s.userId),
    ['628003@s.whatsapp.net', '628002@s.whatsapp.net'],
    'premium di depan antrean free');
  releaseFirst();
  await whenAmrenderIdle();
  assert.deepEqual(order, [
    'https://files.example/628001.jpg',
    'https://files.example/628003.jpg',
    'https://files.example/628002.jpg',
  ]);
});

test('recovery job queued: render dilanjutkan, hasil terkirim, job selesai', async () => {
  _resetAmrenderForTest();
  const deps = {
    uploadMedia: async () => 'https://files.example/foto.jpg',
    makeClient: () => ({
      renderPreset: async () => {
        const path = join(tmp(), 'out.mp4');
        writeFileSync(path, Buffer.from([1, 2]));
        return {
          mp4: { path, size: 2, cleanup: () => {} },
          render: { width: 270, height: 480, durationSec: 26.4 },
          inspect: null,
        };
      },
    }),
  };
  const { ctx, sent, state } = mockCtx({ deps });
  const meta = normalizePresetMetadata(inspectJson, PRESET);
  ctx.jobs.create({
    type: 'amrender', chatJid: ctx.jid, sender: ctx.jid, limitReserved: 1,
    payload: {
      phase: 'queued', presetUrl: PRESET, res: 480, fps: 30, tier: 'free',
      prefix: '.', photoMode: 'normal', metadata: meta,
      mediaUrls: ['https://files.example/foto.jpg'], mediaKinds: ['image'],
      mediaLocal: 0, queuedAt: Date.now() - 60_000,
    },
  });
  const recovered = await recoverAmrenderJobs(ctx);
  assert.equal(recovered, 1);
  await new Promise((resolve) => { setTimeout(resolve, 2200); }); // recovery pump delay
  await whenAmrenderIdle();
  assert.match(textOf(sent), /Bot sempat restart/);
  assert.ok(sent.some((s) => s.content?.media?.type === 'video'));
  assert.equal(ctx.jobs.list().length, 0);
  void state;
});

test('recovery job media lokal: batal jujur + refund', async () => {
  _resetAmrenderForTest();
  const { ctx, sent, users } = mockCtx({ limit: 4 });
  ctx.jobs.create({
    type: 'amrender', chatJid: ctx.jid, sender: ctx.jid, limitReserved: 1,
    payload: {
      phase: 'collecting', presetUrl: PRESET, tier: 'free',
      metadata: normalizePresetMetadata(inspectJson, PRESET),
      mediaUrls: [null], mediaLocal: 1,
    },
  });
  await recoverAmrenderJobs(ctx);
  assert.match(textOf(sent), /belum sempat ter-upload/);
  assert.equal(users.get(ctx.jid).limit, 5);
  assert.equal(ctx.jobs.list().length, 0);
});
