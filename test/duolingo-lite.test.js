// Tes offline .duolingo lite: mock net + fixture tersanitasi pola
// roccky_bot test/duolingo.test.js (tanpa JWT/cookie asli, tanpa
// jaringan). Jalankan: bun test test/duolingo-lite.test.js
import { describe, expect, test, beforeEach } from 'bun:test';
import {
  validateDuolingoCookie, duolingoUserId, normalizeDuolingoProfile,
  normalizeDuolingoChallenge, gradeDuolingoAnswer,
  solveDuolingoChallengePayload, duolingoChallengeNeedsAudio,
  buildDuolingoAiPrompt, parseDuolingoAiAnswer,
  normalizeDuolingoActivePathNode, buildDuolingoPathSessionRequest,
  duolingoPathNodeSupported, formatDuolingoPathNodeLabel,
  getDuolingoProfile, getDuolingoActivePathNode, startDuolingoSession,
  startDuolingoPathSession, submitDuolingoSession,
  loginDuolingoWithPassword, DUOLINGO_PATH_RESPONSE_LIMIT,
  DUOLINGO_PATH_CHALLENGE_TYPES, DUOLINGO_SESSION_FIELDS,
  sanitizeDuolingoErrorBody,
} from '../lib/net/scrapers/duolingo.js';
import { createDuolingoPlugin } from '../plugins/tools/duolingo.js';
import { clearLearnSessions } from '../lib/core/learn-shared.js';

const jwt = (sub) => [
  Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url'),
  Buffer.from(JSON.stringify({ sub })).toString('base64url'),
  'signature',
].join('.');
const COOKIE = `jwt_token=${jwt(123456)}; logged_in=1`;

const profileFixture = {
  id: 123456, username: 'contoh', name: 'Contoh', streak: 58,
  totalXp: 113675, learningLanguage: 'en', fromLanguage: 'tl',
  courses: [
    { id: 'DUOLINGO_EN_TL', title: 'Inggris', learningLanguage: 'en', fromLanguage: 'tl', xp: 8000, crowns: 20 },
    { id: 'DUOLINGO_ES_ID', title: 'Spanyol', learningLanguage: 'es', fromLanguage: 'id', xp: 200, crowns: 2 },
  ],
  achievements: [],
  streakData: { currentStreak: { length: 58 }, longestStreak: { length: 90 } },
  currentCourseId: 'DUOLINGO_EN_TL', creationDate: 1600000000,
  hasPlus: false, lingots: 138, gems: 8707,
};

const pathFixture = (levelOverrides = {}, courseOverrides = {}) => ({
  totalXp: 113822,
  currentCourse: {
    id: 'DUOLINGO_EN_TL', learningLanguage: 'en', fromLanguage: 'tl',
    title: 'Inggris',
    ...courseOverrides,
    pathSectioned: Array.from({ length: 9 }, (_, section) => ({
      units: [{
        levels: section === 0 ? [
          { id: 'selesai-1', state: 'completed', type: 'skill' },
          {
            id: 'level-aktif-1', state: 'active', type: 'skill',
            subtype: 'regular', debugName: 'Languages, Level 0',
            finishedSessions: 3, totalSessions: 5, hasLevelReview: true,
            pathLevelMetadata: {
              skillId: 'skill-1',
              pathLevelClientData: { skillIds: ['skill-1'] },
            },
            ...levelOverrides,
          },
          { id: 'terkunci-1', state: 'locked', type: 'story' },
        ] : [],
      }],
    })),
  },
});

const sessionFixture = () => ({
  id: 'sesi-123',
  challenges: [
    {
      type: 'select', prompt: "Alin dito ang 'the weather'?",
      choices: [
        { text: 'the weather', image: 'https://d35aaqx5ub95lt.cloudfront.net/weather.png' },
        { text: 'the city', image: 'https://evil.example.com/city.png' },
      ],
      correctIndex: 0,
    },
    {
      type: 'match', prompt: 'Pindutin ang magkapares',
      pairs: [
        { learningToken: 'aso', fromToken: 'anjing' },
        { learningToken: 'pusa', fromToken: 'kucing' },
        { learningToken: 'ibon', fromToken: 'burung' },
      ],
    },
    {
      type: 'translate', prompt: 'Ang panahon ay maganda.',
      correctSolutions: ['The weather is nice.'],
      choices: [{ text: 'The' }, { text: 'weather' }, { text: 'is' }, { text: 'nice' }],
    },
    { type: 'speak', prompt: 'Ulitin: maganda', correctSolutions: ['maganda'] },
  ],
});

// Mock ctx.net lite: catat semua request, handler per test.
function mockNet(handler) {
  const calls = [];
  const respond = async (url, opts = {}) => {
    const call = {
      url: String(url), method: opts.method || 'GET',
      headers: opts.headers || {}, maxBytes: opts.maxBytes,
      body: opts.body != null ? JSON.parse(opts.body) : (opts.data ?? null),
    };
    calls.push(call);
    const out = await handler(call);
    if (out?.status >= 400) throw new Error(`HTTP ${out.status} dari ${new URL(url).hostname}`);
    return out;
  };
  const net = {
    calls,
    // requestRaw pola transport lite asli: tidak throw pada HTTP
    // >=400, body error ikut kembali (bounded di transport asli).
    async requestRaw(url, opts = {}) {
      const call = {
        url: String(url), method: opts.method || 'GET',
        headers: opts.headers || {}, maxBytes: opts.maxBytes,
        body: opts.body != null ? JSON.parse(opts.body) : null,
      };
      calls.push(call);
      const out = await handler(call);
      const bytes = Buffer.from(out?.text ?? JSON.stringify(out?.json ?? {}));
      return {
        bytes, buffer: bytes, contentType: 'application/json',
        status: out?.status ?? 200, headers: new Headers(),
      };
    },
    async fetchBytes(url, opts = {}) {
      const out = await respond(url, opts);
      return {
        bytes: Buffer.from(JSON.stringify(out?.json ?? {})),
        contentType: 'application/json', status: out?.status ?? 200,
      };
    },
    async postJson(url, data, opts = {}) {
      const out = await respond(url, { ...opts, method: 'POST', data });
      return {
        text: JSON.stringify(out?.json ?? {}),
        contentType: 'application/json', status: out?.status ?? 200,
      };
    },
    session() {
      return {
        postJson: net.postJson,
        jar: { header: () => net.jarCookie || '' },
      };
    },
  };
  return net;
}

describe('cookie validation toleran', () => {
  test('header lengkap, segmen rusak dibuang, bare JWT/Bearer diterima', () => {
    const messy = `Cookie: g_state={"i_l": 0}; jwt_token=${jwt(7)}; rusak; logged_in=1`;
    const normalized = validateDuolingoCookie(messy);
    expect(normalized).toContain(`jwt_token=${jwt(7)}`);
    expect(normalized).not.toContain('g_state');
    expect(validateDuolingoCookie(jwt(7))).toBe(`jwt_token=${jwt(7)}`);
    expect(validateDuolingoCookie(`Bearer ${jwt(7)}`)).toBe(`jwt_token=${jwt(7)}`);
    expect(duolingoUserId(COOKIE)).toBe('123456');
  });
  test('tanpa jwt_token valid ditolak tanpa echo input', () => {
    expect(() => validateDuolingoCookie('logged_in=1; rahasia=abc')).toThrow(/jwt_token/);
    expect(() => validateDuolingoCookie('jwt_token=bukan-jwt')).toThrow(/tidak valid/);
    expect(() => validateDuolingoCookie('')).toThrow();
  });
});

describe('profil + cap respons', () => {
  test('normalisasi 15 field, streakData fallback', () => {
    const profile = normalizeDuolingoProfile(profileFixture);
    expect(profile.username).toBe('contoh');
    expect(profile.xp).toBe(113675);
    expect(profile.streak).toBe(58);
    expect(profile.longestStreak).toBe(90);
    expect(profile.courses.length).toBe(2);
  });
  test('profil cap 2MiB, path cap khusus 16MiB hanya request path', async () => {
    const net = mockNet((call) => ({
      json: call.url.includes('pathSectioned') ? pathFixture() : profileFixture,
    }));
    await getDuolingoProfile(net, COOKIE);
    const active = await getDuolingoActivePathNode(net, COOKIE);
    expect(net.calls[0].maxBytes).toBe(2 * 1024 * 1024);
    expect(net.calls[1].maxBytes).toBe(DUOLINGO_PATH_RESPONSE_LIMIT);
    expect(DUOLINGO_PATH_RESPONSE_LIMIT).toBe(16 * 1024 * 1024);
    expect(net.calls[1].url).toContain('fields=totalXp,currentCourse{id,learningLanguage,fromLanguage,title,pathSectioned{units{levels{id,state,finishedSessions,totalSessions,debugName,type,subtype,hasLevelReview,pathLevelMetadata,pathLevelClientData}}}}');
    expect(net.calls[1].headers.cookie).toContain('jwt_token=');
    expect(active.node.id).toBe('level-aktif-1');
    // Hanya node aktif disimpan, bukan seluruh path.
    expect(JSON.stringify(active.node).length).toBeLessThan(2048);
  });
  test('respons terlalu besar -> pesan menyebut batas MiB', async () => {
    const net = mockNet(() => { throw new Error('respons melebihi batas ukuran'); });
    await expect(getDuolingoActivePathNode(net, COOKIE))
      .rejects.toThrow(/terlalu besar.*melebihi batas 16 MiB/);
    await expect(getDuolingoProfile(net, COOKIE))
      .rejects.toThrow(/terlalu besar.*melebihi batas 2 MiB/);
  });
});

describe('node aktif pathSectioned + tipe sesi', () => {
  test('deteksi satu node aktif, label, LESSON', () => {
    const { totalXp, node } = normalizeDuolingoActivePathNode(pathFixture());
    expect(totalXp).toBe(113822);
    expect(node.skillId).toBe('skill-1');
    expect(node.finishedSessions).toBe(3);
    expect(formatDuolingoPathNodeLabel(node)).toBe('Languages, Level 0 • sesi 4/5 • Unit 1');
    expect(duolingoPathNodeSupported(node)).toBe(true);
    const body = buildDuolingoPathSessionRequest(node, { fromLanguage: 'tl', learningLanguage: 'en' });
    expect(body.type).toBe('LESSON');
    expect(body.levelSessionIndex).toBe(3);
    // levelIndex = indeks level dalam unit (posisi 1, sesudah level
    // selesai), BUKAN "Level 0" dari debugName.
    expect(node.levelIndex).toBe(1);
    expect(body.levelIndex).toBe(1);
    // SESSION_PAYLOAD duobot persis: 50 tipe, tanpa pathLevelId.
    expect(body.challengeTypes).toEqual(DUOLINGO_PATH_CHALLENGE_TYPES);
    expect(body.challengeTypes.length).toBe(50);
    expect(body.challengeTypes).toContain('speak');
    expect(body.challengeTypes).not.toContain('typeComplete');
    expect(body.pathLevelId).toBeUndefined();
    expect(body.pathLevelSpecifics).toBeUndefined();
    expect(body.zhTw).toBe(false);
    expect(body.isResurrectedShorterLesson).toBe(false);
    // Varian minimal: hanya tipe yang bot bisa nilai.
    const minimal = buildDuolingoPathSessionRequest(node,
      { fromLanguage: 'tl', learningLanguage: 'en' },
      { challengeTypes: ['select', 'match'] });
    expect(minimal.challengeTypes).toEqual(['select', 'match']);
  });
  test('LEVEL_REVIEW sesi terakhir, LEXEME_PRACTICE, UNIT_REVIEW', () => {
    const { node } = normalizeDuolingoActivePathNode(pathFixture());
    const course = { fromLanguage: 'tl', learningLanguage: 'en' };
    expect(buildDuolingoPathSessionRequest({ ...node, finishedSessions: 4 }, course).type)
      .toBe('LEVEL_REVIEW');
    expect(buildDuolingoPathSessionRequest({ ...node, type: 'practice' }, course).type)
      .toBe('LEXEME_PRACTICE');
    expect(buildDuolingoPathSessionRequest({ ...node, type: 'unit_review' }, course).type)
      .toBe('UNIT_REVIEW');
  });
  test('node story/chest/duo_radio/checkpoint tidak ditembak LESSON', () => {
    for (const type of ['story', 'chest', 'duo_radio', 'checkpoint']) {
      const { node } = normalizeDuolingoActivePathNode(pathFixture({ type }));
      expect(duolingoPathNodeSupported(node)).toBe(false);
      expect(buildDuolingoPathSessionRequest(node, { fromLanguage: 'tl', learningLanguage: 'en' }))
        .toBeNull();
    }
    expect(normalizeDuolingoActivePathNode({}).node).toBeNull();
  });
  test('start persis duobot: android dulu (fields+Duodroid), 400 -> www', async () => {
    const { node } = normalizeDuolingoActivePathNode(pathFixture());
    const net = mockNet((call) => (net.calls.length === 1
      ? { status: 400, json: { error: 'bad skillId' } }
      : { json: sessionFixture() }));
    const started = await startDuolingoPathSession(net, COOKIE, node,
      { fromLanguage: 'tl', learningLanguage: 'en' });
    expect(started.host).toBe('www');
    expect(started.requestType).toBe('LESSON');
    expect(started.fallbackPractice).toBe(false);
    // Percobaan 1: android + fields duobot + Duodroid/trace/Bearer, tanpa cookie.
    expect(net.calls[0].url).toBe(
      `https://android-api-cf.duolingo.com/2017-06-30/sessions?fields=${DUOLINGO_SESSION_FIELDS}`);
    expect(net.calls[0].headers['user-agent']).toMatch(/^Duodroid\/5\.84\.3/);
    expect(net.calls[0].headers['x-amzn-trace-id']).toBe('User=123456');
    expect(net.calls[0].headers.authorization).toMatch(/^Bearer /);
    expect(net.calls[0].headers.cookie).toBeUndefined();
    expect(net.calls[0].headers.origin).toBeUndefined();
    expect(net.calls[0].body.levelIndex).toBe(1);
    expect(net.calls[0].body.pathLevelId).toBeUndefined();
    expect(net.calls[0].maxBytes).toBe(2 * 1024 * 1024);
    // Percobaan 2: www cookie, payload yang sama.
    expect(net.calls[1].url).toBe(
      `https://www.duolingo.com/2017-06-30/sessions?fields=${DUOLINGO_SESSION_FIELDS}`);
    expect(net.calls[1].headers.cookie).toContain('jwt_token=');
    expect(net.calls[1].body).toEqual(net.calls[0].body);
  });

  test('semua varian 400: 5 percobaan, error alasan server tersanitasi', async () => {
    const { node } = normalizeDuolingoActivePathNode(pathFixture());
    const net = mockNet(() => ({
      status: 400,
      json: { error: 'invalid levelIndex jwt_token=rahasia123' },
    }));
    let error = null;
    try {
      await startDuolingoPathSession(net, COOKIE, node,
        { fromLanguage: 'tl', learningLanguage: 'en' });
    } catch (e) { error = e; }
    expect(error).not.toBeNull();
    expect(net.calls.length).toBe(5); // exact x2, minimal x2, practice polos
    expect(net.calls.map((c) => c.body.type)).toEqual(
      ['LESSON', 'LESSON', 'LESSON', 'LESSON', 'GLOBAL_PRACTICE']);
    // Minimal = challengeTypes bot, practice polos tanpa fields/skillIds.
    expect(net.calls[2].body.challengeTypes).not.toContain('speak');
    expect(net.calls[4].url).toBe('https://www.duolingo.com/2017-06-30/sessions');
    expect(net.calls[4].body.skillIds).toBeUndefined();
    expect(net.calls[4].body.enableBonusPoints).toBe(true);
    expect(error.message).toContain('LESSON android-api-cf.duolingo.com HTTP 400');
    expect(error.message).toContain('GLOBAL_PRACTICE www.duolingo.com HTTP 400');
    expect(error.message).toContain('invalid levelIndex');
    expect(error.message).not.toContain('rahasia123');
    expect(sanitizeDuolingoErrorBody('x'.repeat(400)).length).toBe(300);
  });

  test('bukan 400 (403 sesi): langsung berhenti, tidak coba varian', async () => {
    const { node } = normalizeDuolingoActivePathNode(pathFixture());
    const net = mockNet(() => ({ status: 403, json: {} }));
    await expect(startDuolingoPathSession(net, COOKIE, node,
      { fromLanguage: 'tl', learningLanguage: 'en' })).rejects.toThrow(/HTTP 403/);
    expect(net.calls.length).toBe(1);
  });

  test('practice polos sukses terakhir: fallbackPractice berlabel', async () => {
    const { node } = normalizeDuolingoActivePathNode(pathFixture());
    const net = mockNet((call) => (call.body.type === 'GLOBAL_PRACTICE'
      ? { json: sessionFixture() }
      : { status: 400, json: { error: 'path ditolak' } }));
    const started = await startDuolingoPathSession(net, COOKIE, node,
      { fromLanguage: 'tl', learningLanguage: 'en' });
    expect(started.fallbackPractice).toBe(true);
    expect(started.requestType).toBe('GLOBAL_PRACTICE');
    expect(net.calls.length).toBe(5);
  });

  // Reproduksi live pagi 2026-12-29: node Personalised Practice,
  // practiceType null, metadata hanya anchorSkillId, skillIds di
  // pathLevelClientData selevel level.
  const practiceFixture = () => pathFixture({
    type: 'practice', debugName: 'Course Practice 43',
    finishedSessions: 0, totalSessions: 1, hasLevelReview: false,
    pathLevelMetadata: { anchorSkillId: 'anchor-1' },
    pathLevelClientData: {
      skillIds: ['s1', 's2', 's3', 's4', 's5', 's6', 's7'],
      practiceType: null,
    },
  });

  test('node practice live: skillIds clientData selevel, practiceType null', () => {
    const { node, course } = normalizeDuolingoActivePathNode(practiceFixture());
    expect(node.skillIds.length).toBe(7);
    expect(node.anchorSkillId).toBe('anchor-1');
    expect(node.practiceType).toBeNull();
    expect(course).toEqual(
      { learningLanguage: 'en', fromLanguage: 'tl', title: 'Inggris' });
    const langs = { fromLanguage: 'tl', learningLanguage: 'en' };
    expect(buildDuolingoPathSessionRequest(node, langs).type).toBe('LEXEME_PRACTICE');
    expect(buildDuolingoPathSessionRequest(node, langs, { variant: 'global-practice' }))
      .toMatchObject({ type: 'GLOBAL_PRACTICE', skillIds: node.skillIds });
    expect(buildDuolingoPathSessionRequest(node, langs, { variant: 'anchor-lesson' }))
      .toMatchObject({ type: 'LESSON', skillId: 'anchor-1', levelIndex: 1 });
  });

  test('tangga node practice: LEXEME 400 -> GLOBAL skillIds jalan', async () => {
    const { node } = normalizeDuolingoActivePathNode(practiceFixture());
    const net = mockNet((call) => (call.body.type === 'GLOBAL_PRACTICE' && call.body.skillIds
      ? { json: sessionFixture() }
      : { status: 400, json: { error: 'practice ditolak' } }));
    const started = await startDuolingoPathSession(net, COOKIE, node,
      { fromLanguage: 'tl', learningLanguage: 'en' });
    expect(started.requestType).toBe('GLOBAL_PRACTICE');
    expect(started.fallbackPractice).toBe(false);
    // 4x LEXEME (exact+minimal, android+www) lalu GLOBAL android.
    expect(net.calls.map((c) => c.body.type)).toEqual([
      'LEXEME_PRACTICE', 'LEXEME_PRACTICE', 'LEXEME_PRACTICE',
      'LEXEME_PRACTICE', 'GLOBAL_PRACTICE',
    ]);
    expect(net.calls[4].url).toStartWith('https://android-api-cf.duolingo.com/');
    expect(net.calls[4].body.skillIds.length).toBe(7);
  });

  test('tangga node practice semua 400: 9 percobaan, error per tipe', async () => {
    const { node } = normalizeDuolingoActivePathNode(practiceFixture());
    const net = mockNet(() => ({ status: 400, json: { error: 'practice ditolak' } }));
    let error = null;
    try {
      await startDuolingoPathSession(net, COOKIE, node,
        { fromLanguage: 'tl', learningLanguage: 'en' });
    } catch (e) { error = e; }
    expect(net.calls.length).toBe(9);
    expect(net.calls.map((c) => c.body.type)).toEqual([
      'LEXEME_PRACTICE', 'LEXEME_PRACTICE', 'LEXEME_PRACTICE', 'LEXEME_PRACTICE',
      'GLOBAL_PRACTICE', 'GLOBAL_PRACTICE', 'LESSON', 'LESSON', 'GLOBAL_PRACTICE',
    ]);
    expect(error.message).toContain('LEXEME_PRACTICE android-api-cf.duolingo.com HTTP 400');
    expect(error.message).toContain('GLOBAL_PRACTICE www.duolingo.com HTTP 400');
    expect(error.message).toContain('LESSON android-api-cf.duolingo.com HTTP 400');
    expect(error.message).toContain('practice ditolak');
  });

  test('pasangan bahasa dari currentCourse (en/id), bukan pilihan lama', () => {
    const { course } = normalizeDuolingoActivePathNode(
      pathFixture({}, { learningLanguage: 'en', fromLanguage: 'id', title: 'Inggris' }));
    expect(course.learningLanguage).toBe('en');
    expect(course.fromLanguage).toBe('id');
    // Profil: kursus aktif dicocokkan pasangan learning+from.
    const profile = normalizeDuolingoProfile({
      username: 'contoh', learningLanguage: 'en', fromLanguage: 'id',
      courses: [
        { id: 'A', learningLanguage: 'en', fromLanguage: 'tl', crowns: 20 },
        { id: 'B', learningLanguage: 'en', fromLanguage: 'id', crowns: 7 },
      ],
    });
    expect(profile.crowns).toBe(7);
    expect(profile.fromLanguage).toBe('id');
  });
});

describe('challenge solver payload + grading', () => {
  const challenges = sessionFixture().challenges
    .map((raw, i) => normalizeDuolingoChallenge(raw, i));
  test('choice/match/typing/unsupported + media host asing dibuang', () => {
    expect(challenges[0].kind).toBe('choice');
    expect(challenges[0].options[1].image).toBeNull();
    expect(challenges[1].kind).toBe('match');
    expect(challenges[2].kind).toBe('typing');
    expect(challenges[3].kind).toBe('unsupported');
  });
  test('solver payload termasuk match; grade match ketik pasangan', () => {
    expect(solveDuolingoChallengePayload(challenges[0]).answerText).toBe('the weather');
    const match = solveDuolingoChallengePayload(challenges[1]);
    expect(match.correct).toBe(true);
    expect(match.answerText).toContain('aso = anjing');
    // Kolom kanan dirotasi: a=kucing b=burung c=anjing -> 1=c, 2=a, 3=b
    expect(gradeDuolingoAnswer(challenges[1], '1=c, 2=a, 3=b').correct).toBe(true);
    expect(gradeDuolingoAnswer(challenges[1], 'aso = anjing, pusa = kucing, ibon = burung').correct).toBe(true);
    expect(gradeDuolingoAnswer(challenges[1], '1=a, 2=b, 3=c').correct).toBe(false);
    expect(gradeDuolingoAnswer(challenges[2], 'the weather is nice').correct).toBe(true);
  });
  test('listening tanpa jawaban payload perlu audio; prompt+parse AI ketat', () => {
    const listen = normalizeDuolingoChallenge(
      { type: 'listenTap', tts: 'https://d1.cloudfront.net/a.mp3', choices: [{ text: 'the' }] },
      0, { allowUnknownAnswer: true });
    expect(duolingoChallengeNeedsAudio(listen)).toBe(true);
    const unknownChoice = normalizeDuolingoChallenge(
      { type: 'select', prompt: 'Pilih', choices: [{ text: 'a' }, { text: 'b' }] },
      0, { allowUnknownAnswer: true });
    expect(solveDuolingoChallengePayload(unknownChoice)).toBeNull();
    expect(buildDuolingoAiPrompt(unknownChoice, {})).toContain('HANYA nomor');
    expect(parseDuolingoAiAnswer(unknownChoice, '2').pickedIndex).toBe(1);
    expect(parseDuolingoAiAnswer(unknownChoice, '1 atau 2')).toBeNull();
    expect(parseDuolingoAiAnswer(unknownChoice, '9')).toBeNull();
    const typing = normalizeDuolingoChallenge(
      { type: 'translate', prompt: 'x', choices: [{ text: 'The' }, { text: 'cat' }] },
      0, { allowUnknownAnswer: true });
    expect(parseDuolingoAiAnswer(typing, 'The cat').answerText).toBe('The cat');
    expect(parseDuolingoAiAnswer(typing, 'The dog')).toBeNull(); // di luar bank kata
  });
});

describe('submit practice/lesson', () => {
  test('practice: sesi utuh tanpa mutasi, heartsLeft 0, bonus false, xpGain', async () => {
    const net = mockNet((call) => (call.method === 'POST'
      ? { json: sessionFixture() } : { json: { xpGain: 25, heartsLeft: 4 } }));
    const session = await startDuolingoSession(net, COOKIE,
      { fromLanguage: 'tl', learningLanguage: 'en' });
    expect(net.calls[0].body.type).toBe('GLOBAL_PRACTICE');
    expect(net.calls[0].body.enableBonusPoints).toBe(false);
    const result = await submitDuolingoSession(net, COOKIE, session, {
      answers: [{ correct: true, answerText: 'the weather' }],
      startedAt: 1700000000000, endedAt: 1700000060000,
    });
    expect(result.xpGained).toBe(25);
    const put = net.calls[1];
    expect(put.method).toBe('PUT');
    expect(put.body.heartsLeft).toBe(0);
    expect(put.body.enableBonusPoints).toBe(false);
    expect(put.body.challenges).toEqual(session.challenges);
  });
  test('lesson: marking duobot + pathLevelId/Specifics, fallback batch', async () => {
    const { node } = normalizeDuolingoActivePathNode(pathFixture());
    const session = { ...sessionFixture(), progressUpdates: [{ x: 1 }] };
    const net = mockNet((call) => (call.url.startsWith('https://www.duolingo.com')
      ? { status: 400 }
      : { json: { responses: [{ body: JSON.stringify({ xpGain: 15, heartsLeft: 5 }) }] } }));
    const result = await submitDuolingoSession(net, COOKIE, session, {
      answers: [
        { correct: true, answerText: 'the weather' },
        { correct: false, answerText: 'salah' },
      ],
      startedAt: 1700000000000, endedAt: 1700000120000,
      pathNode: node, random: () => 0.5,
    });
    expect(result.xpGained).toBe(15);
    expect(result.host).toBe('android');
    const put = net.calls[0].body;
    expect(put.progressUpdates).toBeUndefined();
    expect(put.pathLevelId).toBe('level-aktif-1');
    expect(put.pathLevelSpecifics).toEqual(node.pathLevelMetadata);
    expect(put.enableBonusPoints).toBe(true);
    expect(put.challenges[0].correct).toBe(true);
    expect(put.challenges[0].guess).toBe('the weather');
    expect(put.challenges[1].correct).toBe(false);
    expect(put.challenges[0].timeTaken).toBeGreaterThanOrEqual(800);
    expect(net.calls[1].url).toBe('https://android-api-cf.duolingo.com/2017-06-30/batch');
    expect(net.calls[1].headers.cookie).toBeUndefined();
    expect(net.calls[1].body.requests[0].url)
      .toBe('/2017-06-30/sessions/sesi-123?fields=trackingProperties');
  });
});

describe('login password (mock, tanpa akun asli)', () => {
  test('JWT dari set-cookie jar, password tidak ikut keluar', async () => {
    const net = mockNet((call) => (call.url.includes('/login')
      ? { json: { user_id: 123456 } } : { json: profileFixture }));
    net.jarCookie = `jwt_token=${jwt(123456)}`;
    const result = await loginDuolingoWithPassword(net, 'contoh', 'password-rahasia');
    expect(result.username).toBe('contoh');
    expect(result.cookie).toBe(`jwt_token=${jwt(123456)}`);
    expect(JSON.stringify(result)).not.toContain('password-rahasia');
    expect(net.calls[0].url).toBe('https://www.duolingo.com/2023-05-23/login');
  });
  test('kredensial salah: error jujur, kandidat kedua tidak dicoba', async () => {
    const net = mockNet(() => ({ status: 401 }));
    await expect(loginDuolingoWithPassword(net, 'contoh', 'salah'))
      .rejects.toThrow(/password salah/);
    expect(net.calls.length).toBe(1);
  });
});

// --- Plugin harness ---
function harness(deps = {}) {
  const sent = [];
  const store = new Map();
  const user = { limit: 5 };
  const plugin = createDuolingoPlugin({
    verifyCookie: async () => ({ valid: true, username: 'contoh', profile: normalizeDuolingoProfile(profileFixture) }),
    getProfile: async () => normalizeDuolingoProfile(profileFixture),
    getActiveNode: async () => normalizeDuolingoActivePathNode(pathFixture()),
    startPath: async () => ({ session: sessionFixture(), host: 'www', requestType: 'LESSON' }),
    startPractice: async () => sessionFixture(),
    submit: async () => ({ xpGained: 10, heartsLeft: 5 }),
    sleep: async () => {},
    delayMs: () => 1,
    resolveGateway: () => ({ configured: true }),
    askGateway: async () => '1',
    ...deps,
  });
  const ctx = (text) => ({
    client: { message: { send: async (jid, content) => { sent.push(String(content?.text ?? content)); return {}; } } },
    jid: '628111@s.whatsapp.net', sender: '628111@s.whatsapp.net', senderAlt: '',
    isGroup: false, isOwner: false, prefix: '.', text, command: 'duolingo',
    config: {}, net: {},
    ui: {
      sendButtons: async (client, jid, opts) => { sent.push(opts.text); return {}; },
      sendList: async (client, jid, opts) => { sent.push(opts.text); return {}; },
      sendProgress: async (client, jid, text) => {
        sent.push(text);
        return {
          update: async (t) => { sent.push(t); },
          done: async (t) => { sent.push(t); },
        };
      },
    },
    sessions: {
      configured: true,
      assertConfigured: () => {},
      getJson: (s, u) => store.get(`${s}:${u}`) ?? null,
      setJson: (s, u, v) => { store.set(`${s}:${u}`, v); return { loggedIn: true }; },
      del: (s, u) => store.delete(`${s}:${u}`),
      status: (s, u) => ({ loggedIn: store.has(`${s}:${u}`), since: null }),
    },
    db: {
      users: {
        get: async () => user,
        inc: async (id, field, delta) => { user[field] += delta; },
      },
    },
  });
  return {
    sent, user, store, plugin,
    run: (text) => plugin.run(ctx(text)),
    hook: (text) => plugin.onMessage(ctx(text)),
    allText: () => sent.join('\n'),
  };
}

describe('plugin learn/auto', () => {
  beforeEach(() => clearLearnSessions());

  test('login cookie tersimpan JSON, learn path, jawab ketik, submit XP', async () => {
    const h = harness();
    await h.run(`login ${COOKIE}`);
    expect(h.allText()).toContain('Login Duolingo berhasil');
    expect(h.allText()).not.toContain(jwt(123456));
    h.sent.length = 0;
    await h.run('learn');
    expect(h.allText()).toContain('Lesson path terbaru');
    expect(h.user.limit).toBe(4);
    await h.hook('1'); // select benar
    expect(h.allText()).toContain('Benar');
    await h.hook('1=c, 2=a, 3=b'); // match benar
    await h.hook('The weather is nice'); // translate benar; speak dilewati
    expect(h.allText()).toContain('Lesson selesai');
    expect(h.allText()).toContain('XP naik +10');
    expect(h.allText()).toContain('Verifikasi server');
  });

  test('node story diarahkan ke aplikasi + refund, practice jalan', async () => {
    const h = harness({
      getActiveNode: async () => normalizeDuolingoActivePathNode(pathFixture({ type: 'story', debugName: 'Cerita' })),
    });
    await h.run(`login ${COOKIE}`);
    h.sent.length = 0;
    await h.run('learn');
    expect(h.allText()).toContain('tidak bisa dikerjakan lewat bot');
    expect(h.allText()).toContain('aplikasi Duolingo');
    expect(h.user.limit).toBe(5); // refund
    await h.run('learn practice');
    expect(h.allText()).toContain('latihan pengulangan');
  });

  test('leaderboard/stories jujur tidak tersedia + refund', async () => {
    const h = harness({
      getLeaderboard: async () => ({ available: false, message: 'Data liga tidak tersedia lewat API profil.' }),
      getStories: async () => ({ available: false, message: 'Stories tidak tersedia lewat API profil.' }),
    });
    await h.run(`login ${COOKIE}`);
    await h.run('leaderboard');
    expect(h.allText()).toContain('tidak tersedia');
    expect(h.user.limit).toBe(5);
  });

  test('auto 2 sesi: payload+gateway, submit 2x, limit 2 terpotong', async () => {
    let submits = 0; let gatewayCalls = 0;
    const unknownSession = () => ({
      id: 'sesi-auto',
      challenges: [
        { type: 'select', prompt: 'Pilih a', choices: [{ text: 'a' }, { text: 'b' }] },
        {
          type: 'listenTap', tts: 'https://d1.cloudfront.net/a.mp3',
          choices: [{ text: 'the' }],
        },
      ],
    });
    const h = harness({
      startPath: async () => ({ session: unknownSession(), host: 'www', requestType: 'LESSON' }),
      submit: async () => { submits += 1; return { xpGained: 7 }; },
      askGateway: async () => { gatewayCalls += 1; return '1'; },
    });
    await h.run(`login ${COOKIE}`);
    h.sent.length = 0;
    await h.run('auto 2');
    // Tunggu task latar belakang selesai.
    for (let i = 0; i < 50 && !h.allText().includes('Auto learn selesai'); i += 1) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(h.allText()).toContain('Auto learn selesai');
    expect(h.allText()).toContain('Sedang berpikir');
    expect(h.allText()).toContain('tidak bisa mendengar sekarang');
    expect(submits).toBe(2);
    expect(gatewayCalls).toBe(2);
    expect(h.user.limit).toBe(3);
  });

  test('auto cancel sebelum submit: tidak submit, limit refund', async () => {
    let submits = 0;
    let release;
    const gate = new Promise((r) => { release = r; });
    const h = harness({
      submit: async () => { submits += 1; return { xpGained: 7 }; },
      sleep: () => gate,
    });
    await h.run(`login ${COOKIE}`);
    await h.run('auto');
    await new Promise((r) => setTimeout(r, 20));
    await h.hook('batal');
    release();
    for (let i = 0; i < 50 && !h.allText().includes('Auto learn dibatalkan'); i += 1) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(h.allText()).toContain('Auto learn dibatalkan');
    expect(submits).toBe(0);
    expect(h.user.limit).toBe(5); // refund penuh
  });

  test('auto gateway gagal: berhenti jujur + refund', async () => {
    const h = harness({
      startPath: async () => ({
        session: {
          id: 'sesi-auto',
          challenges: [{ type: 'select', prompt: 'Pilih', choices: [{ text: 'a' }, { text: 'b' }] }],
        },
        host: 'www', requestType: 'LESSON',
      }),
      askGateway: async () => { throw new Error('gateway down'); },
    });
    await h.run(`login ${COOKIE}`);
    await h.run('auto');
    for (let i = 0; i < 50 && !h.allText().includes('Auto learn berhenti'); i += 1) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(h.allText()).toContain('AI gateway bot gagal');
    expect(h.user.limit).toBe(5);
  });

  test('kursus pilih tersimpan, default kembali aktif, logout hapus', async () => {
    const h = harness();
    await h.run(`login ${COOKIE}`);
    await h.run('kursus 2');
    expect(h.allText()).toContain('Kursus learn dipilih');
    expect([...h.store.values()][0].course.learningLanguage).toBe('es');
    await h.run('kursus default');
    expect([...h.store.values()][0].course).toBeUndefined();
    await h.run('logout');
    expect(h.store.size).toBe(0);
  });

  // Reproduksi live 2026-12-29: kursus aktif akun en/id (currentCourse
  // pemilik path), pilihan lama tersimpan es/id, profil en/tl. Learn
  // harus jalan node path dengan pasangan en/id, bukan practice
  // pilihan lama dan bukan pasangan profil en/tl.
  test('pilihan lama non-aktif diabaikan: node path pasangan currentCourse', async () => {
    let startPathLangs = null; let practiceCalls = 0;
    const h = harness({
      getActiveNode: async () => normalizeDuolingoActivePathNode(
        pathFixture({}, { learningLanguage: 'en', fromLanguage: 'id', title: 'Inggris' })),
      startPath: async (net, cookie, node, langs) => {
        startPathLangs = langs;
        return { session: sessionFixture(), host: 'android', requestType: 'LESSON' };
      },
      startPractice: async () => { practiceCalls += 1; return sessionFixture(); },
    });
    await h.run(`login ${COOKIE}`);
    [...h.store.values()][0].course = { learningLanguage: 'es', fromLanguage: 'id' };
    h.sent.length = 0;
    await h.run('learn');
    expect(startPathLangs).toEqual({ fromLanguage: 'id', learningLanguage: 'en' });
    expect(practiceCalls).toBe(0);
    expect(h.allText()).toContain('Lesson path terbaru');
    expect(h.allText()).not.toContain('bukan kursus aktif akun');
  });

  test('kode kursus eksplisit non-aktif: latihan pengulangan berlabel', async () => {
    let startPathCalls = 0;
    const h = harness({
      startPath: async () => {
        startPathCalls += 1;
        return { session: sessionFixture(), host: 'www', requestType: 'LESSON' };
      },
    });
    await h.run(`login ${COOKIE}`);
    h.sent.length = 0;
    await h.run('learn es');
    expect(startPathCalls).toBe(0);
    expect(h.allText()).toContain('latihan pengulangan');
    expect(h.allText()).toContain('bukan kursus aktif akun');
  });

  test('node practice: label sesi requestType di learn', async () => {
    const h = harness({
      getActiveNode: async () => normalizeDuolingoActivePathNode(pathFixture({
        type: 'practice', debugName: 'Course Practice 43',
        pathLevelMetadata: { anchorSkillId: 'anchor-1' },
        pathLevelClientData: { skillIds: ['s1'], practiceType: null },
      })),
      startPath: async () => ({
        session: sessionFixture(), host: 'android', requestType: 'GLOBAL_PRACTICE',
      }),
    });
    await h.run(`login ${COOKIE}`);
    h.sent.length = 0;
    await h.run('learn');
    expect(h.allText()).toContain('(node practice, sesi GLOBAL_PRACTICE)');
  });

  test('fallback practice polos: label node tidak maju, submit tanpa pathNode', async () => {
    let submitOpts = null;
    const h = harness({
      startPath: async () => ({
        session: sessionFixture(), host: 'www',
        requestType: 'GLOBAL_PRACTICE', fallbackPractice: true,
      }),
      submit: async (net, cookie, session, opts) => {
        submitOpts = opts;
        return { xpGained: 10, heartsLeft: 5 };
      },
    });
    await h.run(`login ${COOKIE}`);
    h.sent.length = 0;
    await h.run('learn');
    expect(h.allText()).toContain('sesi path ditolak server');
    expect(h.allText()).toContain('node tidak maju');
    await h.hook('1');
    await h.hook('1=c, 2=a, 3=b');
    await h.hook('The weather is nice');
    expect(h.allText()).toContain('Lesson selesai');
    expect(submitOpts.pathNode).toBeNull();
    expect(h.allText()).not.toContain('Verifikasi server');
  });
});
