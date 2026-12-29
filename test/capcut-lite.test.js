// Tes tahap 4 CapCut lite + perbaikan audiosticker: scraper mock
// (search/detail/download/stalk/register/login/GPTMail/render poll/
// upload host allowlist), plugin mock (gate premium, render MP4,
// refund/cancel/recovery/antrean), tviral title-match, payload
// sticker audio. Tanpa akun/render/jaringan asli.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assertCapcutMediaUrl, capcutDetail, capcutDownloadNoWatermark,
  capcutHostAllowed, capcutLogin, capcutParseCookies, capcutRegisterSendCode,
  capcutRender, capcutSearch, capcutStalkCreator, capcutTemplateSlots, createCapcutApi,
} from '../lib/net/scrapers/capcut.js';
import { gptmailCreateInbox, gptmailWaitForCode } from '../lib/net/scrapers/gptmail.js';
import { pickTvCapcutMatch } from '../lib/net/scrapers/maker.js';
import { createJobs } from '../lib/data/jobs.js';
import { createSessions } from '../lib/data/session.js';
import plugin, {
  _resetCapcutForTest, _capcutStateForTest, capcutPhotoSlots, formatCapcutDetail,
  parseCapcutCommand, recoverCapcutJobs, whenCapcutIdle,
} from '../plugins/maker/capcut.js';
import tviralPlugin from '../plugins/maker/tviral.js';
import { encodeStickerAudioUnknown, mediaMessage } from '../lib/media/interactive.js';
import { AUDIO_STICKER_ATTEMPTS, inspectWebp } from '../plugins/maker/audiosticker.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'lite-capcut-'));
const TID = '7123456789012345678';
const jsonRes = (obj, { status = 200, headers = {} } = {}) => ({
  bytes: Buffer.from(JSON.stringify(obj)),
  buffer: Buffer.from(JSON.stringify(obj)),
  status,
  headers: new Headers(headers),
  url: '',
  contentType: 'application/json',
});
const htmlRes = (html, headers = {}) => ({
  bytes: Buffer.from(html), buffer: Buffer.from(html), status: 200,
  headers: new Headers(headers), url: '', contentType: 'text/html',
});

// Mock net: router(url, opts) -> response; mencatat panggilan.
function mockNet(router) {
  const calls = [];
  const dir = tmp();
  return {
    calls,
    async requestRaw(url, opts = {}) {
      calls.push({ url: String(url), opts });
      // Validator redirect/awal transport asli dipanggil di sini agar
      // host-lock scraper ikut teruji.
      opts.validateRedirect?.(new URL(url));
      const res = await router(String(url), opts, calls);
      if (!res) throw new Error(`mock tidak kenal ${url}`);
      return { ...res, url: res.url || String(url) };
    },
    async spool(url, opts = {}) {
      calls.push({ url: String(url), opts, spool: true });
      opts.validateRedirect?.(new URL(url));
      const path = join(dir, 'hasil.mp4');
      writeFileSync(path, Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 1, 2, 3]));
      return {
        path, size: 11, contentType: 'video/mp4', url: String(url),
        cleanup: () => {},
      };
    },
    async fetchBytes() { return { contentType: 'image/jpeg' }; },
    tmpPath: (ext = '') => join(dir, `tmp-${calls.length}${ext}`),
  };
}
const signed = (data) => jsonRes({ ret: '0', data });
const detailHtml = (over = {}) => '<html><script id="__MODERN_ROUTER_DATA__">'
  + JSON.stringify({
    loaderData: {
      templateDetail: {
        templateId: TID, title: 'JJ Foto Viral', author: { name: 'Kreator', id: '12345678901' },
        coverUrl: 'https://p16-capcutcdn-us.ibyteimg.com/cover.jpg',
        templateDuration: 15000, videoWidth: 1080, videoHeight: 1920,
        usageAmount: 1000, likeAmount: 50, playAmount: 9000, ...over,
      },
    },
  }) + '</script></html>';
const draftJson = JSON.stringify({
  id: 'draft-1',
  canvas_config: { width: 1080, height: 1920 },
  materials: {
    videos: [
      { id: 'v1', type: 'photo', path: 'old1.jpg' },
      { id: 'v2', type: 'photo', path: 'old2.jpg' },
    ],
    texts: [{ id: 't1' }],
  },
  mutable_config: { mutable_materials: [{ id: 'v1' }, { id: 'v2' }] },
  tracks: [],
});
const ccWebItem = (over = {}) => ({
  id: TID, title: 'JJ Foto Viral', biz_vip_pay: 0, duration: 15000,
  cover_url: 'https://p16-capcutcdn-us.ibyteimg.com/cover.jpg',
  author: { web_uid: '12345678901', name: 'Kreator', unique_id: 'kreator' },
  draft_parse_info: {
    TotalDraft: { Draft: draftJson },
    FileInfo: JSON.stringify([{
      Path: 'video/old1.jpg',
      Storage: { Uri: 'tos://asset1', Encryption: { SourceMd5: 'md5template' } },
    }]),
  },
  draft_seg_info: { text_seg_len: 1 },
  ...over,
});

test('allowlist host: keluarga baru diterima, lookalike ditolak menyebut host', () => {
  for (const host of [
    'imagex-1.tosv.com', 'api.bytedanceapi.com', 'vod.byteplusapi.com',
    'tos-d-alisg16-up.byteoversea.com', 'tos-1-up.vodupload.com',
    'p16-capcutcdn-us.ibyteimg.com', 'edit-api-sg.capcut.com',
  ]) assert.equal(capcutHostAllowed(`https://${host}/x`), true, host);
  for (const host of [
    'eviltosv.com', 'tosv.com.evil.com', 'evilbyteoversea.com',
    'byteoversea.com.evil.com', 'capcut.com.evil.com',
  ]) {
    assert.equal(capcutHostAllowed(`https://${host}/x`), false, host);
    assert.throws(() => assertCapcutMediaUrl(`https://${host}/x`),
      new RegExp(host.replace(/\./g, '\\.')));
  }
  assert.throws(() => assertCapcutMediaUrl('http://imagex-1.tosv.com/x'), /tosv/);
  assert.throws(() => assertCapcutMediaUrl('https://imagex-1.tosv.com:8443/x'), /tosv/);
});

test('parse command capcut/ccrender/cc', () => {
  assert.deepEqual(parseCapcutCommand('cari jj', 'capcut'), { sub: 'cari', rest: 'jj' });
  assert.deepEqual(parseCapcutCommand(TID, 'ccrender'), { sub: 'render', rest: TID });
  assert.deepEqual(parseCapcutCommand('gas', 'ccrender'), { sub: 'gas', rest: '' });
  assert.deepEqual(parseCapcutCommand('https://www.capcut.com/t/abc', 'cc'),
    { sub: '', rest: 'https://www.capcut.com/t/abc' });
});

test('search KEP: seed -> related pageId -> list ternormalisasi', async () => {
  const net = mockNet((url) => {
    if (url.includes('getSimilarTemplates')) {
      return jsonRes({ status: 1000, data: { videoTemplateList: { videoTemplates: [{ templateId: TID }] } } });
    }
    if (url.includes('getTemplateRelatedKep')) {
      return jsonRes({ status: 1000, data: { pageInfoList: [{ pageID: 'page-1' }] } });
    }
    if (url.includes('getKepTemplateList')) {
      return jsonRes({
        status: 1000,
        data: {
          nextCursor: '9', hasMore: true,
          videoTemplates: [{
            templateId: TID, title: 'JJ Foto Viral', biz_vip_pay: 0,
            coverUrl: 'https://p16-capcutcdn-us.ibyteimg.com/c.jpg', templateDuration: 15000,
            coverWidth: 1080, coverHeight: 1920, useCount: 10, likeCount: 2,
            structuredData: { creator: { name: 'Kreator', id: '12345678901' } },
          }, { templateId: 'bukan-angka', title: 'Buang' }],
        },
      });
    }
    return null;
  });
  const { results, nextCursor } = await capcutSearch(net, 'jj foto');
  assert.equal(results.length, 1);
  assert.equal(results[0].free, true);
  assert.equal(results[0].creator, 'Kreator');
  assert.equal(nextCursor, '9');
  assert.equal(net.calls.length, 3);
});

test('detail: SSR + cc_web slot/free; Pro terdeteksi', async () => {
  const mk = (item) => mockNet((url) => {
    if (url.includes('/template-detail/')) return htmlRes(detailHtml());
    if (url.includes('multi_get_templates')) return signed({ templates: [item] });
    return null;
  });
  const free = await capcutDetail(mk(ccWebItem()), TID);
  assert.equal(free.free, true);
  assert.equal(free.photoSlots, 2);
  assert.equal(free.ratio, '9:16');
  const pro = await capcutDetail(mk(ccWebItem({ biz_vip_pay: 1 })), TID);
  assert.equal(pro.premium, true);
});

test('download: Pro ditolak sebelum feed disentuh; gratis lolos 3 gate', async () => {
  let feedCalls = 0;
  const proNet = mockNet((url) => {
    if (url.includes('cc_web')) return signed({ templates: [ccWebItem({ biz_vip_pay: 1 })] });
    if (url.includes('feed-api')) { feedCalls += 1; return signed({ templates: [] }); }
    return null;
  });
  await assert.rejects(capcutDownloadNoWatermark(proNet, TID),
    (e) => e.code === 'CAPCUT_PREMIUM_TEMPLATE');
  assert.equal(feedCalls, 0);
  const freeNet = mockNet((url) => {
    if (url.includes('cc_web')) return signed({ templates: [ccWebItem()] });
    if (url.includes('feed-api')) {
      return signed({
        templates: [{
          id: TID, title: 'JJ Foto Viral', biz_vip_pay: 0, duration: 15000,
          sign_info: { json_str: JSON.stringify({ capcut_commerce_info: { need_purchase: false } }) },
          origin_video_info: { video_url: 'https://v16-capcutcdn-us.ibyteimg.com/origin.mp4' },
          cover_url: 'https://p16-capcutcdn-us.ibyteimg.com/c.jpg',
        }],
      });
    }
    return null;
  });
  const data = await capcutDownloadNoWatermark(freeNet, TID);
  assert.equal(data.free, true);
  assert.match(data.downloadUrl, /origin\.mp4/);
});

test('stalk creator: profil + template + statistik', async () => {
  const net = mockNet((url) => {
    if (url.includes('/web/homepage/profile')) return signed({ public_id: 'pub123', uid: '12345678901', name: 'Kreator' });
    if (url.includes('/cc_web/homepage/profile/templates')) {
      return signed({ templates: [{ id: TID, title: 'JJ', usage_amount: 5, author: { unique_id: 'kreator' } }] });
    }
    if (url.includes('feed-api')) {
      return signed({
        user: { uid: '12345678901', unique_id: 'kreator', relation_info: { statistics: { follower_count: 99, following_count: 3 } } },
        user_statistics: { like_count: 7 },
      });
    }
    return null;
  });
  const data = await capcutStalkCreator(net, '12345678901');
  assert.equal(data.followers, 99);
  assert.equal(data.templates.length, 1);
  await assert.rejects(capcutStalkCreator(net, 'username-saja'), /username tidak tersedia/);
});

test('cookie parse: domain asing dibuang, sessionid wajib', () => {
  const netscape = [
    '.capcut.com\tTRUE\t/\tTRUE\t9999999999\tsessionid\tsess-rahasia',
    '.evil.com\tTRUE\t/\tTRUE\t9999999999\tsessionid\tjahat',
    '.bytedance.com\tTRUE\t/\tTRUE\t9999999999\tpassport_csrf_token\tcsrf1',
  ].join('\n');
  const cookies = capcutParseCookies(netscape);
  assert.equal(cookies.sessionid, 'sess-rahasia');
  assert.equal(cookies.passport_csrf_token, 'csrf1');
  assert.throws(() => capcutParseCookies('foo=bar'), /sessionid/);
});

test('register/login passport: XOR, Set-Cookie, captcha fail-closed tanpa bocor', async () => {
  const seen = [];
  const net = mockNet((url, opts) => {
    seen.push({ url, body: opts.body || '', headers: opts.headers });
    if (url.endsWith('/login') || url.endsWith('/signup')) {
      return htmlRes('<html>login</html>', { 'set-cookie': 'passport_csrf_token=csrf-abc; Path=/' });
    }
    if (url.includes('send_code')) return jsonRes({ message: 'success', data: {} });
    if (url.includes('/email/login/')) {
      return jsonRes(
        { message: 'success', data: { user_id_str: '12345678901', name: 'Tes' } },
        { headers: { 'set-cookie': 'sessionid=sess-login; Path=/' } });
    }
    return null;
  });
  const sent = await capcutRegisterSendCode(net, 'a@b.example', 'Password123');
  assert.equal(sent.cookies.passport_csrf_token, 'csrf-abc');
  const sendCall = seen.find((c) => c.url.includes('send_code'));
  assert.ok(!sendCall.body.includes('a@b.example'), 'email tidak plaintext');
  assert.ok(!sendCall.body.includes('Password123'), 'password tidak plaintext');
  assert.equal(sendCall.headers['x-tt-passport-csrf-token'], 'csrf-abc');
  const login = await capcutLogin(net, 'a@b.example', 'Password123');
  assert.equal(login.cookies.sessionid, 'sess-login');

  const captchaNet = mockNet((url) => {
    if (url.endsWith('/login') || url.endsWith('/signup')) return htmlRes('<html/>');
    return jsonRes({ message: 'error', data: { captcha: 'xyz' } });
  });
  await assert.rejects(capcutLogin(captchaNet, 'a@b.example', 'Password123'),
    (e) => e.code === 'CAPCUT_CAPTCHA_REQUIRED' && !e.message.includes('Password123'));
});

test('GPTMail: inbox + OTP kontekstual; ambigu timeout tidak ditebak', async () => {
  const mkNet = (emails, detail) => mockNet((url) => {
    if (url.includes('/api/domains/public')) {
      return jsonRes({ success: true, data: { domains: [{ domain_name: 'temp.example', is_active: 1 }] } });
    }
    if (url.includes('/api/browser-verification')) {
      return jsonRes({ success: true }, { headers: { 'set-cookie': 'gm_browser_verified=1; Path=/' } });
    }
    if (url.includes('/api/inbox-token')) return jsonRes({ success: true, auth: { token: 'token-rahasia' } });
    if (url.includes('/api/emails')) return jsonRes({ success: true, data: { emails } });
    if (url.includes('/api/email/')) return jsonRes({ success: true, data: detail });
    return null;
  });
  const net = mkNet(
    [{ id: 'e1', subject: 'CapCut verification', from_address: 'noreply@capcut.com', timestamp: Date.now() }],
    { subject: 'CapCut verification', text_content: 'Your verification code is 123456. Ignore 999999.' });
  const inbox = await gptmailCreateInbox(net);
  assert.match(inbox.email, /@temp\.example$/);
  const code = await gptmailWaitForCode(net, inbox.email, { timeoutMs: 5000, pollIntervalMs: 1 });
  assert.equal(code, '123456');
  const amb = mkNet(
    [{ id: 'e2', subject: 'Halo', from_address: 'x@example.com', timestamp: Date.now() }],
    { subject: 'Halo', text_content: 'angka 111111 dan 222222 tanpa konteks' });
  await assert.rejects(
    gptmailWaitForCode(amb, 'a@temp.example', { timeoutMs: 50, pollIntervalMs: 1 }),
    (e) => e.code === 'GPTMAIL_TIMEOUT' && !e.message.includes('111111'));
});

// --- Render scraper mock penuh ------------------------------------------
function renderNet({ uploadHost = 'imagex-1.tosv.com', pollStatuses = [0, 1], item = null } = {}) {
  let prepareCount = 0;
  let pollCount = 0;
  return mockNet((url, opts) => {
    if (url.includes('get_user_workspaces')) {
      return signed({ workspace_infos: [{ workspace_id: 'ws1', space_id: 'sp1' }] });
    }
    if (url.includes('cc_web/replicate/multi_get_templates')) {
      return signed({ templates: [item || ccWebItem()] });
    }
    if (url.includes('prepare_upload_cloud')) {
      prepareCount += 1;
      if (prepareCount % 2 === 1) return signed({ everphoto_user_id: 'ev1' });
      return signed({
        state: 1, everphoto_user_id: 'ev1', service_id: 'svc',
        upload_domain: 'vod.byteplusapi.com',
        security_token: {
          access_key_id: 'ak', secret_access_key: 'sk', session_token: 'st',
          current_time: new Date().toISOString(),
        },
      });
    }
    if (url.includes('ApplyUploadInner')) {
      return jsonRes({
        Result: {
          InnerUploadAddress: {
            UploadNodes: [{
              UploadHost: uploadHost, SessionKey: 'sesskey',
              StoreInfos: [{ StoreUri: 'tos/obj1', Auth: 'auth1' }],
            }],
          },
        },
      });
    }
    if (url.includes('/upload/v1/')) return jsonRes({ code: 2000 });
    if (url.includes('CommitUploadInner')) {
      return jsonRes({ Result: { Results: [{ Uri: 'tos://obj1', UriStatus: 2000 }] } });
    }
    if (url.includes('create_cloud_asset')) return signed({ cloud_asset: { asset_id: 'asset1', width: 100, height: 100 } });
    if (url.includes('sync_template_asset')) return signed({});
    if (url.includes('/asset/list')) return signed({ assets: [{ md5: 'md5template', size: 123 }] });
    if (url.includes('video_draft/save')) return signed({ package_id: 'pkg1' });
    if (url.includes('render_task/create')) return signed({ task_id: 'task-1' });
    if (url.includes('render_task/batch_get')) {
      const status = pollStatuses[Math.min(pollCount, pollStatuses.length - 1)];
      pollCount += 1;
      return signed({ render_task: { 'task-1': { status, file_id: status === 1 ? 'file1' : null } } });
    }
    if (url.includes('/asset/detail')) {
      return signed({ assets: [{ origin_download_link: 'https://v16-capcutcdn-us.ibyteimg.com/hasil.mp4' }] });
    }
    return null;
  });
}
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const SESSION = { sessionid: 'sess-rahasia' };

test('render: upload TOS -> draft -> task -> poll -> spool MP4', async () => {
  const net = renderNet();
  const phases = [];
  let taskCreated = null;
  const result = await capcutRender(net, SESSION, {
    templateId: TID,
    images: [{ buffer: JPEG, filename: 'foto-1.jpg' }],
    workspaceId: 'ws1', spaceId: 'sp1',
    pollIntervalMs: 1, pollTimeoutMs: 5000,
    onTaskCreated: async (id) => { taskCreated = id; },
    onProgress: (phase) => phases.push(phase),
  });
  assert.equal(taskCreated, 'task-1');
  assert.equal(result.taskId, 'task-1');
  assert.ok(existsSync(result.video.path));
  assert.deepEqual(phases, ['upload', 'draft', 'render', 'download']);
  const urls = net.calls.map((c) => c.url).join('\n');
  assert.match(urls, /imagex-1\.tosv\.com\/upload\/v1\//);
  assert.ok(!urls.includes('sess-rahasia'));
  result.video.cleanup();
});

test('render: host upload baru ditolak menyebut hostname, sebelum TOS POST', async () => {
  const net = renderNet({ uploadHost: 'tos-baru.example-cdn.com' });
  await assert.rejects(capcutRender(net, SESSION, {
    templateId: TID,
    images: [{ buffer: JPEG, filename: 'foto-1.jpg' }],
    workspaceId: 'ws1', spaceId: 'sp1', pollIntervalMs: 1,
  }), /tos-baru\.example-cdn\.com/);
  assert.ok(!net.calls.some((c) => c.url.includes('/upload/v1/')));
});

test('render resume task: hanya poll + download, tanpa upload/draft', async () => {
  const net = renderNet({ pollStatuses: [1] });
  const result = await capcutRender(net, SESSION, {
    resumeTaskId: 'task-1', workspaceId: 'ws1', spaceId: 'sp1',
    pollIntervalMs: 1, pollTimeoutMs: 5000,
  });
  assert.equal(result.fileId, 'file1');
  const urls = net.calls.map((c) => c.url).join('\n');
  assert.ok(!urls.includes('prepare_upload_cloud'));
  assert.ok(!urls.includes('video_draft/save'));
  assert.ok(!urls.includes('render_task/create'));
});

test('render: entri lazy load {path}/Uint8Array jalan; load kosong error jujur per slot', async () => {
  const dir = tmp();
  const photoPath = join(dir, 'foto-1.jpg');
  writeFileSync(photoPath, JPEG);
  const net = renderNet();
  const result = await capcutRender(net, SESSION, {
    templateId: TID,
    images: [
      { filename: 'foto-1.jpg', sizeBytes: JPEG.length, load: async () => ({ path: photoPath }) },
      { filename: 'foto-2.jpg', sizeBytes: JPEG.length, load: async () => new Uint8Array(JPEG) },
    ],
    workspaceId: 'ws1', spaceId: 'sp1', pollIntervalMs: 1, pollTimeoutMs: 5000,
  });
  assert.equal(result.taskId, 'task-1');
  result.video.cleanup();
  // Entri path langsung (spool lite) juga diterima.
  const net2 = renderNet();
  const result2 = await capcutRender(net2, SESSION, {
    templateId: TID,
    images: [{ path: photoPath, filename: 'foto-1.jpg' }],
    workspaceId: 'ws1', spaceId: 'sp1', pollIntervalMs: 1, pollTimeoutMs: 5000,
  });
  assert.equal(result2.taskId, 'task-1');
  result2.video.cleanup();
  // Load kosong / bukan gambar: error jujur menyebut slot, bukan
  // error internal "wajib berupa buffer".
  await assert.rejects(capcutRender(renderNet(), SESSION, {
    templateId: TID,
    images: [{ filename: 'foto-1.jpg', sizeBytes: 10, load: async () => Buffer.alloc(0) }],
    workspaceId: 'ws1', spaceId: 'sp1', pollIntervalMs: 1,
  }), /Foto slot 1 kosong\/tidak terbaca; kirim ulang/);
  await assert.rejects(capcutRender(renderNet(), SESSION, {
    templateId: TID,
    images: [{ buffer: Buffer.from('<html>bukan gambar</html>'), filename: 'foto-1.jpg' }],
    workspaceId: 'ws1', spaceId: 'sp1', pollIntervalMs: 1,
  }), /Foto slot 1 harus JPEG atau PNG valid/);
});

// --- Plugin mock ----------------------------------------------------------
function mockCtx({
  userId = '628222@s.whatsapp.net', premium = false, partner = false,
  owner = false, limit = 10, text = '', command = 'capcut', isGroup = false,
  deps = {}, config = { capcut: { maxConcurrentRenders: 2, sessionTimeoutMs: 60_000 } },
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
  const sessions = createSessions({ state, secret: 'test-session-secret-0123456789abcdef' });
  const ctx = {
    client: {
      message: {
        send: async (jid, content, opts) => { sent.push({ jid, content, opts }); return { id: `m${sent.length}` }; },
        upload: async () => ({
          url: 'https://mmg.example/x', directPath: '/x',
          mediaKey: new Uint8Array(32), fileSha256: new Uint8Array(32),
          fileEncSha256: new Uint8Array(32), fileLength: 10, mediaKeyTimestamp: 1,
        }),
      },
    },
    jid: isGroup ? '120363@g.us' : userId,
    sender: userId, senderAlt: '', isGroup, isOwner: owner,
    text, command, prefix: '.', config, state, sessions,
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
      requestRaw: async () => { throw new Error('net asli tidak dipakai di mock plugin'); },
      spool: async () => { throw new Error('spool tidak dipakai'); },
      fetchBytes: async () => ({ contentType: 'image/jpeg' }),
      tmpPath: (ext = '') => join(dir, `tmp-${sent.length}${ext}`),
    },
    ui: {
      sendButtons: async (client, jid, opts) => { sent.push({ jid, content: opts }); return { id: 'btn' }; },
      sendList: async (client, jid, opts) => { sent.push({ jid, content: opts }); return { id: 'list' }; },
      sendCard: async (client, jid, opts) => { sent.push({ jid, content: opts }); return { id: 'card' }; },
      sendMedia: async (client, jid, opts) => { sent.push({ jid, content: { media: opts } }); return { id: 'media' }; },
      sendProgress: async (client, jid, text0) => {
        sent.push({ jid, content: text0 });
        return { id: 'prog', update: async (t) => { sent.push({ jid, content: t }); } };
      },
    },
    isPremiumUser: (u) => Boolean(u?.premium),
    mediaOf: (msg) => (msg?.imageMessage ? { field: 'imageMessage', kind: 'image', node: msg.imageMessage } : null),
    quotedMessage: () => ({ ci: {}, quoted: null }),
    downloadMedia: async () => {
      const path = join(dir, `foto-${sent.length}.jpg`);
      writeFileSync(path, JPEG);
      return { path, kind: 'image', mimetype: 'image/jpeg', caption: '', cleanup: () => {} };
    },
    host: { home: dir, capcutDeps: deps },
    event: { message: { conversation: text } },
  };
  return { ctx, sent, users, state, dir };
}
const textOf = (sent) => sent.map((s) => (typeof s.content === 'string'
  ? s.content : JSON.stringify(s.content))).join('\n');
const detailFree = {
  id: TID, title: 'JJ Foto Viral', creator: { id: '12345678901', name: 'Kreator' },
  cover: 'https://p16-capcutcdn-us.ibyteimg.com/c.jpg', durationMs: 15000,
  width: 1080, height: 1920, ratio: '9:16', photoSlots: 2,
  free: true, premium: false,
};
const seedAccount = (ctx, userId = '628222@s.whatsapp.net') => {
  ctx.sessions.setJson('capcut', userId, {
    cookies: { sessionid: 'sess-rahasia' }, email: 'a@temp.example',
    method: 'temp-mail', password: 'Password123',
    workspaceId: 'ws1', spaceId: 'sp1', createdAt: Date.now(),
  });
  ctx.state.set(`capcut:meta:${userId}`, {
    method: 'temp-mail', maskedEmail: 'a***@temp.example', lastCreateAt: null,
  });
};

test('plugin: free search jalan limit1, render/login gate premium tanpa charge', async () => {
  _resetCapcutForTest();
  const deps = {
    api: {
      capcutSearch: async () => ({ results: [{ id: TID, title: 'JJ Foto Viral', free: true, durationMs: 15000 }] }),
    },
  };
  const { ctx, sent, users } = mockCtx({ deps, text: 'cari jj' });
  await plugin.run(ctx);
  assert.match(textOf(sent), /JJ Foto Viral/);
  assert.equal(users.get(ctx.sender).limit, 9);
  await plugin.run({ ...ctx, text: `render ${TID}` });
  assert.match(textOf(sent), /khusus pengguna premium/);
  assert.match(textOf(sent), /\.buyprem/);
  await plugin.run({ ...ctx, text: 'login' });
  assert.equal(users.get(ctx.sender).limit, 9, 'gate tidak charge');
});

test('plugin: premium render mock -> foto -> gas -> MP4, limit -3, job bersih', async () => {
  _resetCapcutForTest();
  const dir = tmp();
  const renderCalls = [];
  const deps = {
    uploadMedia: async () => 'https://files.example/foto.jpg',
    api: {
      capcutDetail: async () => detailFree,
      capcutRender: async (cookies, cfg) => {
        // Reproduksi error live: scraper asli memanggil load() tiap
        // foto; mock lama tidak, jadi buffer kosong lolos. Upload
        // publik sukses tapi spool URL mock melempar -> foto WAJIB
        // terbaca dari file lokal yang dipertahankan sesi.
        for (const image of cfg.images) {
          const loaded = await image.load();
          assert.ok(Buffer.isBuffer(loaded) && loaded.length > 0, 'load foto buffer valid');
          assert.equal(loaded[0], 0xff, 'load foto JPEG');
        }
        renderCalls.push(cfg);
        await cfg.onTaskCreated('task-9');
        cfg.onProgress('render');
        const path = join(dir, 'out.mp4');
        writeFileSync(path, Buffer.from([1, 2, 3]));
        return { video: { path, size: 3, cleanup: () => {} }, taskId: 'task-9', fileId: 'f1' };
      },
    },
  };
  const { ctx, sent, users } = mockCtx({ premium: true, deps, text: `render ${TID}` });
  seedAccount(ctx);
  await plugin.run(ctx);
  assert.match(textOf(sent), /JJ Foto Viral/);
  assert.equal(users.get(ctx.sender).limit, 7);
  assert.equal(ctx.jobs.list().length, 1);
  assert.ok(!JSON.stringify(ctx.jobs.list()).includes('sess-rahasia'));
  await plugin.onMessage({ ...ctx, text: '', event: { message: { imageMessage: {} } } });
  await plugin.onMessage({ ...ctx, text: 'mode blur', event: { message: { conversation: 'mode blur' } } });
  await plugin.onMessage({ ...ctx, text: 'gas', event: { message: { conversation: 'gas' } } });
  await whenCapcutIdle();
  assert.equal(renderCalls.length, 1);
  assert.equal(renderCalls[0].images.length, 1);
  assert.ok(sent.some((s) => s.content?.media?.type === 'video'));
  assert.equal(ctx.jobs.list().length, 0);
  assert.equal(users.get(ctx.sender).limit, 7);
});

test('plugin: Pro ditolak sebelum foto + refund; cancel refund', async () => {
  _resetCapcutForTest();
  const deps = { api: { capcutDetail: async () => ({ ...detailFree, free: false, premium: true }) } };
  const pro = mockCtx({ premium: true, deps, text: `render ${TID}` });
  seedAccount(pro.ctx);
  await plugin.run(pro.ctx);
  assert.match(textOf(pro.sent), /template \*Pro\*/);
  assert.equal(pro.users.get(pro.ctx.sender).limit, 10);
  assert.equal(_capcutStateForTest().sessions.size, 0);

  _resetCapcutForTest();
  const deps2 = { api: { capcutDetail: async () => detailFree } };
  const m = mockCtx({ premium: true, deps: deps2, text: `render ${TID}` });
  seedAccount(m.ctx);
  await plugin.run(m.ctx);
  assert.equal(m.users.get(m.ctx.sender).limit, 7);
  await plugin.run({ ...m.ctx, text: 'batal' });
  assert.match(textOf(m.sent), /dibatalkan\. Limit dikembalikan/);
  assert.equal(m.users.get(m.ctx.sender).limit, 10);
  assert.equal(m.ctx.jobs.list().length, 0);
});

test('plugin: login temp-mail mock + cooldown bertahan logout, email tersamar', async () => {
  _resetCapcutForTest();
  const deps = {
    api: {
      gptmailCreateInbox: async () => ({ email: 'rahasia@temp.example' }),
      capcutRegisterSendCode: async () => ({ cookies: { passport_csrf_token: 'csrf' } }),
      gptmailWaitForCode: async () => '123456',
      capcutRegisterVerify: async (email) => ({
        cookies: { sessionid: 'sess-baru' }, email, userId: '12345678901', name: 'Tes',
      }),
      capcutWorkspace: async () => ({ workspaceId: 'ws1', spaceId: 'sp1' }),
      capcutAccount: async () => ({ userId: '12345678901', name: 'Tes', email: 'rahasia@temp.example' }),
    },
  };
  const { ctx, sent, state } = mockCtx({ premium: true, deps, text: 'login' });
  await plugin.run(ctx);
  await whenCapcutIdle();
  assert.match(textOf(sent), /berhasil dibuat/);
  assert.match(textOf(sent), /r\*\*\*@temp\.example/);
  assert.ok(!textOf(sent).includes('rahasia@temp.example'));
  assert.ok(!JSON.stringify(state.get(`session:capcut:${ctx.sender}`)).includes('sess-baru'));
  await plugin.run({ ...ctx, text: 'logout' });
  assert.equal(ctx.sessions.status('capcut', ctx.sender).loggedIn, false);
  await plugin.run({ ...ctx, text: 'recreate' });
  assert.match(textOf(sent), /Cooldown buat akun CapCut/);
});

test('plugin: login cookie grup ditolak tanpa echo cookie', async () => {
  _resetCapcutForTest();
  const { ctx, sent } = mockCtx({
    premium: true, isGroup: true, text: 'login cookie sessionid=sess-sangat-rahasia',
  });
  await plugin.run(ctx);
  assert.match(textOf(sent), /chat pribadi/);
  assert.ok(!textOf(sent).includes('sess-sangat-rahasia'));
});

test('plugin: antrean partner mendahului premium, owner bypass', async () => {
  _resetCapcutForTest();
  const order = [];
  let releaseFirst;
  const gate = new Promise((resolve) => { releaseFirst = resolve; });
  let count = 0;
  const deps = {
    uploadMedia: async () => 'https://files.example/foto.jpg',
    api: {
      capcutDetail: async () => detailFree,
      capcutRender: async (cookies, cfg) => {
        count += 1;
        order.push(cfg.templateId + ':' + count);
        if (count === 1) await gate;
        const path = join(tmp(), 'out.mp4');
        writeFileSync(path, Buffer.from([1]));
        return { video: { path, size: 1, cleanup: () => {} }, taskId: 't', fileId: 'f' };
      },
    },
  };
  const config = { capcut: { maxConcurrentRenders: 1, sessionTimeoutMs: 60_000 } };
  const mk = async (id, opts = {}) => {
    const m = mockCtx({ userId: id, deps, config, text: `render ${TID}`, ...opts });
    seedAccount(m.ctx, id);
    await plugin.run(m.ctx);
    await plugin.onMessage({ ...m.ctx, text: '', event: { message: { imageMessage: {} } } });
    return m;
  };
  const prem1 = await mk('628001@s.whatsapp.net', { premium: true });
  await plugin.onMessage({ ...prem1.ctx, text: 'gas', event: { message: { conversation: 'gas' } } });
  const prem2 = await mk('628002@s.whatsapp.net', { premium: true });
  await plugin.onMessage({ ...prem2.ctx, text: 'gas', event: { message: { conversation: 'gas' } } });
  const partner = await mk('628003@s.whatsapp.net', { partner: true });
  await plugin.onMessage({ ...partner.ctx, text: 'gas', event: { message: { conversation: 'gas' } } });
  assert.deepEqual(
    _capcutStateForTest().renderQueue.map((s) => s.userId),
    ['628003@s.whatsapp.net', '628002@s.whatsapp.net']);
  assert.equal(partner.users.get('628003@s.whatsapp.net').limit, 10, 'partner bebas limit');
  releaseFirst();
  await whenCapcutIdle();
  assert.equal(count, 3);
});

test('plugin: recovery collecting/queued/rendering taskId + refund foto lokal', async () => {
  _resetCapcutForTest();
  const deps = {
    recoveryQueueDelayMs: 1,
    api: {
      capcutRender: async (cookies, cfg) => {
        const path = join(tmp(), 'out.mp4');
        writeFileSync(path, Buffer.from([1]));
        return { video: { path, size: 1, cleanup: () => {} }, taskId: cfg.resumeTaskId || 't2', fileId: 'f' };
      },
    },
  };
  const { ctx, sent, users } = mockCtx({ premium: true, deps });
  seedAccount(ctx);
  const payload = (phase, over = {}) => ({
    phase, templateId: TID, title: 'JJ Foto Viral',
    detail: { ...detailFree, creator: 'Kreator' },
    photoUrls: ['https://files.example/foto.jpg'], photoLocal: 0,
    photoMode: 'normal', taskId: null, chat: ctx.jid, sender: ctx.sender,
    tier: 'premium', queuedAt: Date.now(), limitReserved: 3, prefix: '.', ...over,
  });
  // collecting lanjut
  ctx.jobs.create({
    type: 'capcut-render', chatJid: ctx.jid, sender: ctx.sender,
    payload: payload('collecting'), limitReserved: 3,
  });
  assert.equal(await recoverCapcutJobs(ctx), 1);
  assert.match(textOf(sent), /dilanjutkan/);
  await plugin.run({ ...ctx, text: 'batal' });
  assert.equal(users.get(ctx.sender).limit, 13, 'refund recovery collecting');
  // rendering taskId resume
  _resetCapcutForTest();
  ctx.jobs.create({
    type: 'capcut-render', chatJid: ctx.jid, sender: ctx.sender,
    payload: payload('rendering', { taskId: 'task-lama', photoUrls: [] }),
    limitReserved: 3,
  });
  assert.equal(await recoverCapcutJobs(ctx), 1);
  await whenCapcutIdle();
  assert.ok(sent.some((s) => s.content?.media?.type === 'video'));
  // foto lokal belum upload -> batal + refund
  _resetCapcutForTest();
  const before = users.get(ctx.sender).limit;
  ctx.jobs.create({
    type: 'capcut-render', chatJid: ctx.jid, sender: ctx.sender,
    payload: payload('collecting', { photoUrls: [null], photoLocal: 1 }),
    limitReserved: 3,
  });
  assert.equal(await recoverCapcutJobs(ctx), 0);
  assert.equal(users.get(ctx.sender).limit, before + 3);
  assert.match(textOf(sent), /belum sempat ter-upload/);
});

test('tviral CapCut: match kuat non-Pro tombol render, lemah/Pro fallback', async () => {
  const detail = {
    id: '532', title: 'JJ Foto Viral', app: 'capcut', slots: 2,
    durationS: 15, ratio: '9:16', cover: 'https://templateviral.web.id/api/t/532/cover',
    editorUrl: 'https://templateviral.web.id/id/t/532', related: [],
  };
  const strong = pickTvCapcutMatch(detail, [{
    id: TID, title: 'JJ Foto Viral', durationMs: 15000, width: 1080, height: 1920,
  }]);
  assert.equal(strong.strong, true);
  const weak = pickTvCapcutMatch(detail, [{ id: TID, title: 'Foto Lain Sekali' }]);
  assert.equal(weak.strong, false);

  const mkTviral = (results) => {
    const sent = [];
    const ctx = {
      client: { message: { send: async (jid, content) => { sent.push(content); return {}; } } },
      jid: '628222@s.whatsapp.net', prefix: '.', text: 'render 532', command: 'tviral',
      net: {
        fetchText: async () => '<html><h1>JJ Foto Viral</h1>'
          + '<p>Pakai template CapCut ini (2 foto, 15 detik, 9:16)</p>'
          + '<div class="tv-entry"></div></html>',
        spool: async () => { throw new Error('tidak dipakai'); },
      },
      ui: {
        sendCard: async (client, jid, opts) => { sent.push(opts); return {}; },
        sendButtons: async (client, jid, opts) => { sent.push(opts); return {}; },
        sendList: async (client, jid, opts) => { sent.push(opts); return {}; },
        sendMedia: async () => ({}),
      },
      host: { tviralDeps: { capcutSearch: async () => ({ results }) } },
    };
    return { ctx, sent };
  };
  const ok = mkTviral([{ id: TID, title: 'JJ Foto Viral', free: true, durationMs: 15000, width: 1080, height: 1920 }]);
  await tviralPlugin.run(ok.ctx);
  assert.match(JSON.stringify(ok.sent), new RegExp(`\\.capcut render ${TID}`));
  const proOnly = mkTviral([{ id: TID, title: 'JJ Foto Viral', free: false, premium: true }]);
  await tviralPlugin.run(proOnly.ctx);
  assert.ok(!JSON.stringify(proOnly.sent).includes(`.capcut render ${TID}`));
  assert.match(JSON.stringify(proOnly.sent), /capcut cari/);
});

// Reproduksi live 2026-12-29: sesi "BILA KAU RINDU TATAP" menampilkan
// slot 1/1, gas -> render menolak "0 slot foto yang bisa diganti".
// Penyebab: plugin memaksa slot minimal 1 (detail 0/null jadi 1) dan
// parser detail vs render beda fallback. Sekarang satu parser.
const itemWithDraft = (draft) => ccWebItem({
  draft_parse_info: {
    TotalDraft: { Draft: JSON.stringify(draft) },
    FileInfo: JSON.stringify([{ Path: 'video/old1.jpg', Storage: { Uri: 'tos://asset1', Encryption: { SourceMd5: 'md5template' } } }]),
  },
});
const draftOf = (videos, mutable) => ({
  id: 'draft-1', canvas_config: { width: 1080, height: 1920 },
  materials: { videos, texts: [] },
  ...(mutable ? { mutable_config: { mutable_materials: mutable } } : {}),
  tracks: [],
});
const detailNet = (item) => mockNet((url) => {
  if (url.includes('/template-detail/')) return htmlRes(detailHtml({ title: 'BILA KAU RINDU TATAP' }));
  if (url.includes('multi_get_templates')) return signed({ templates: [item] });
  return null;
});

test('slot: satu parser detail/render untuk bentuk metadata menyimpang', async () => {
  // Mutable hanya material video (foto diam ditandai video): slot
  // mutable = bisa diganti, hitung 1 slot foto, bukan 0.
  const videoOnly = await capcutDetail(detailNet(itemWithDraft(draftOf(
    [{ id: 'v1', type: 'video', path: 'video/clip.mp4' }], [{ id: 'v1' }]))), TID);
  assert.equal(videoOnly.photoSlots, 1);
  assert.equal(videoOnly.videoSlots, 0);
  // Type bukan photo tapi berkas gambar.
  const stillImage = await capcutDetail(detailNet(itemWithDraft(draftOf(
    [{ id: 'v1', type: 'video', path: 'video/foto.jpg' }], [{ id: 'v1' }]))), TID);
  assert.equal(stillImage.photoSlots, 1);
  // Id mutable basi tidak cocok, draft punya material foto.
  const staleId = await capcutDetail(detailNet(itemWithDraft(draftOf(
    [{ id: 'v1', type: 'photo', path: 'old1.jpg' }], [{ id: 'id-basi' }]))), TID);
  assert.equal(staleId.photoSlots, 1);
  // Tanpa mutable dan hanya material video: pasti 0, bukan null/1.
  const noSlot = await capcutDetail(detailNet(itemWithDraft(draftOf(
    [{ id: 'v1', type: 'video', path: 'video/clip.mp4' }], null))), TID);
  assert.equal(noSlot.photoSlots, 0);
  assert.equal(capcutPhotoSlots(noSlot), 0, 'slot 0 tidak dipaksa jadi 1');
  assert.match(formatCapcutDetail(noSlot, '.'), /tidak punya slot foto yang bisa diganti/);
  assert.ok(!formatCapcutDetail(noSlot, '.').includes('capcut render'));
  // Draft tidak terbaca: tidak diketahui (null), bukan karangan.
  const unknown = await capcutDetail(detailNet(ccWebItem({ draft_parse_info: undefined })), TID);
  assert.equal(unknown.photoSlots, null);
  assert.equal(capcutPhotoSlots(unknown), null);
  assert.match(formatCapcutDetail(unknown, '.'), /Slot foto: \*belum diketahui\*/);
  // Verifikasi plane render memakai parser yang sama.
  const verified = await capcutTemplateSlots(
    detailNet(itemWithDraft(draftOf([{ id: 'v1', type: 'video', path: 'video/clip.mp4' }], [{ id: 'v1' }]))),
    SESSION, TID);
  assert.equal(verified.photoSlots, 1);
  assert.equal(verified.free, true);
});

test('render: slot mutable bertipe video bisa dipasangi foto; 0 slot ditolak sebelum upload', async () => {
  const net = renderNet({
    item: itemWithDraft(draftOf(
      [{ id: 'v1', type: 'video', path: 'video/clip.mp4' }], [{ id: 'v1', cover_path: 'video/clip.mp4' }])),
  });
  const result = await capcutRender(net, SESSION, {
    templateId: TID,
    images: [{ buffer: JPEG, filename: 'foto-1.jpg' }],
    workspaceId: 'ws1', spaceId: 'sp1', pollIntervalMs: 1, pollTimeoutMs: 5000,
  });
  assert.equal(result.taskId, 'task-1');
  result.video.cleanup();
  const saveCall = net.calls.find((c) => c.url.includes('video_draft/save'));
  const savedDraft = JSON.parse(JSON.parse(saveCall.opts.body).template_data);
  assert.equal(savedDraft.materials.videos[0].type, 'photo', 'material slot jadi foto user');
  assert.match(savedDraft.materials.videos[0].path, /foto-1\.jpg/);

  const zeroNet = renderNet({
    item: itemWithDraft(draftOf([{ id: 'v1', type: 'video', path: 'video/clip.mp4' }], null)),
  });
  await assert.rejects(capcutRender(zeroNet, SESSION, {
    templateId: TID,
    images: [{ buffer: JPEG, filename: 'foto-1.jpg' }],
    workspaceId: 'ws1', spaceId: 'sp1', pollIntervalMs: 1,
  }), /tidak punya slot foto yang bisa diganti/);
  assert.ok(!zeroNet.calls.some((c) => c.url.includes('prepare_upload_cloud')),
    'ditolak sebelum upload foto apa pun');
});

test('plugin: slot 0/tidak pasti ditolak sebelum kumpul foto + refund; terverifikasi 1 jalan', async () => {
  // Detail pasti 0: tidak ada sesi, limit utuh.
  _resetCapcutForTest();
  const zero = mockCtx({
    premium: true,
    deps: { api: { capcutDetail: async () => ({ ...detailFree, title: 'BILA KAU RINDU TATAP', photoSlots: 0 }) } },
    text: `render ${TID}`,
  });
  seedAccount(zero.ctx);
  await plugin.run(zero.ctx);
  assert.match(textOf(zero.sent), /tidak punya slot foto yang bisa diganti/);
  assert.equal(zero.users.get(zero.ctx.sender).limit, 10);
  assert.equal(_capcutStateForTest().sessions.size, 0);

  // Detail tidak tahu slot, verifikasi plane render bilang 0.
  _resetCapcutForTest();
  const unknownZero = mockCtx({
    premium: true,
    deps: {
      api: {
        capcutDetail: async () => ({ ...detailFree, photoSlots: null, free: null, premium: null }),
        capcutTemplateSlots: async () => ({ id: TID, photoSlots: 0, videoSlots: 1, textSlots: 0, free: true, premium: false }),
      },
    },
    text: `render ${TID}`,
  });
  seedAccount(unknownZero.ctx);
  await plugin.run(unknownZero.ctx);
  assert.match(textOf(unknownZero.sent), /tidak punya slot foto yang bisa diganti/);
  assert.equal(unknownZero.users.get(unknownZero.ctx.sender).limit, 10);
  assert.equal(_capcutStateForTest().sessions.size, 0);

  // Detail tidak tahu slot, verifikasi bilang 1: sesi jalan 0/1.
  _resetCapcutForTest();
  const unknownOne = mockCtx({
    premium: true,
    deps: {
      api: {
        capcutDetail: async () => ({ ...detailFree, photoSlots: null, free: null, premium: null }),
        capcutTemplateSlots: async () => ({ id: TID, photoSlots: 1, videoSlots: 0, textSlots: 0, free: true, premium: false }),
      },
    },
    text: `render ${TID}`,
  });
  seedAccount(unknownOne.ctx);
  await plugin.run(unknownOne.ctx);
  assert.match(textOf(unknownOne.sent), /0\/1 terpasang/);
  assert.equal(unknownOne.users.get(unknownOne.ctx.sender).limit, 7);
  assert.equal(_capcutStateForTest().sessions.size, 1);
  await plugin.run({ ...unknownOne.ctx, text: 'batal' });
  assert.equal(unknownOne.users.get(unknownOne.ctx.sender).limit, 10);
});

test('audiosticker: payload unknown field26 + isAnimated + attempts RTXZY', () => {
  assert.deepEqual(AUDIO_STICKER_ATTEMPTS, [
    { fps: 10, q: 50 }, { fps: 8, q: 35 }, { fps: 6, q: 25 },
  ]);
  const unknown = encodeStickerAudioUnknown({
    url: 'https://mmg.example/a', directPath: '/a',
    mimetype: 'audio/ogg; codecs=opus',
    mediaKey: new Uint8Array(32), fileSha256: new Uint8Array(32),
    fileEncSha256: new Uint8Array(32), fileLength: 123, mediaKeyTimestamp: 99,
  }, { seconds: 10 });
  // field 26 length-delimited: tag varint 0xd2 0x01
  assert.equal(unknown[0], 0xd2);
  assert.equal(unknown[1], 0x01);
  const msg = mediaMessage({
    type: 'sticker', media: '/tmp/x.webp', mimetype: 'image/webp',
    width: 512, height: 512, isAnimated: true, stickerAudioUnknown: unknown,
  });
  assert.equal(msg.isAnimated, true);
  assert.equal(msg.$unknowns[0], unknown);
  // WebP animasi VP8X flag animasi terbaca
  const vp8x = Buffer.alloc(30);
  vp8x.write('RIFF', 0, 'latin1'); vp8x.write('WEBP', 8, 'latin1');
  vp8x.write('VP8X', 12, 'latin1'); vp8x[20] = 2;
  vp8x.writeUIntLE(511, 24, 3); vp8x.writeUIntLE(511, 27, 3);
  assert.deepEqual(inspectWebp(vp8x), { width: 512, height: 512, animated: true });
});
