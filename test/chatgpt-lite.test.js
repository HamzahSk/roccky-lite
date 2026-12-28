// Tes offline .chatgpt lite: parse cookie (string/Netscape/JSON, domain
// asing dibuang), sentinel PoW, chat SSE + rotasi cookie via mock
// net.session().requestRaw, error 401 vs 403 Cloudflare vs 429, upload
// host-lock, dan alur plugin (login pribadi saja, limit+refund, reset/
// status/logout/model/gambar, mode chatbot) dengan api mock.
// Fixture bentuk payload dari test/chatgpt.test.js roccky_bot,
// disanitasi. TIDAK ada jaringan/akun asli.
// Jalankan: bun test test/chatgpt-lite.test.js
import { describe, expect, test } from 'bun:test';
import {
  ChatgptError, createChatgptClient, normalizeChatgptCookieInput,
  parseChatgptSse, solveProofOfWork,
} from '../lib/net/scrapers/chatgpt.js';
import { createChatgptPlugin } from '../plugins/ai/chatgpt.js';

const COOKIE = '__Secure-next-auth.session-token=FAKE-TEST-TOKEN-AAAA; oai-did=fake-device';

// Mock ctx.net lite: session() -> { requestRaw } bounded, catat request.
function mockNet(routes) {
  const calls = [];
  const requestRaw = async (url, opts = {}) => {
    const parsed = new URL(url);
    calls.push({
      url, host: parsed.hostname, path: parsed.pathname,
      method: opts.method || 'GET', headers: opts.headers || {},
      body: opts.body, maxBytes: opts.maxBytes, timeoutMs: opts.timeoutMs,
      validateRedirect: opts.validateRedirect,
    });
    const route = routes[parsed.pathname]
      ?? Object.entries(routes).find(([key]) => key.endsWith('*')
        && parsed.pathname.startsWith(key.slice(0, -1)))?.[1]
      ?? routes[parsed.hostname];
    if (!route) {
      return {
        status: 404, bytes: Buffer.from('not found'), contentType: 'text/plain',
        headers: new Headers(), url,
      };
    }
    const out = typeof route === 'function' ? route(parsed, opts) : route;
    const body = out.body ?? '';
    return {
      status: out.status ?? 200,
      bytes: Buffer.isBuffer(body) ? body
        : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
      contentType: out.contentType || 'application/json',
      headers: new Headers(out.headers || {}),
      url,
    };
  };
  return { calls, session: () => ({ requestRaw }), requestRaw };
}

const sse = (events) => events
  .map((event) => `data: ${JSON.stringify(event)}\n\n`).join('') + 'data: [DONE]\n\n';

const baseRoutes = (overrides = {}) => ({
  '/': { body: '<html data-build="test-build"></html>', contentType: 'text/html' },
  '/api/auth/session': {
    body: {
      accessToken: 'FAKE-ACCESS-TOKEN', expires: '2099-01-01T00:00:00Z',
      user: { id: 'u1' }, account: { id: 'acc1', planType: 'plus' },
    },
  },
  '/backend-api/sentinel/chat-requirements/prepare': { body: { prepare_token: 'prepare-token' } },
  '/backend-api/sentinel/chat-requirements': {
    body: { token: 'requirements-token', proofofwork: { required: true, seed: 'seed', difficulty: 'fffff' } },
  },
  '/backend-api/conversation': {
    body: sse([
      { conversation_id: 'conv-1', message: { id: 'msg-1', author: { role: 'assistant' }, content: { content_type: 'text', parts: ['Halo '] } } },
      { p: '/message/content/parts/0', o: 'append', v: 'dunia' },
      { type: 'message_stream_complete' },
    ]),
    contentType: 'text/event-stream',
    headers: { 'set-cookie': 'oai-sc=rotated; Domain=.chatgpt.com; Path=/; Secure' },
  },
  '/backend-api/models': {
    body: { default_model_slug: 'auto', models: [{ slug: 'gpt-test', title: 'GPT Test' }] },
  },
  ...overrides,
});

describe('cookie + PoW + SSE parser', () => {
  test('parse string/Netscape/JSON: domain asing + kedaluwarsa dibuang', () => {
    expect(normalizeChatgptCookieInput(`Cookie: ${COOKIE}`)).toBe(COOKIE);
    const netscape = [
      '# Netscape HTTP Cookie File',
      '#HttpOnly_.chatgpt.com\tTRUE\t/\tTRUE\t1893456000\t__Secure-next-auth.session-token\tFAKE-TEST-TOKEN-BBBB',
      '.evil.example\tTRUE\t/\tTRUE\t1893456000\tsession\tFAKE',
      'chatgpt.com\tFALSE\t/\tTRUE\t1000000000\toai-did\tlama',
      'chatgpt.com\tFALSE\t/\tTRUE\t0\toai-did\tfake-device',
    ].join('\n');
    const fromFile = normalizeChatgptCookieInput(netscape);
    expect(fromFile).toContain('FAKE-TEST-TOKEN-BBBB');
    expect(fromFile).toContain('oai-did=fake-device');
    expect(fromFile).not.toContain('evil');
    const fromJson = normalizeChatgptCookieInput(JSON.stringify([
      { name: 'a', value: '1', domain: '.chatgpt.com' },
      { name: 'b', value: '2', domain: '.evil.example' },
    ]));
    expect(fromJson).toBe('a=1');
    expect(() => normalizeChatgptCookieInput('bukan cookie'))
      .toThrow(expect.objectContaining({ code: 'INVALID_COOKIE' }));
  });

  test('proof-of-work sentinel menghasilkan token gAAAAAB', () => {
    expect(solveProofOfWork({ seed: 'seed', difficulty: 'fffff' })).toMatch(/^gAAAAAB.+~S$/);
  });

  test('SSE: delta append/replace, gambar asset_pointer, error rate limit', () => {
    const state = parseChatgptSse(sse([
      { conversation_id: 'conv-2', message: { id: 'm2', author: { role: 'assistant' }, content: { content_type: 'multimodal_text', parts: [{ asset_pointer: 'file-service://img-1', width: 10 }, 'jadi'] } } },
    ]));
    expect(state.text).toBe('jadi');
    expect(state.images[0].fileId).toBe('img-1');
    expect(() => parseChatgptSse(sse([{ error: { message: 'rate limit hit' } }])))
      .toThrow(expect.objectContaining({ code: 'CHATGPT_RATE_LIMIT' }));
  });
});

describe('scraper via mock transport', () => {
  test('chat SSE + sentinel + rotasi cookie, cap bounded, host-lock', async () => {
    const net = mockNet(baseRoutes());
    const client = createChatgptClient(net, { cookie: COOKIE });
    const result = await client.chat('halo', { model: 'auto' });
    expect(result.text).toBe('Halo dunia');
    expect(result.conversationId).toBe('conv-1');
    expect(result.parentMessageId).toBe('msg-1');
    const conversation = net.calls.find((call) => call.path === '/backend-api/conversation');
    expect(conversation.headers.authorization).toBe('Bearer FAKE-ACCESS-TOKEN');
    expect(conversation.headers['openai-sentinel-proof-token']).toStartWith('gAAAAAB');
    expect(conversation.headers.cookie).toContain('FAKE-TEST-TOKEN-AAAA');
    expect(conversation.maxBytes).toBe(4 * 1024 * 1024);
    expect(net.calls.every((call) => call.host === 'chatgpt.com')).toBe(true);
    // validateRedirect menolak host lain
    expect(() => conversation.validateRedirect(new URL('https://evil.example/x'))).toThrow();
    expect(client.cookieHeader()).toContain('oai-sc=rotated');
  });

  test('cookie kedaluwarsa -> UNAUTHORIZED tanpa bocor; 403 CF vs 429 beda', async () => {
    const expired = createChatgptClient(
      mockNet(baseRoutes({ '/api/auth/session': { body: {} } })), { cookie: COOKIE });
    await expect(expired.ensureAuth()).rejects.toMatchObject({ code: 'CHATGPT_UNAUTHORIZED' });

    const cf = createChatgptClient(mockNet(baseRoutes({
      '/api/auth/session': {
        status: 403, body: '<title>Just a moment...</title>',
        headers: { server: 'cloudflare', 'cf-mitigated': 'challenge' },
      },
    })), { cookie: COOKIE });
    const cfError = await cf.ensureAuth().catch((e) => e);
    expect(cfError.code).toBe('CHATGPT_CLOUDFLARE');
    expect(cfError.message).not.toContain('FAKE');

    const limited = createChatgptClient(mockNet(baseRoutes({
      '/api/auth/session': { status: 429, body: 'slow down' },
    })), { cookie: COOKIE });
    await expect(limited.ensureAuth()).rejects.toMatchObject({ code: 'CHATGPT_RATE_LIMIT' });
  });

  test('upload lampiran + generate image unduh hasil; host asing ditolak', async () => {
    const net = mockNet(baseRoutes({
      '/backend-api/files': {
        body: { file_id: 'file-1', upload_url: 'https://acct.blob.core.windows.net/c/file-1?sig=fake' },
      },
      'acct.blob.core.windows.net': { status: 201, body: '' },
      '/backend-api/files/file-1/uploaded': {
        body: { file_name: 'lampiran.jpg', mime_type: 'image/jpeg', size_bytes: 3 },
      },
      '/backend-api/conversation': {
        body: sse([
          { conversation_id: 'conv-2', message: { id: 'msg-2', author: { role: 'assistant' }, content: { content_type: 'multimodal_text', parts: [{ asset_pointer: 'file-service://img-1', width: 10, height: 10 }, 'jadi'] } } },
        ]),
        contentType: 'text/event-stream',
      },
      '/backend-api/files/img-1/download': {
        body: { download_url: 'https://files.oaiusercontent.com/img-1.png', file_name: 'img-1.png', mime_type: 'image/png' },
      },
      'files.oaiusercontent.com': { body: Buffer.from([137, 80, 78, 71]), contentType: 'image/png' },
    }));
    const client = createChatgptClient(net, { cookie: COOKIE });
    const uploaded = await client.uploadFile({
      data: Buffer.from([1, 2, 3]), name: 'lampiran.jpg', mimeType: 'image/jpeg',
    });
    expect(uploaded.fileId).toBe('file-1');
    const result = await client.generateImage('kucing');
    expect(result.images.length).toBe(1);
    expect(Buffer.isBuffer(result.images[0].data)).toBe(true);

    const evil = createChatgptClient(mockNet(baseRoutes({
      '/backend-api/files': {
        body: { file_id: 'file-1', upload_url: 'https://evil.example/upload' },
      },
    })), { cookie: COOKIE });
    await expect(evil.uploadFile({ data: Buffer.from([1]), name: 'x.jpg' }))
      .rejects.toMatchObject({ code: 'CHATGPT_UPLOAD' });
  });
});

// --- alur plugin dengan api mock -------------------------------------------
function fakeSessions() {
  const map = new Map();
  return {
    map, configured: true,
    assertConfigured: () => {},
    getJson: (service, userId) => {
      const value = map.get(`${service}:${userId}`);
      return value === undefined ? null : JSON.parse(value);
    },
    setJson: (service, userId, value) => {
      map.set(`${service}:${userId}`, JSON.stringify(value));
      return { loggedIn: true, since: 1 };
    },
    del: (service, userId) => map.delete(`${service}:${userId}`),
    status: (service, userId) => ({
      loggedIn: map.has(`${service}:${userId}`),
      since: map.has(`${service}:${userId}`) ? 1 : null,
    }),
  };
}
function fakeDb(limit = 5) {
  const users = new Map();
  return {
    users: {
      get: async (id) => users.get(id) ?? { limit },
      inc: async (id, field, delta) => {
        const user = users.get(id) ?? { limit };
        user[field] = (user[field] || 0) + delta;
        users.set(id, user);
        return user;
      },
    },
    _users: users,
  };
}
function fakeCtx({ text = '', isGroup = false, jid, sessions, db, sent, uiCalls, mentions, quotedSender, clientUser }) {
  const chat = jid || (isGroup ? '120363000000000000@g.us' : '628111@s.whatsapp.net');
  return {
    client: {
      message: { send: async (to, content) => { sent.push({ to, content }); } },
      ...(clientUser ? { user: { id: clientUser } } : {}),
    },
    jid: chat,
    sender: '628111@s.whatsapp.net',
    senderAlt: '',
    isGroup,
    isOwner: false,
    mentions: mentions || [],
    quotedSender: quotedSender || '',
    event: { message: {} },
    mediaOf: () => null,
    downloadMedia: async () => null,
    db,
    sessions,
    ui: {
      sendButtons: async (client, to, opts) => { uiCalls.push({ kind: 'buttons', to, ...opts }); },
      sendList: async (client, to, opts) => { uiCalls.push({ kind: 'list', to, ...opts }); },
      sendMedia: async (client, to, opts) => { uiCalls.push({ kind: 'media', to, ...opts }); },
      sendProgress: async () => ({ update: async () => {}, done: async () => {} }),
    },
    net: {},
    config: { mediaMaxBytes: 16 * 1024 * 1024 },
    prefix: '.',
    command: 'chatgpt',
    text,
  };
}
const textsOf = (sent, uiCalls) => [
  ...sent.map((s) => String(s.content)),
  ...uiCalls.map((c) => c.text || c.caption || ''),
].join('\n');

// Api mock: client palsu dengan perilaku per skenario.
function fakeApi(overrides = {}) {
  const calls = [];
  const createChatgptClient = (net, options) => {
    const client = {
      conversationId: options.conversationId ?? null,
      parentMessageId: options.parentMessageId ?? null,
      cookieHeader: () => options.cookie,
      ensureAuth: async () => { calls.push(['auth']); return 'token'; },
      listModels: async () => ({ defaultModel: 'auto', models: [{ slug: 'gpt-test', title: 'GPT Test' }] }),
      uploadFile: async (file) => ({ fileId: 'file-1', name: file.name, mimeType: file.mimeType, sizeBytes: file.data.length }),
      downloadFile: async (fileId) => ({ fileId, data: Buffer.from([1]), mimeType: 'image/png' }),
      chat: async (prompt, opts) => {
        calls.push(['chat', prompt, opts]);
        client.conversationId = 'conv-9';
        client.parentMessageId = 'msg-9';
        return { text: `balas: ${prompt}`, conversationId: 'conv-9', parentMessageId: 'msg-9', images: [] };
      },
      generateImage: async (prompt) => {
        calls.push(['gambar', prompt]);
        client.conversationId = 'conv-9';
        client.parentMessageId = 'msg-9';
        return { text: 'gambar jadi', images: [{ data: Buffer.from([1]), mimeType: 'image/png' }] };
      },
      editImage: async (prompt, image) => {
        calls.push(['edit', prompt, image.name]);
        return { text: 'edit jadi', images: [{ data: Buffer.from([1]), mimeType: 'image/png' }] };
      },
      ...overrides,
    };
    return client;
  };
  return { api: { createChatgptClient }, calls };
}

describe('alur plugin .chatgpt (api mock)', () => {
  test('login grup ditolak; login pribadi simpan JSON; chat limit+konteks; reset/status/logout', async () => {
    const { api, calls } = fakeApi();
    const plugin = createChatgptPlugin({ api });
    const sessions = fakeSessions();
    const db = fakeDb(5);
    const sent = [];
    const uiCalls = [];
    const ctx = (text, extra = {}) => fakeCtx({ text, sessions, db, sent, uiCalls, ...extra });

    await plugin.run(ctx(`login ${COOKIE}`, { isGroup: true }));
    expect(sessions.map.size).toBe(0);
    expect(textsOf(sent, uiCalls)).toContain('chat pribadi');
    expect(textsOf(sent, uiCalls)).not.toContain('FAKE-TEST-TOKEN');

    await plugin.run(ctx('halo'));
    await plugin.whenIdle();
    expect(textsOf(sent, uiCalls)).toContain('belum login ChatGPT');
    expect(db._users.size).toBe(0); // belum login: limit tidak disentuh

    await plugin.run(ctx(`login ${COOKIE}`));
    expect(textsOf(sent, uiCalls)).toContain('Login ChatGPT berhasil');
    expect(textsOf(sent, uiCalls)).not.toContain('FAKE-TEST-TOKEN');
    const stored = sessions.getJson('chatgpt', '628111@s.whatsapp.net');
    expect(stored.cookie).toContain('FAKE-TEST-TOKEN-AAAA');
    expect(stored.model).toBe('auto');

    await plugin.run(ctx('halo apa kabar'));
    await plugin.whenIdle();
    expect(textsOf(sent, uiCalls)).toContain('balas: halo apa kabar');
    expect(db._users.get('628111@s.whatsapp.net').limit).toBe(4);
    expect(sessions.getJson('chatgpt', '628111@s.whatsapp.net').conversationId).toBe('conv-9');

    await plugin.run(ctx('gambar kucing'));
    await plugin.whenIdle();
    expect(uiCalls.some((c) => c.kind === 'media' && c.type === 'image')).toBe(true);
    expect(db._users.get('628111@s.whatsapp.net').limit).toBe(3);

    await plugin.run(ctx('model'));
    expect(uiCalls.at(-1).kind).toBe('list');
    await plugin.run(ctx('model gpt-test'));
    expect(sessions.getJson('chatgpt', '628111@s.whatsapp.net').model).toBe('gpt-test');
    await plugin.run(ctx('model ngawur'));
    expect(textsOf(sent, uiCalls)).toContain('tidak tersedia');

    await plugin.run(ctx('reset'));
    expect(sessions.getJson('chatgpt', '628111@s.whatsapp.net').conversationId).toBeNull();

    await plugin.run(ctx('akun'));
    expect(textsOf(sent, uiCalls)).toContain('Kamu login ChatGPT');
    await plugin.run(ctx('logout'));
    expect(sessions.map.size).toBe(0);
    expect(calls.some((call) => call[0] === 'gambar')).toBe(true);
  });

  test('gagal chat refund limit; 401 hapus sesi; 403 CF sesi tetap', async () => {
    const limited = fakeApi({
      chat: async () => {
        throw new ChatgptError('CHATGPT_RATE_LIMIT', 'ChatGPT membatasi akun ini sementara (rate limit/kuota). Coba lagi nanti.', { status: 429 });
      },
    });
    const plugin = createChatgptPlugin({ api: limited.api });
    const sessions = fakeSessions();
    const db = fakeDb(5);
    const sent = [];
    const uiCalls = [];
    const ctx = (text, extra = {}) => fakeCtx({ text, sessions, db, sent, uiCalls, ...extra });
    await plugin.run(ctx(`login ${COOKIE}`));
    await plugin.run(ctx('halo'));
    await plugin.whenIdle();
    expect(textsOf(sent, uiCalls)).toContain('rate limit');
    expect(db._users.get('628111@s.whatsapp.net').limit).toBe(5);
    expect(sessions.map.size).toBe(1);

    const cf = createChatgptPlugin({
      api: fakeApi({
        chat: async () => {
          throw new ChatgptError('CHATGPT_CLOUDFLARE', 'ChatGPT/Cloudflare memblokir IP server bot ini sementara (403 challenge).', { status: 403 });
        },
      }).api,
    });
    await cf.run(ctx('halo lagi'));
    await cf.whenIdle();
    expect(textsOf(sent, uiCalls)).toContain('Cloudflare');
    expect(sessions.map.size).toBe(1); // cookie valid tidak dibuang

    const expired = createChatgptPlugin({
      api: fakeApi({
        chat: async () => {
          throw new ChatgptError('CHATGPT_UNAUTHORIZED', 'kedaluwarsa', { status: 401 });
        },
      }).api,
    });
    await expired.run(ctx('halo lagi'));
    await expired.whenIdle();
    expect(sessions.map.size).toBe(0);
    expect(textsOf(sent, uiCalls)).toContain('kedaluwarsa');
    expect(db._users.get('628111@s.whatsapp.net').limit).toBe(5);
  });

  test('mode chatbot: pribadi balas, grup hanya mention bot', async () => {
    let clock = 1_000_000;
    const { api, calls } = fakeApi();
    const plugin = createChatgptPlugin({ api, now: () => clock });
    const sessions = fakeSessions();
    const db = fakeDb(9);
    const sent = [];
    const uiCalls = [];
    const ctx = (text, extra = {}) => fakeCtx({ text, sessions, db, sent, uiCalls, ...extra });

    await plugin.run(ctx(`login ${COOKIE}`));
    await plugin.run(ctx('chatbot on'));
    clock += 10_000;
    await plugin.onMessage(ctx('halo bot'));
    await plugin.whenIdle();
    expect(calls.some((call) => call[0] === 'chat' && call[1] === 'halo bot')).toBe(true);

    // Pindah mode ke grup: tanpa mention diam, mention bot balas.
    await plugin.run(ctx('chatbot on', { isGroup: true }));
    clock += 10_000;
    await plugin.onMessage(ctx('halo grup', { isGroup: true, clientUser: '62899@s.whatsapp.net' }));
    await plugin.whenIdle();
    expect(calls.filter((call) => call[0] === 'chat').length).toBe(1);
    clock += 10_000;
    await plugin.onMessage(ctx('@62899 halo bot', {
      isGroup: true, clientUser: '62899@s.whatsapp.net', mentions: ['62899@s.whatsapp.net'],
    }));
    await plugin.whenIdle();
    expect(calls.filter((call) => call[0] === 'chat').length).toBe(2);
    expect(calls.at(-1)[1]).toBe('halo bot');

    await plugin.run(ctx('chatbot off', { isGroup: true }));
    clock += 10_000;
    await plugin.onMessage(ctx('@62899 lagi', {
      isGroup: true, clientUser: '62899@s.whatsapp.net', mentions: ['62899@s.whatsapp.net'],
    }));
    await plugin.whenIdle();
    expect(calls.filter((call) => call[0] === 'chat').length).toBe(2);
  });
});
