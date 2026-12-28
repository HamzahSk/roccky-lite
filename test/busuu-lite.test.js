// Tes offline .busuu lite: validasi cookie, parser dashboard/lesson dari
// fixture bentuk payload sumber (test/busuu.test.js roccky_bot, disanitasi),
// grading, payload submit via mock net (TIDAK ada jaringan/akun asli),
// tabrakan/timeout sesi learn, dan alur plugin dengan api mock.
// Jalankan: bun test test/busuu-lite.test.js
import { describe, expect, test, beforeEach } from 'bun:test';
import {
  BusuuError, validateBusuuCookie, parseBusuuCookieInput, busuuMediaUrl,
  busuuMe, busuuDashboard, busuuNextLesson, normalizeBusuuExercise,
  normalizeBusuuAnswer, gradeBusuuAnswer, busuuSubmitExercise,
  busuuSubmitFinished, buildBusuuExerciseEvents,
} from '../lib/net/scrapers/busuu.js';
import {
  startLearnSession, getLearnSession, endLearnSession, clearLearnSessions,
} from '../lib/core/learn-shared.js';
import { createBusuuPlugin } from '../plugins/explore/busuu.js';

const COOKIE = 'session=FAKE-COOKIE; other=FAKE-2';

// Mock ctx.net: catat request, balas dari route map path -> body/status.
// fetchBytes meniru transport lite (throw "HTTP <status> dari <host>").
function mockNet(routes) {
  const calls = [];
  return {
    calls,
    async fetchBytes(url, opts = {}) {
      const parsed = new URL(url);
      calls.push({
        url, host: parsed.hostname, path: parsed.pathname,
        method: opts.method || 'GET', headers: opts.headers || {},
        body: opts.body ? JSON.parse(opts.body) : null,
        maxBytes: opts.maxBytes,
      });
      const route = routes[parsed.pathname]
        ?? Object.entries(routes).find(([key]) => key.endsWith('*')
          && parsed.pathname.startsWith(key.slice(0, -1)))?.[1];
      if (!route) throw new Error(`HTTP 404 dari ${parsed.hostname}`);
      const { status = 200, body = null, finalUrl } = typeof route === 'function'
        ? route(parsed) : route;
      if (status >= 400) throw new Error(`HTTP ${status} dari ${parsed.hostname}`);
      return {
        bytes: body === null ? Buffer.alloc(0) : Buffer.from(JSON.stringify(body)),
        contentType: 'application/json', status, url: finalUrl || url,
      };
    },
  };
}

const meBody = {
  data: {
    uid: 123, is_premium: true, exercises_done: 750,
    languages: {
      interface: 'id', learning_default: 'en',
      learning: { en: 'A2', es: 'A1' }, spoken: { id: 'native' },
    },
  },
};
const coursesBody = {
  data: {
    translation_map: { str_en: { id: { value: 'Inggris Lengkap' } } },
    overviews: [
      { language: 'en', structure: [{ id: 'course_pack_en_complete', title: 'str_en', premium: false, default: true }] },
      { language: 'es', structure: [{ id: 'course_pack_es_complete', title: 'str_en' }] },
      { language: 'fr', structure: [] },
    ],
  },
};
const progressBody = { progress: { en: { a: { status: 1 }, b: { status: 1 }, c: { status: 0 } } } };
const streakBody = { data: { streak: 5, latest_streak: 12, available_shields: 1 } };
const completedBody = { lessons_completed_today: 2, total_unique_lessons_completed: 189 };

const componentBody = {
  id: 'unit_1', type: 'grammar', points: 5,
  content: { title: 'str_unit' },
  translation_map: {
    str_unit: { id: { value: 'Unit Satu' } },
    str_phrase: { id: { value: "the [k]doctor's[/k]" } },
    str_a: { id: { value: "the doctor's" }, en: { audio: 'https://cdn.busuu.com/audio/a.mp3' } },
    str_b: { id: { value: "the dentist's" } },
    str_sentence: { id: { value: 'Mix the ingredients carefully' } },
  },
  entity_map: {
    entity_a: {
      phrase: 'str_a',
      image_urls: { M: 'https://cdn.busuu.com/img/a.jpg' },
      video_urls: { mp4: { M: 'https://cdn.busuu.com/video/a.mp4' } },
    },
    entity_b: { phrase: 'str_b' },
    entity_sentence: { phrase: 'str_sentence' },
  },
  structure: [{
    id: 'activity_1', type: 'mixed',
    structure: [
      { id: 'ex_1', type: 'tip', content: { tip: 'str_unit' } },
      {
        id: 'ex_2', type: '26a_img',
        content: { sentence: { phrase: 'str_phrase' }, options: ['entity_a', 'entity_b'], solution: 'entity_a' },
      },
      { id: 'ex_3', type: '23i', content: { sentence: { phrase: 'str_a' }, answer: false } },
      { id: 'ex_4', type: 'fill-gap-typing', content: { sentence: { phrase: "parents[k]'[/k] attic" } } },
      { id: 'ex_5', type: 'listenRepeat', content: {} },
      { id: 'ex_6', type: '24', content: { sentence: 'entity_sentence' } },
    ],
  }],
};

describe('validasi cookie Busuu', () => {
  test('header ternormalisasi: prefix Cookie:, duplikat terakhir menang, koma boleh', () => {
    expect(validateBusuuCookie('Cookie: a=1; b=abc,def; a=2;'))
      .toBe('a=2; b=abc,def');
    expect(validateBusuuCookie('tokenpolos1234567890')).toBe('tokenpolos1234567890');
  });

  test('tolak injeksi header, pasangan rusak, token pendek, kosong', () => {
    for (const bad of ['a=1\r\nInjected: x', 'a', 'a=; b=2', '=1', '', 'pendek', 'a=1 2']) {
      expect(() => validateBusuuCookie(bad)).toThrow(BusuuError);
    }
    try { validateBusuuCookie('a=1\r\nInjected: x'); } catch (e) {
      expect(e.code).toBe('INVALID_COOKIE');
      expect(e.message).not.toContain('Injected');
    }
  });

  test('JSON Cookie-Editor/storageState hanya domain busuu', () => {
    expect(parseBusuuCookieInput(JSON.stringify([
      { name: 'a', value: '1', domain: '.busuu.com' },
      { name: 'b', value: '2', domain: '.example.com' },
    ]))).toBe('a=1');
    expect(parseBusuuCookieInput(JSON.stringify({
      cookies: [{ name: 'c', value: '3', domain: 'api.busuu.com' }],
    }))).toBe('c=3');
  });

  test('media hanya https host busuu.com', () => {
    expect(busuuMediaUrl('https://cdn.busuu.com/x.mp4')).toContain('cdn.busuu.com');
    expect(busuuMediaUrl('https://busuu.com.evil.example/x.mp4')).toBeNull();
    expect(busuuMediaUrl('http://cdn.busuu.com/x.mp4')).toBeNull();
    expect(busuuMediaUrl('bukan url')).toBeNull();
  });
});

describe('parser dashboard + lesson (mock net)', () => {
  test('dashboard: profil, kursus dimiliki, progress/streak; cookie hanya ke api.busuu.com', async () => {
    const net = mockNet({
      '/users/me': { body: meBody },
      '/api/courses-overview': { body: coursesBody },
      '/api/v2/progress/en': { body: progressBody },
      '/api/users/progress/streak': { body: streakBody },
      '/progress/users/123/completed-lessons': { body: completedBody },
    });
    const dash = await busuuDashboard(net, COOKIE);
    expect(dash.language).toBe('en');
    expect(dash.me.isPremium).toBe(true);
    expect(dash.me.exercisesDone).toBe(750);
    expect(dash.owned.map((c) => c.language)).toEqual(['en', 'es']);
    expect(dash.owned[0].packs[0].title).toBe('Inggris Lengkap');
    expect(dash.progress).toMatchObject({ completed: 2, entries: 3 });
    expect(dash.progress.streak.streak).toBe(5);
    expect(dash.progress.completedLessons).toEqual({ today: 2, totalUnique: 189 });
    expect(net.calls.length).toBeGreaterThan(0);
    for (const call of net.calls) {
      expect(call.host).toBe('api.busuu.com');
      expect(call.headers.cookie).toBe(COOKIE);
      expect(call.maxBytes).toBe(4 * 1024 * 1024);
    }
  });

  test('sesi kedaluwarsa + redirect keluar origin ditolak tanpa bocor cookie', async () => {
    const expired = mockNet({ '/users/me': { status: 401, body: { error: 'x' } } });
    await expect(busuuMe(expired, COOKIE)).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
    const redirected = mockNet({
      '/users/me': { body: meBody, finalUrl: 'https://evil.example/users/me' },
    });
    await expect(busuuMe(redirected, COOKIE)).rejects.toMatchObject({ code: 'API_ERROR' });
    try { await busuuMe(expired, COOKIE); } catch (e) {
      expect(e.message).not.toContain('FAKE-COOKIE');
    }
  });

  test('normalisasi exercise: info, pilihan+media, benar/salah, typing, susun kata, unsupported', () => {
    const exercises = componentBody.structure[0].structure
      .map((exercise) => normalizeBusuuExercise(exercise, componentBody, 'id'));
    expect(exercises.map((e) => e.kind))
      .toEqual(['info', 'choice', 'choice', 'typing', 'unsupported', 'typing']);
    expect(exercises[1].correctIndex).toBe(0);
    expect(exercises[1].correctText).toBe("the doctor's");
    // Media entity solusi: video + audio (gambar kalah dari video).
    expect(exercises[1].media.map((m) => m.type)).toEqual(['video', 'audio']);
    expect(exercises[2].correctText).toBe('Salah');
    expect(exercises[3].correctText).toBe("'");
    expect([...exercises[5].tokens].sort())
      .toEqual(['Mix', 'carefully', 'ingredients', 'the']);
    expect(exercises[5].tokens.join(' ')).not.toBe(exercises[5].correctText);
    expect(normalizeBusuuAnswer("  The Doctor’s. ")).toBe("the doctor's");
  });

  test('lesson berikutnya melewati unit speaking di level aktif', async () => {
    const pack = {
      data: {
        course_pack: {
          id: 'course_pack_en_complete', title: 'str_unit',
          structure: [
            {
              id: 'level_a1', level: 'a1',
              structure: [{ id: 'objective_a1', content: { title: 'str_unit' }, structure: [{ id: 'unit_a1', type: 'grammar' }] }],
            },
            {
              id: 'level_a2', level: 'a2',
              structure: [
                { id: 'objective_done', content: { title: 'str_unit' }, structure: [{ id: 'unit_done', type: 'grammar' }] },
                { id: 'objective_speak', content: { title: 'str_unit' }, structure: [{ id: 'unit_speak', type: 'speaking' }] },
                { id: 'objective_next', content: { title: 'str_unit' }, structure: [{ id: 'unit_1', type: 'grammar' }] },
              ],
            },
          ],
        },
        translation_map: componentBody.translation_map,
      },
    };
    const net = mockNet({
      '/api/course-pack/course_pack_en_complete': { body: pack },
      '/api/v2/progress/en': {
        body: { progress: { en: { objective_done: { status: 1 }, unit_done: { status: 1 } } } },
      },
      '/api/v2/component/unit_1': { body: componentBody },
    });
    const me = { uid: 123, interfaceLanguage: 'id' };
    const lesson = await busuuNextLesson(net, COOKIE, me, { language: 'en' });
    expect(lesson.objectiveId).toBe('objective_next');
    expect(lesson.packLevelId).toBe('level_a2');
    expect(lesson.unitTitle).toBe('Unit Satu');
    expect(lesson.exerciseCount).toBe(6);
  });
});

describe('grading jawaban', () => {
  const choice = {
    kind: 'choice', correctIndex: 0, correctText: "the doctor's",
    options: [{ text: "the doctor's", entityId: 'entity_a' }, { text: "the dentist's", entityId: 'entity_b' }],
  };
  test('pilihan: nomor, teks, salah, tidak dikenali', () => {
    expect(gradeBusuuAnswer(choice, '1')).toEqual({
      passed: true, inputText: "the doctor's", entityId: 'entity_a',
    });
    expect(gradeBusuuAnswer(choice, "The Dentist's").passed).toBe(false);
    expect(gradeBusuuAnswer(choice, '9').error).toContain('1-2');
    expect(gradeBusuuAnswer(choice, 'entah').error).toBeTruthy();
  });
  test('typing ternormalisasi + info tidak dinilai', () => {
    const typing = { kind: 'typing', correctText: "doctor's" };
    expect(gradeBusuuAnswer(typing, '  Doctor’s. ').passed).toBe(true);
    expect(gradeBusuuAnswer(typing, 'dentist').passed).toBe(false);
    expect(gradeBusuuAnswer(typing, ' ').error).toBeTruthy();
    expect(gradeBusuuAnswer({ kind: 'info' }, 'lanjut'))
      .toEqual({ passed: null, inputText: null, entityId: null });
  });
});

describe('payload submit (mock net mencatat, tanpa jaringan asli)', () => {
  const submitArgs = {
    me: { uid: 123, interfaceLanguage: 'id' }, userUuid: 'uuid-36',
    language: 'en', courseId: 'course_pack_en_complete', packLevelId: 'level_a2',
    objectiveId: 'objective_1', activityId: 'activity_1', activityType: 'mixed',
    exercise: { id: 'ex_2', type: '26a_img', grammarTopicId: null },
    order: 2, sessionId: 'session-uuid', passed: false,
    inputText: "the dentist's", entityId: 'entity_b', startedAt: 1_700_000_000_000,
  };

  test('exercise: viewed -> graded(-1) -> v3 passed:false, cookie hanya header', async () => {
    const net = mockNet({
      '/progress': { status: 204, body: null },
      '/v3/progress': { body: { status: 'success' } },
    });
    const result = await busuuSubmitExercise(net, COOKIE, submitArgs);
    expect(result).toEqual({ submitted: true, gradable: true, passed: false });
    expect(net.calls.map((c) => c.path)).toEqual(['/progress', '/progress', '/v3/progress']);
    expect(net.calls.every((c) => c.method === 'POST' && c.host === 'api.busuu.com')).toBe(true);
    expect(net.calls.every((c) => c.headers.cookie === COOKIE)).toBe(true);
    expect(JSON.stringify(net.calls.map((c) => c.body))).not.toContain('FAKE-COOKIE');
    const [viewed, graded, v3] = net.calls.map((c) => c.body.events[0]);
    expect(viewed).toMatchObject({ verb: 'viewed', score: 0, graded: false, session_order: 2 });
    expect(viewed.params.input_text).toBeNull();
    expect(graded).toMatchObject({ verb: 'graded', score: -1, graded: true });
    expect(graded.params).toMatchObject({ input_text: "the dentist's", entity_id: 'entity_b' });
    expect(v3.learning_item_id).toBe('ex_2');
    expect(v3.learning_item_details).toMatchObject({
      passed: false, gradable: true, objective_id: 'objective_1',
      pack_level_id: 'level_a2', learning_scope_id: 'course_pack_en_complete',
    });
    expect(v3.transaction_id).toMatch(/^[0-9a-f]{32}$/);
    expect(v3.user_id).toBe('uuid-36');
  });

  test('info: tanpa graded, gradable false; builder deterministik', () => {
    const events = buildBusuuExerciseEvents({
      ...submitArgs, passed: null, inputText: null, entityId: null,
      now: 1_700_000_060_000, transactionId: 'a'.repeat(32),
    });
    expect(events.map((e) => e.path)).toEqual(['/progress', '/v3/progress']);
    expect(events[1].payload.events[0].learning_item_details.gradable).toBe(false);
    expect(events[1].payload.events[0].learning_item_details.passed).toBeUndefined();
    expect(events[1].payload.events[0].end_time).toBe(1_700_000_060);
  });

  test('finished: objective/unit/activity berurutan', async () => {
    const net = mockNet({ '/progress': { status: 204, body: null } });
    await busuuSubmitFinished(net, COOKIE, {
      me: { uid: 123, interfaceLanguage: 'id' }, language: 'en',
      objectiveId: 'objective_1', unitId: 'unit_1', unitType: 'grammar',
      activityId: 'activity_1', activityType: 'mixed',
      startedAt: 1_700_000_000_000, totalAttempts: 3, successfulAttempts: 2,
    });
    expect(net.calls.map((c) => c.body.events[0].class))
      .toEqual(['objective', 'unit', 'activity']);
    expect(net.calls.every((c) => c.body.events[0].verb === 'finished'
      && c.body.events[0].passed === true)).toBe(true);
    expect(net.calls[2].body.events[0]).toMatchObject({
      total_attempts: 3, successful_attempts: 2, objective_id: 'objective_1',
    });
  });
});

describe('sesi learn: tabrakan + timeout', () => {
  beforeEach(() => clearLearnSessions());
  test('satu sesi per user, kedaluwarsa dibuang malas', () => {
    const first = { chatJid: 'a', expiresAt: Date.now() + 60_000 };
    expect(startLearnSession('busuu', 'u1', first)).toBeNull();
    expect(startLearnSession('busuu', 'u1', { chatJid: 'b' })).toBe(first);
    expect(getLearnSession('busuu', 'u1')).toBe(first);
    endLearnSession('busuu', 'u1', first);
    expect(getLearnSession('busuu', 'u1')).toBeNull();

    const expired = { chatJid: 'a', expiresAt: Date.now() - 1 };
    expect(startLearnSession('busuu', 'u1', expired)).toBeNull();
    expect(getLearnSession('busuu', 'u1')).toBeNull(); // timeout -> hilang
    expect(startLearnSession('busuu', 'u1', first)).toBeNull(); // bisa mulai lagi
  });
});

// --- alur plugin dengan api mock -------------------------------------------
function fakeCtx({ text = '', isGroup = false, jid, sessions, db, sent, uiCalls, net }) {
  const chat = jid || (isGroup ? '120363000000000000@g.us' : '628111@s.whatsapp.net');
  return {
    client: { message: { send: async (to, content) => { sent.push({ to, content }); } } },
    jid: chat,
    sender: '628111@s.whatsapp.net',
    senderAlt: '',
    isGroup,
    isOwner: false,
    state: { get: () => null, set: () => {}, del: () => {} },
    db,
    sessions,
    events: {},
    ui: {
      sendButtons: async (client, to, opts) => { uiCalls.push({ kind: 'buttons', to, ...opts }); },
      sendList: async (client, to, opts) => { uiCalls.push({ kind: 'list', to, ...opts }); },
      sendCard: async (client, to, opts) => { uiCalls.push({ kind: 'card', to, ...opts }); },
      sendMedia: async (client, to, opts) => { uiCalls.push({ kind: 'media', to, ...opts }); },
      sendProgress: async () => ({ update: async () => {}, done: async () => {} }),
    },
    net: net || { spool: async () => ({ path: '/tmp/spool', contentType: '', cleanup: () => {} }) },
    config: { mediaMaxBytes: 16 * 1024 * 1024 },
    fmt: {},
    prefix: '.',
    registry: {},
    command: 'busuu',
    text,
  };
}

function fakeSessions() {
  const map = new Map();
  return {
    map, configured: true,
    assertConfigured: () => {},
    get: (service, userId) => map.get(`${service}:${userId}`) ?? null,
    set: (service, userId, value) => { map.set(`${service}:${userId}`, value); return { loggedIn: true, since: 1 }; },
    del: (service, userId) => map.delete(`${service}:${userId}`),
    status: (service, userId) => ({
      loggedIn: map.has(`${service}:${userId}`), since: map.has(`${service}:${userId}`) ? 1 : null,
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

const lessonFixture = (exercises) => ({
  language: 'en', courseId: 'course_pack_en_complete', level: 'a2',
  packLevelId: 'level_a2', objectiveId: 'objective_1', objectiveTitle: 'Places',
  unitId: 'unit_1', unitType: 'grammar', points: 5,
  exerciseCount: exercises.length,
  activities: [{ id: 'activity_1', type: 'mixed', exercises }],
});

describe('alur plugin .busuu (api mock)', () => {
  beforeEach(() => clearLearnSessions());

  test('login hanya chat pribadi; dashboard tombol; learn jawab tombol+ketik submit lalu selesai', async () => {
    const submitted = [];
    let finished = null;
    const plugin = createBusuuPlugin({
      api: {
        busuuMe: async () => ({
          uid: 123, interfaceLanguage: 'id', learningDefault: 'en',
          isPremium: false, exercisesDone: 24,
        }),
        busuuUserUuid: async () => 'uuid-36',
        busuuDashboard: async () => ({
          me: { isPremium: false }, language: 'en',
          owned: [{ language: 'en' }],
          progress: {
            completed: 2, entries: 3,
            streak: { streak: 5 }, completedLessons: { today: 1, totalUnique: 9 },
          },
        }),
        busuuNextLesson: async () => lessonFixture([
          { id: 'ex_1', type: 'tip', kind: 'info', prompt: 'Materi', media: [] },
          { id: 'ex_x', type: 'matchUpEntity', kind: 'unsupported', prompt: '', media: [] },
          {
            id: 'ex_2', type: '26a_img', kind: 'choice', prompt: 'Pilih:', media: [],
            options: [{ text: "the doctor's" }, { text: "the dentist's" }],
            correctIndex: 0, correctText: "the doctor's",
          },
          { id: 'ex_3', type: '27a', kind: 'typing', prompt: 'Ketik:', correctText: "doctor's", media: [] },
        ]),
        busuuSubmitExercise: async (net, cookie, payload) => { submitted.push(payload); },
        busuuSubmitFinished: async (net, cookie, payload) => { finished = payload; },
        busuuProgress: async () => ({
          completed: 750, entries: 750,
          completedLessons: { today: 1, totalUnique: 189 },
        }),
        busuuSessionId: () => 'session-uuid',
      },
    });
    const sessions = fakeSessions();
    const db = fakeDb(5);
    const sent = [];
    const uiCalls = [];
    const ctx = (text, extra = {}) => fakeCtx({ text, sessions, db, sent, uiCalls, ...extra });
    const texts = () => [
      ...sent.map((s) => String(s.content)),
      ...uiCalls.map((c) => c.text || c.body || c.caption || ''),
    ].join('\n');

    // Login di grup ditolak, cookie tidak tersimpan.
    await plugin.run(ctx('login session=FAKE-COOKIE', { isGroup: true }));
    expect(sessions.map.size).toBe(0);
    expect(texts()).toContain('chat pribadi');

    // Login pribadi: verifikasi + simpan ternormalisasi, tombol Learn.
    await plugin.run(ctx('login Cookie: session=FAKE-COOKIE; other=FAKE-2'));
    expect(sessions.get('busuu', '628111@s.whatsapp.net'))
      .toBe('session=FAKE-COOKIE; other=FAKE-2');
    expect(uiCalls.at(-1).buttons.map((b) => b.id)).toContain('.busuu learn');

    // Dashboard kena 1 limit.
    await plugin.run(ctx(''));
    expect(texts()).toContain('Dashboard Busuu');
    expect(db._users.get('628111@s.whatsapp.net').limit).toBe(4);

    // Learn kena 1 limit lagi; soal info (1/3, unsupported tidak dihitung).
    await plugin.run(ctx('learn'));
    expect(texts()).toContain('(1/3)');
    expect(db._users.get('628111@s.whatsapp.net').limit).toBe(3);

    // Learn kedua saat sesi aktif: ditolak tanpa charge tambahan.
    await plugin.run(ctx('learn'));
    expect(texts()).toContain('masih aktif');
    expect(db._users.get('628111@s.whatsapp.net').limit).toBe(3);

    // Tap tombol = command jawab; info lanjut, pilihan salah disubmit apa adanya.
    await plugin.run(ctx('jawab lanjut'));
    expect(submitted.at(-1)).toMatchObject({ passed: null });
    expect(texts()).toContain('(2/3)');
    await plugin.run(ctx('jawab 2'));
    expect(submitted.at(-1)).toMatchObject({ passed: false, inputText: "the dentist's" });
    expect(texts()).toContain('Kurang tepat');

    // Hook: command/tap berprefix diabaikan, jawaban ketik diterima.
    const before = submitted.length;
    await plugin.onMessage({ ...ctx(''), text: '.busuu jawab lanjut' });
    await plugin.onMessage({ ...ctx(''), text: '.menu' });
    expect(submitted.length).toBe(before);
    await plugin.onMessage({ ...ctx(''), text: "doctor's" });
    expect(submitted.at(-1)).toMatchObject({ passed: true, inputText: "doctor's" });
    expect(finished).toMatchObject({ totalAttempts: 2, successfulAttempts: 1 });
    expect(texts()).toContain('Lesson selesai');
    expect(texts()).toContain('750/750');
    expect(texts()).toContain('dilewati 1');
    expect(getLearnSession('busuu', '628111@s.whatsapp.net')).toBeNull();

    // Logout menghapus sesi.
    await plugin.run(ctx('logout'));
    expect(sessions.map.size).toBe(0);
    expect(texts()).toContain('sudah dihapus');
  });

  test('media soal: audio VN terpisah, gambar header card, video transcode + tombol menyusul, gagal transcode dicatat', async () => {
    const makePlugin = (exercises, convertVideo) => createBusuuPlugin({
      convertVideo,
      api: {
        busuuMe: async () => ({ uid: 1, interfaceLanguage: 'id', learningDefault: 'en' }),
        busuuUserUuid: async () => 'uuid-36',
        busuuNextLesson: async () => lessonFixture(exercises),
        busuuSubmitExercise: async () => {},
        busuuSubmitFinished: async () => {},
        busuuProgress: async () => ({ completed: 1, entries: 2, completedLessons: null }),
        busuuSessionId: () => 'session-uuid',
      },
    });
    const runLearn = async (plugin) => {
      clearLearnSessions();
      const sessions = fakeSessions();
      sessions.set('busuu', '628111@s.whatsapp.net', COOKIE);
      const sent = [];
      const uiCalls = [];
      const net = {
        spool: async (url) => ({
          path: `/tmp/${url.split('/').pop()}`,
          contentType: url.endsWith('.mp3') ? 'audio/mpeg' : 'video/mp4',
          cleanup: () => {},
        }),
      };
      const ctx = fakeCtx({ text: 'learn', sessions, db: fakeDb(5), sent, uiCalls, net });
      await plugin.run(ctx);
      return { sent, uiCalls };
    };

    // Audio + gambar: VN terpisah dulu, soal jadi card header gambar.
    const img = await runLearn(makePlugin([{
      id: 'ex_1', type: 'tip', kind: 'info', prompt: 'Materi',
      media: [
        { type: 'audio', url: 'https://cdn.busuu.com/a.mp3' },
        { type: 'image', url: 'https://cdn.busuu.com/i.jpg' },
      ],
    }]));
    expect(img.uiCalls.find((c) => c.kind === 'media')).toMatchObject({ type: 'vn' });
    const card = img.uiCalls.find((c) => c.kind === 'card');
    expect(card.thumbnailUrl).toBe('https://cdn.busuu.com/i.jpg');
    expect(card.buttons.map((b) => b.id)).toContain('.busuu jawab lanjut');

    // Video: hasil transcode dikirim caption soal, tombol pesan menyusul.
    const vid = await runLearn(makePlugin([{
      id: 'ex_1', type: 'comprehension_video', kind: 'info', prompt: 'Episode 7',
      media: [{ type: 'video', url: 'https://cdn.busuu.com/v.mp4' }],
    }], async () => ({ path: '/tmp/converted.mp4', seconds: 42, cleanup: () => {} })));
    const videoSend = vid.uiCalls.find((c) => c.kind === 'media' && c.type === 'video');
    expect(videoSend).toMatchObject({ media: '/tmp/converted.mp4', seconds: 42 });
    expect(videoSend.caption).toContain('Episode 7');
    expect(vid.uiCalls.at(-1).buttons.map((b) => b.id)).toContain('.busuu jawab lanjut');

    // Transcode gagal: video dilewati + catatan, soal tetap tampil.
    const failed = await runLearn(makePlugin([{
      id: 'ex_1', type: 'comprehension_video', kind: 'info', prompt: 'Episode 7',
      media: [{ type: 'video', url: 'https://cdn.busuu.com/v.mp4' }],
    }], async () => { throw new Error('ffmpeg gagal'); }));
    expect(failed.uiCalls.some((c) => c.kind === 'media' && c.type === 'video')).toBe(false);
    expect(failed.uiCalls.at(-1).text).toContain('Video soal tidak bisa dimuat');
    expect(failed.uiCalls.at(-1).text).toContain('Episode 7');
  });

  test('pilihan >2 jadi list, batal membatalkan, limit kurang ditolak jujur', async () => {
    const plugin = createBusuuPlugin({
      api: {
        busuuMe: async () => ({ uid: 1, interfaceLanguage: 'id', learningDefault: 'en' }),
        busuuUserUuid: async () => 'uuid-36',
        busuuNextLesson: async () => lessonFixture([{
          id: 'ex_1', type: '26a', kind: 'choice', prompt: 'Pilih:', media: [],
          options: [{ text: 'satu' }, { text: 'dua' }, { text: 'tiga' }, { text: 'empat' }],
          correctIndex: 2, correctText: 'tiga',
        }]),
        busuuSubmitExercise: async () => {},
        busuuSessionId: () => 'session-uuid',
      },
    });
    const sessions = fakeSessions();
    sessions.set('busuu', '628111@s.whatsapp.net', COOKIE);
    const sent = [];
    const uiCalls = [];
    const db = fakeDb(5);
    const ctx = (text) => fakeCtx({ text, sessions, db, sent, uiCalls });
    await plugin.run(ctx('learn'));
    const list = uiCalls.find((c) => c.kind === 'list');
    expect(list.sections[0].rows.map((r) => r.id)).toEqual([
      '.busuu jawab 1', '.busuu jawab 2', '.busuu jawab 3', '.busuu jawab 4', '.busuu batal',
    ]);
    await plugin.run(ctx('batal'));
    expect(getLearnSession('busuu', '628111@s.whatsapp.net')).toBeNull();
    expect(sent.map((s) => String(s.content)).join('\n')).toContain('dibatalkan');

    // Saldo limit 0: learn ditolak sebelum fetch lesson.
    const broke = fakeCtx({ text: 'learn', sessions, db: fakeDb(0), sent, uiCalls });
    await plugin.run(broke);
    expect(sent.map((s) => String(s.content)).join('\n')).toContain('butuh 1 limit');
  });
});
