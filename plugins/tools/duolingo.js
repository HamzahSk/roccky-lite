// commands: duolingo, duo
// category: tools
// description: Duolingo dashboard/learn/auto lesson path terbaru (sesi per-user terenkripsi)
// hooks: message
// Adaptasi roccky_bot plugins/tools/duolingo.js (termasuk fix
// Duolingo 2026-12-29: pasangan bahasa node dari currentCourse,
// pilihan kursus lama tak cocok diabaikan untuk node path, label
// jujur node practice + fallback practice polos) ke
// kontrak lite: sesi cookie terenkripsi ctx.sessions JSON
// {cookie, course?, username?}, limit manual chargeLimit/refund,
// satu sesi belajar aktif per user (learn-shared), tombol maks 3 /
// list ctx.ui dengan fallback teks, jawaban ketik lewat onMessage.
// Default learn/auto = lesson path terbaru belum selesai (node aktif
// pathSectioned kursus aktif akun); practice eksplisit = latihan
// pengulangan GLOBAL_PRACTICE berlabel jujur. Login cookie atau
// email/username+password hanya chat pribadi; password tidak pernah
// disimpan/di-log/diecho. Auto: solver payload dulu, lalu AI gateway
// lite, delay acak 3-7 dtk, listening tanpa transkrip di-skip,
// cancel sebelum submit, progres satu pesan edit, limit 1/sesi.
import {
  verifyDuolingoCookie, loginDuolingoWithPassword, getDuolingoProfile,
  getDuolingoLeaderboard, getDuolingoStories, getDuolingoAchievements,
  startDuolingoSession, startDuolingoPathSession, submitDuolingoSession,
  getDuolingoActivePathNode, formatDuolingoPathNodeLabel,
  duolingoPathNodeSupported, normalizeDuolingoChallenge,
  gradeDuolingoAnswer, isDuolingoMediaUrl, solveDuolingoChallengePayload,
  duolingoChallengeNeedsAudio, buildDuolingoAiPrompt,
  parseDuolingoAiAnswer, validateDuolingoCookie,
  DUOLINGO_PRACTICE_LABEL, DuolingoError,
} from '../../lib/net/scrapers/duolingo.js';
import { resolveGateway, askGateway } from '../../lib/net/scrapers/ai.js';
import {
  learnUserId, privateOnly, chargeLimit,
  getLearnSession, startLearnSession, endLearnSession,
} from '../../lib/core/learn-shared.js';

const SERVICE = 'duolingo';
const LEARN_TTL_MS = 30 * 60 * 1000;
const COOLDOWN_MS = 5000;
const MAX_COOKIE_CHARS = 16384;
const MEDIA_LIMIT = 8 * 1024 * 1024;

const LANGUAGE_NAMES = {
  en: 'Inggris', es: 'Spanyol', fr: 'Prancis', de: 'Jerman', it: 'Italia',
  pt: 'Portugis', ru: 'Rusia', ja: 'Jepang', zh: 'Mandarin', ar: 'Arab',
  ko: 'Korea', tr: 'Turki', pl: 'Polandia', id: 'Indonesia', nl: 'Belanda',
  sv: 'Swedia', uk: 'Ukraina', hi: 'Hindi', vi: 'Vietnam', th: 'Thailand',
  tl: 'Tagalog', fil: 'Filipino',
};
const languageName = (code) => LANGUAGE_NAMES[code] || (code ? String(code).toUpperCase() : '—');
const show = (v) => (v == null || v === '' ? '—' : String(v));
const trunc = (v, max) => {
  const t = String(v ?? '');
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

export const formatDuolingoProfile = (profile, prefix, title = '🦉 *Dashboard Duolingo*') => [
  title, '',
  `*Nama*: ${show(profile?.name || profile?.username)}`,
  `*Username*: ${show(profile?.username)}`,
  `*XP*: ${show(profile?.xp)}`,
  `*Streak*: ${profile?.streak == null ? '—' : `${profile.streak} hari`}`
    + `${profile?.longestStreak != null ? ` (terpanjang ${profile.longestStreak} hari)` : ''}`,
  ...(profile?.hasPlus != null ? [`*Duolingo Plus*: ${profile.hasPlus ? 'Ya' : 'Tidak'}`] : []),
  ...(profile?.level != null ? [`*Level*: ${profile.level}`] : []),
  `*Bahasa*: ${languageName(profile?.learningLanguage)}`,
  `*Crowns*: ${show(profile?.crowns)}`,
  `*Lingots*: ${show(profile?.lingots)}`,
  `*Gems*: ${show(profile?.gems)}`,
  `*Courses*: ${profile?.courses?.length ?? 0} aktif`,
  '',
  `${prefix}duolingo learn • ${prefix}duolingo auto • ${prefix}duolingo progress`,
  `${prefix}duolingo kursus • ${prefix}duolingo achievements • ${prefix}duolingo help`,
].join('\n');

export const formatDuolingoCourses = (profile, selected = null) => {
  const courses = Array.isArray(profile?.courses) ? profile.courses : [];
  if (!courses.length) {
    return '📚 *Courses Duolingo*\n\nDaftar course tidak dikembalikan API profil untuk akun ini. Dashboard/progress tetap bisa dilihat.';
  }
  const isActive = (c) => c.learningLanguage === profile.learningLanguage
    && c.fromLanguage === profile.fromLanguage;
  const isSelected = (c) => selected
    && c.learningLanguage === selected.learningLanguage
    && c.fromLanguage === selected.fromLanguage;
  return [
    '📚 *Courses Duolingo*', '',
    ...courses.slice(0, 15).map((course, i) => `${i + 1}. ${trunc(course.title || languageName(course.learningLanguage), 60)}`
      + `${course.fromLanguage ? ` (dari ${languageName(course.fromLanguage)})` : ''}`
      + ` — XP ${show(course.xp)}, crowns ${show(course.crowns)}`
      + `${isActive(course) ? ' ⭐ aktif di akun' : ''}`
      + `${isSelected(course) ? ' 🎯 dipilih untuk learn' : ''}`),
  ].join('\n');
};

export const formatDuolingoAchievements = (list) => {
  const items = Array.isArray(list) ? list : [];
  if (!items.length) {
    return '🏅 *Achievements Duolingo*\n\nAPI profil mengembalikan daftar achievements kosong untuk akun ini — belum ada prestasi yang tercatat di sana.';
  }
  return [
    '🏅 *Achievements Duolingo*', '',
    ...items.slice(0, 15).map((item, i) => `${i + 1}. ${trunc(item.name || '—', 60)}`
      + `${item.status ? ` — ${item.status}` : ''}`
      + `${item.count != null && item.goal != null ? ` (${item.count}/${item.goal})` : ''}`),
  ].join('\n');
};

const helpText = (prefix) => [
  '🦉 *Duolingo — Belajar Bahasa*', '',
  `${prefix}duolingo — dashboard akun`,
  `${prefix}duolingo learn — kerjakan lesson path terbaru yang belum selesai (jawabanmu disubmit, XP naik)`,
  `${prefix}duolingo learn practice — latihan pengulangan (materi bisa yang sudah selesai)`,
  `${prefix}duolingo auto [1-3] — AI menyelesaikan lesson path terbaru untuk kejar streak (maks 3 sesi)`,
  `${prefix}duolingo auto practice [1-3] — AI menyelesaikan latihan pengulangan`,
  `ℹ️ Default learn/auto = node aktif path kursus aktif akun; practice = ${DUOLINGO_PRACTICE_LABEL}.`,
  `${prefix}duolingo kursus — daftar kursus + pilih kursus learn (default kursus aktif akun)`,
  `${prefix}duolingo progress — progress & streak belajar`,
  `${prefix}duolingo achievements — prestasi kamu`,
  `${prefix}duolingo leaderboard — liga (tidak tersedia via API profil; lihat web setelah gabung minggu berjalan)`,
  `${prefix}duolingo stories — cerita (tidak tersedia via API profil/web)`,
  '',
  '*Akun (chat pribadi saja)*',
  `${prefix}duolingo login <cookie> — login via cookie browser`,
  `${prefix}duolingo login <email/username> <password> — login via password (password tidak disimpan)`,
  `${prefix}duolingo status — status login`,
  `${prefix}duolingo logout — hapus sesi tersimpan`,
  '',
  '⚠️ Cookie/password Duolingo adalah kunci akunmu: kirim hanya di chat pribadi, jangan bagikan ke siapa pun, hapus pesan login setelah berhasil. Sesi disimpan terenkripsi per pengguna; password tidak pernah disimpan.',
  'Cara ambil cookie: buka duolingo.com di browser (sudah login), DevTools → Application → Cookies → duolingo.com, salin semua cookie sebagai nama=nilai; nama2=nilai2 (harus ada jwt_token).',
  '',
  'Ambil data/learn: limit 1; auto: limit 1 per sesi (refund bila gagal/batal sebelum submit). Menu/login/status gratis.',
  'Saat learn: ketuk tombol/list atau ketik jawaban/nomornya di chat ini; batal kapan saja dengan kata batal.',
].join('\n');

export function createDuolingoPlugin(deps = {}) {
  const api = {
    verifyCookie: (net, cookie) => verifyDuolingoCookie(net, cookie),
    loginPassword: (net, id, pw) => loginDuolingoWithPassword(net, id, pw),
    getProfile: (net, cookie) => getDuolingoProfile(net, cookie),
    getLeaderboard: (net, cookie) => getDuolingoLeaderboard(net, cookie),
    getStories: (net, cookie) => getDuolingoStories(net, cookie),
    getAchievements: (net, cookie) => getDuolingoAchievements(net, cookie),
    startPractice: (net, cookie, langs) => startDuolingoSession(net, cookie, langs),
    startPath: (net, cookie, node, langs) => startDuolingoPathSession(net, cookie, node, langs),
    submit: (net, cookie, session, opts) => submitDuolingoSession(net, cookie, session, opts),
    getActiveNode: (net, cookie) => getDuolingoActivePathNode(net, cookie),
    nodeLabel: formatDuolingoPathNodeLabel,
    nodeSupported: duolingoPathNodeSupported,
    normalizeChallenge: normalizeDuolingoChallenge,
    grade: gradeDuolingoAnswer,
    solvePayload: solveDuolingoChallengePayload,
    needsAudio: duolingoChallengeNeedsAudio,
    aiPrompt: buildDuolingoAiPrompt,
    parseAi: parseDuolingoAiAnswer,
    validateCookie: validateDuolingoCookie,
    resolveGateway: (config) => resolveGateway(config),
    askGateway: (gateway, prompt) => askGateway(gateway, prompt),
    delayMs: () => 3000 + Math.floor(Math.random() * 4001),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    ...deps,
  };
  const lastUse = new Map();

  const sendOf = (ctx) => (text) => ctx.client.message.send(ctx.jid, text);
  const menuButtons = (prefix) => [
    { text: '▶️ Learn', id: `${prefix}duolingo learn` },
    { text: '🤖 Auto', id: `${prefix}duolingo auto` },
    { text: '📚 Kursus', id: `${prefix}duolingo kursus` },
  ];
  async function sendButtons(ctx, text, buttons) {
    if (ctx.ui?.sendButtons && buttons?.length) {
      try {
        return await ctx.ui.sendButtons(ctx.client, ctx.jid, {
          text, footer: '🦉 Duolingo', buttons: buttons.slice(0, 3),
        });
      } catch { /* fallback teks di bawah */ }
    }
    return sendOf(ctx)(text);
  }
  async function sendList(ctx, text, rows, buttonTitle = 'Pilih') {
    if (ctx.ui?.sendList && rows?.length) {
      try {
        return await ctx.ui.sendList(ctx.client, ctx.jid, {
          text, footer: '🦉 Duolingo', buttonTitle,
          sections: [{ title: 'Duolingo', rows }],
        });
      } catch { /* fallback teks */ }
    }
    return sendOf(ctx)(text);
  }
  const userErrorText = (error) => (error instanceof DuolingoError || error?.userError
    ? error.message : null);

  // --- sesi tersimpan {cookie, course?, username?} terenkripsi ---
  function stored(ctx) {
    if (!ctx.sessions) throw Object.assign(
      new Error('Penyimpanan sesi belum tersedia di bot ini.'), { userError: true });
    const data = ctx.sessions.getJson(SERVICE, learnUserId(ctx));
    if (!data) return null;
    // Cookie tersimpan divalidasi ulang toleran; rusak = login ulang,
    // bukan pura-pura logout.
    return { ...data, cookie: api.validateCookie(data.cookie) };
  }
  const saveStored = (ctx, data) => ctx.sessions.setJson(SERVICE, learnUserId(ctx), data);
  const notLoggedIn = (prefix) => `❌ Belum login ke Duolingo. Login dulu di chat pribadi:\n${prefix}duolingo login <cookie>\natau ${prefix}duolingo login <email/username> <password>\nKetik ${prefix}duolingo help untuk caranya.`;

  // Ambil data berbayar limit: cooldown, charge, refund bila
  // gagal/tidak tersedia, error jujur tanpa cookie.
  async function withData(ctx, feature, work, { free = false } = {}) {
    const send = sendOf(ctx);
    let data;
    try { data = stored(ctx); } catch (e) { return send(`❌ ${userErrorText(e) || 'Sesi Duolingo tidak dapat dibaca. Login ulang.'}`); }
    if (!data) return send(notLoggedIn(ctx.prefix));
    const userId = learnUserId(ctx);
    if (!free && Date.now() - (lastUse.get(userId) || 0) < COOLDOWN_MS) {
      return send('⏳ Tunggu sebentar sebelum mengambil data Duolingo lagi.');
    }
    if (!free) lastUse.set(userId, Date.now());
    const refund = free ? async () => false
      : await chargeLimit(ctx, send, { label: `Duolingo ${feature}`, cost: 1 });
    if (!refund) return undefined;
    try {
      const result = await work(data.cookie, data);
      if (result?.unavailable) {
        await refund();
        return send(`${result.unavailable}\nLimit tidak terpotong.`);
      }
      return result?.send ? result.send() : undefined;
    } catch (error) {
      await refund();
      const msg = userErrorText(error);
      if (!msg) console.error('[duolingo]', feature, error.message);
      return send(`❌ ${msg || `Gagal mengambil ${feature} Duolingo. Coba lagi nanti.`}\nLimit tidak terpotong.`);
    }
  }

  // Kursus learn/auto: default kursus aktif akun; pilihan tersimpan
  // atau kode eksplisit hanya bila ada di akun. Akun tidak diubah.
  function resolveCourse(profile, storedCourse, courseCode = '') {
    let course = null;
    if (courseCode) {
      course = profile.courses.find((c) => c.learningLanguage === courseCode.toLowerCase()) || null;
      if (!course) return { error: 'not-found' };
    } else if (storedCourse) {
      course = profile.courses.find((c) => c.learningLanguage === storedCourse.learningLanguage
        && c.fromLanguage === storedCourse.fromLanguage) || null;
    }
    const learningLanguage = course?.learningLanguage || profile.learningLanguage;
    const fromLanguage = course?.fromLanguage || profile.fromLanguage;
    if (!learningLanguage || !fromLanguage) return { error: 'unreadable' };
    return {
      course, learningLanguage, fromLanguage,
      courseTitle: course?.title || languageName(learningLanguage),
      nonActive: learningLanguage !== profile.learningLanguage
        || fromLanguage !== profile.fromLanguage,
      explicit: Boolean(courseCode),
    };
  }

  // Verifikasi sesudah submit lesson path: node aktif + totalXp
  // diambil ulang; laporan hanya mengklaim yang terbukti.
  async function verifyAfterSubmit(ctx, cookie, beforeNode, beforeTotalXp) {
    if (!beforeNode) return null;
    try {
      const after = await api.getActiveNode(ctx.net, cookie);
      const node = after?.node;
      const xpDelta = after?.totalXp != null && beforeTotalXp != null
        ? after.totalXp - beforeTotalXp : null;
      const advanced = !node || node.id !== beforeNode.id
        || (node.finishedSessions ?? 0) > (beforeNode.finishedSessions ?? 0);
      const parts = [];
      if (xpDelta != null) {
        parts.push(xpDelta > 0
          ? `total XP akun naik +${xpDelta} (sekarang ${after.totalXp})`
          : `total XP akun belum berubah (${after.totalXp})`);
      }
      parts.push(advanced
        ? (node ? `node aktif maju ke ${api.nodeLabel(node)}`
          : 'node aktif selesai (tidak ada node aktif berikutnya terbaca)')
        : `node aktif masih ${api.nodeLabel(node)}`);
      return `🔎 Verifikasi server: ${parts.join('; ')}.`;
    } catch (error) {
      console.error('[duolingo] verify-after-submit', error.message);
      return '🔎 Verifikasi node/XP sesudah submit gagal diambil; cek dashboard untuk memastikan.';
    }
  }

  // Media soal: audio -> voice note, gambar -> pesan gambar terpisah.
  // Hanya host Duolingo/CDN, spool bounded; gagal media tidak
  // menggagalkan soal teksnya.
  async function prepareMedia(ctx, challenge) {
    let note = '';
    const sendMediaFile = async (url, opts) => {
      if (!isDuolingoMediaUrl(url) || !ctx.net?.spool || !ctx.ui?.sendMedia) {
        throw new Error('media tidak tersedia');
      }
      const spool = await ctx.net.spool(url, { maxBytes: MEDIA_LIMIT, timeoutMs: 30_000 });
      try {
        await ctx.ui.sendMedia(ctx.client, ctx.jid, {
          ...opts, media: spool.path, home: ctx.host?.home,
        });
      } finally { spool.cleanup(); }
    };
    if (challenge.audioUrl) {
      try { await sendMediaFile(challenge.audioUrl, { type: 'vn', ptt: true }); }
      catch { note += '\n⚠️ Audio soal tidak bisa dimuat; soal tetap bisa dikerjakan dari teksnya.'; }
    }
    if (challenge.imageUrl) {
      try { await sendMediaFile(challenge.imageUrl, { type: 'image' }); }
      catch { note += '\n⚠️ Gambar soal tidak bisa dimuat; soal tetap bisa dikerjakan dari teksnya.'; }
    }
    return note;
  }

  const challengesOf = (state, allowUnknown = false) => state.session.challenges
    .map((raw, i) => api.normalizeChallenge(raw, i, { allowUnknownAnswer: allowUnknown }));
  const refundOnce = async (state) => {
    if (!state.refund || state.refunded) return;
    state.refunded = true;
    await state.refund().catch(() => {});
  };

  async function finishLearn(ctx, state) {
    const send = sendOf(ctx);
    state.finished = true;
    state.expiresAt = Date.now() + LEARN_TTL_MS;
    const graded = state.graded;
    const score = graded ? Math.round((state.correct / graded) * 100) : 100;
    const summary = [
      '🎉 *Lesson selesai!*',
      `🦉 ${state.courseTitle}${state.pathLabel ? ` • ${state.pathLabel}` : ''}`,
      `✅ Benar ${state.correct}/${graded} (${score}%)`
        + `${state.wrong ? ` • salah ${state.wrong}` : ''}`
        + `${state.skipped ? ` • dilewati ${state.skipped}` : ''}`,
    ];
    let data = null;
    try { data = stored(ctx); } catch { data = null; }
    if (!data) {
      await refundOnce(state);
      endLearnSession(SERVICE, state.userId, state);
      return send([...summary,
        '⚠️ Sesi Duolingo tidak tersedia, jadi hasil lesson tidak bisa disubmit dan XP tidak naik. Limit dikembalikan.'].join('\n'));
    }
    try {
      const result = await api.submit(ctx.net, data.cookie, state.session, {
        answers: state.answers, startedAt: state.startedAt,
        endedAt: Date.now(), pathNode: state.pathNode || null,
      });
      const verification = await verifyAfterSubmit(ctx, data.cookie,
        state.pathNode || null, state.beforeTotalXp ?? null);
      endLearnSession(SERVICE, state.userId, state);
      return sendButtons(ctx, [...summary,
        result.xpGained != null
          ? `⭐ XP naik +${result.xpGained} dari Duolingo.`
          : '⭐ Submit diterima Duolingo; jumlah XP tidak dilaporkan server, cek dashboard.',
        ...(result.heartsLeft != null ? [`❤️ Hearts tersisa menurut server: ${result.heartsLeft}`] : []),
        ...(verification ? [verification] : []),
        '', `Lanjut lesson berikutnya: ${ctx.prefix}duolingo learn`,
      ].join('\n'), [
        { text: '▶️ Learn Lagi', id: `${ctx.prefix}duolingo learn` },
        { text: '📊 Progress', id: `${ctx.prefix}duolingo progress` },
      ]);
    } catch (error) {
      // Submit gagal total: refund, state disimpan untuk coba lagi.
      await refundOnce(state);
      const msg = userErrorText(error) || 'Submit ke Duolingo gagal.';
      if (!userErrorText(error)) console.error('[duolingo] submit', error.message);
      return sendButtons(ctx, [...summary,
        `⚠️ ${msg}`,
        'XP belum naik dari lesson ini. Limit dikembalikan.',
        `Coba submit lagi: ${ctx.prefix}duolingo submit • Batal: ${ctx.prefix}duolingo batal`,
      ].join('\n'), [
        { text: '🔁 Submit Lagi', id: `${ctx.prefix}duolingo submit` },
        { text: '🛑 Batal', id: `${ctx.prefix}duolingo batal` },
      ]);
    }
  }

  async function sendQuestion(ctx, state, prefixNote = '') {
    const challenges = challengesOf(state);
    const skippedTypes = [];
    while (state.pos < state.queue.length
      && challenges[state.queue[state.pos]].kind === 'unsupported') {
      skippedTypes.push(challenges[state.queue[state.pos]].type);
      state.skipped += 1;
      state.pos += 1;
    }
    if (state.pos >= state.queue.length) return finishLearn(ctx, state);
    const challenge = challenges[state.queue[state.pos]];
    const supportedTotal = challenges.filter((c) => c.kind !== 'unsupported').length;
    const shown = Math.min(state.answered + 1, supportedTotal + state.retried);
    const heading = `🦉 *Lesson ${state.courseTitle}* (soal ${shown}/${supportedTotal}`
      + `${state.retried ? ` +${state.retried} ulangan` : ''})`;
    const skipNote = skippedTypes.length
      ? `\n⏭️ ${skippedTypes.length} soal tipe ${[...new Set(skippedTypes)].join(', ')} dilewati (tidak didukung di chat).`
      : '';
    const note = await prepareMedia(ctx, challenge);
    const view = `${prefixNote}${heading}\n\n${challenge.prompt}${skipNote}${note}`;
    const skipBatal = [
      { title: '⏭️ Lewati', id: `${ctx.prefix}duolingo jawab skip` },
      { title: '🛑 Batal', id: `${ctx.prefix}duolingo batal` },
    ];
    if (challenge.kind === 'choice') {
      const lines = challenge.options.map((o, i) => `${i + 1}. ${o.text}`);
      return sendList(ctx,
        `${view}\n\n${lines.join('\n')}\n\nKetuk list atau ketik nomor/jawabannya.`,
        [...challenge.options.map((o, i) => ({
          title: trunc(`${i + 1}. ${o.text}`, 24),
          id: `${ctx.prefix}duolingo jawab ${i + 1}`,
        })), ...skipBatal], 'Pilih jawaban');
    }
    if (challenge.kind === 'match') {
      const pairs = challenge.pairs;
      const rightShown = pairs.map((_, i) => pairs[(i + 1) % pairs.length].right);
      const left = pairs.map((pair, i) => `${i + 1}. ${pair.left}`);
      const right = rightShown.map((word, i) => `${String.fromCharCode(97 + i)}. ${word}`);
      return sendButtons(ctx,
        `${view}\n\nKiri:\n${left.join('\n')}\n\nKanan:\n${right.join('\n')}\n\n`
        + 'Ketik pasangannya, mis. 1=a, 2=b — atau langsung: '
        + `${pairs[0].left} = ${pairs[0].right}`,
        skipBatal.map((r) => ({ text: r.title, id: r.id })));
    }
    const bank = challenge.bank?.length ? `\n\n🧩 Bank kata: ${challenge.bank.join(' • ')}` : '';
    return sendButtons(ctx, `${view}${bank}\n\nKetik jawabanmu di chat ini.`,
      skipBatal.map((r) => ({ text: r.title, id: r.id })));
  }

  async function answerLearn(ctx, state, rawAnswer) {
    const send = sendOf(ctx);
    if (state.finished) {
      return send(`Lesson sudah selesai, tinggal submit: ${ctx.prefix}duolingo submit (atau ${ctx.prefix}duolingo batal)`);
    }
    const challenges = challengesOf(state);
    const challenge = challenges[state.queue[state.pos]];
    if (!challenge) return finishLearn(ctx, state);
    const input = String(rawAnswer ?? '').trim();
    const isSkip = /^(skip|lewati|pass)$/i.test(input);
    const graded = isSkip
      ? { recognized: true, correct: false, pickedIndex: null, answerText: '' }
      : api.grade(challenge, input);
    if (!graded.recognized) {
      return send(challenge.kind === 'choice'
        ? `Jawaban tidak dikenali. Ketik nomor 1-${challenge.options.length}, ketuk listnya, atau ketik skip.`
        : challenge.kind === 'match'
          ? 'Ketik semua pasangannya, mis. 1=a, 2=b (atau kiri = kanan per baris), atau ketik skip.'
          : 'Ketik jawabanmu dulu ya (atau skip untuk melewati).');
    }
    const firstAttempt = !state.answers[challenge.index];
    if (firstAttempt) {
      state.answers[challenge.index] = {
        correct: graded.correct, answerText: graded.answerText, skipped: isSkip,
      };
      state.graded += 1;
      if (graded.correct) state.correct += 1; else state.wrong += 1;
      if (isSkip) state.skipped += 1;
    }
    state.answered += 1;
    state.pos += 1;
    let feedback;
    if (graded.correct) feedback = '✅ Benar!\n\n';
    else {
      feedback = `❌ Kurang tepat. Jawaban benar: *${challenge.correctText}*\n\n`;
      if (firstAttempt && !state.retriedIndexes.includes(challenge.index)) {
        state.retriedIndexes.push(challenge.index);
        state.queue.push(challenge.index);
        state.retried += 1;
        feedback = `❌ Kurang tepat. Jawaban benar: *${challenge.correctText}*\nSoal ini diulang sekali di akhir lesson.\n\n`;
      }
    }
    state.expiresAt = Date.now() + LEARN_TTL_MS;
    return sendQuestion(ctx, state, feedback);
  }

  async function cancelLearn(ctx, state) {
    const send = sendOf(ctx);
    if (!state.answered || state.finished) await refundOnce(state);
    endLearnSession(SERVICE, state.userId, state);
    return send(state.answered && !state.finished
      ? '🛑 Sesi learn dibatalkan. Lesson tidak disubmit, jadi XP tidak naik dari sesi ini.'
      : '🛑 Sesi learn dibatalkan. Limit dikembalikan.');
  }

  // Mulai sesi path/practice bersama learn+auto. Return
  // {session, pathNode, beforeTotalXp, pathLabel, resolved} atau
  // lempar DuolingoError jujur (node story dll. -> PATH_NODE_UNSUPPORTED).
  async function startSessionFor(ctx, cookie, data, { practiceMode, courseCode = '' }) {
    const profile = await api.getProfile(ctx.net, cookie);
    const resolved = resolveCourse(profile, data.course, courseCode);
    if (resolved.error === 'not-found') {
      throw new DuolingoError('INVALID_INPUT',
        `Kursus bahasa "${trunc(courseCode, 20)}" tidak ada di akunmu. Lihat daftarnya: ${ctx.prefix}duolingo kursus`);
    }
    if (resolved.error) {
      throw new DuolingoError('API_ERROR',
        'Kursus aktif akunmu tidak terbaca dari profil Duolingo. Buka aplikasi Duolingo sekali, lalu coba lagi.');
    }
    const langs = {
      fromLanguage: resolved.fromLanguage,
      learningLanguage: resolved.learningLanguage,
    };
    // Pilihan kursus lama tersimpan yang bukan kursus aktif akun
    // diabaikan untuk node path (lesson terbaru kursus aktif tetap
    // jalan); hanya kode kursus eksplisit non-aktif (learn <kode>)
    // yang jadi latihan pengulangan berlabel jujur. Auto tidak punya
    // kode eksplisit, jadi selalu node path kecuali practice.
    const usePath = !practiceMode && !(resolved.nonActive && resolved.explicit);
    if (!usePath) {
      const session = await api.startPractice(ctx.net, cookie, langs);
      return { session, pathNode: null, beforeTotalXp: null, pathLabel: null, fallbackPractice: false, resolved, profile };
    }
    const active = await api.getActiveNode(ctx.net, cookie);
    const pathNode = active?.node || null;
    if (!pathNode) {
      throw new DuolingoError('PATH_NODE_UNSUPPORTED',
        'Tidak ada node aktif terbaca di path kursus aktifmu (mungkin path selesai). '
        + `Kerjakan latihan pengulangan: ${ctx.prefix}duolingo learn practice`);
    }
    if (!api.nodeSupported(pathNode)) {
      throw new DuolingoError('PATH_NODE_UNSUPPORTED',
        `Node aktif berikutnya adalah *${api.nodeLabel(pathNode)}* `
        + `(tipe ${pathNode.type || 'tidak dikenal'}), yang tidak bisa dikerjakan lewat bot. `
        + 'Selesaikan node ini di aplikasi Duolingo, lalu learn di sini lanjut ke lesson berikutnya. '
        + `Atau kerjakan latihan pengulangan sekarang: ${ctx.prefix}duolingo learn practice`);
    }
    // Pasangan bahasa node = currentCourse pemilik path, bukan
    // profil/pilihan lama (bisa beda kursus: live 2026-12-29 aktif
    // en/id, pilihan lama en/tl -> 400 semua varian).
    const pair = active?.course?.learningLanguage && active?.course?.fromLanguage
      ? {
        fromLanguage: active.course.fromLanguage,
        learningLanguage: active.course.learningLanguage,
      }
      : langs;
    const started = await api.startPath(ctx.net, cookie, pathNode, pair);
    // Label/langs mengikuti pasangan yang benar-benar dipakai sesi.
    const effective = {
      ...resolved,
      learningLanguage: pair.learningLanguage,
      fromLanguage: pair.fromLanguage,
      courseTitle: (pair !== langs && active?.course?.title)
        || languageName(pair.learningLanguage),
    };
    let pathLabel = api.nodeLabel(pathNode);
    if (started.fallbackPractice) {
      // Sesi path ditolak server, yang jalan latihan pengulangan:
      // node tidak maju, submit bentuk practice, tanpa verifikasi
      // node — label wajib jujur.
      pathLabel += ' — sesi path ditolak server, ini latihan pengulangan (node tidak maju)';
      return {
        session: started.session, pathNode: null,
        beforeTotalXp: null, pathLabel, fallbackPractice: true,
        resolved: effective, profile,
      };
    }
    if (pathNode.type === 'practice') {
      pathLabel += ` (node practice, sesi ${started.requestType})`;
    }
    return {
      session: started.session, pathNode,
      beforeTotalXp: active?.totalXp ?? null,
      pathLabel, fallbackPractice: false, resolved: effective, profile,
    };
  }

  async function startLearn(ctx, courseCode, practiceMode) {
    const send = sendOf(ctx);
    let data;
    try { data = stored(ctx); } catch (e) { return send(`❌ ${userErrorText(e) || 'Sesi tidak dapat dibaca. Login ulang.'}`); }
    if (!data) return send(notLoggedIn(ctx.prefix));
    const userId = learnUserId(ctx);
    const existing = getLearnSession(SERVICE, userId);
    if (existing) {
      if (existing.kind === 'auto') {
        return send(`🤖 Auto learn sedang berjalan. Batalkan dulu dengan ketik batal atau ${ctx.prefix}duolingo batal`);
      }
      if (existing.jid !== ctx.jid) {
        return send('▶️ Masih ada sesi learn berjalan di chat lain. Selesaikan/batalkan dulu di sana.');
      }
      return existing.finished ? finishLearn(ctx, existing)
        : sendQuestion(ctx, existing, '▶️ Melanjutkan lesson yang sedang berjalan.\n\n');
    }
    const refund = await chargeLimit(ctx, send, { label: 'Duolingo learn', cost: 1 });
    if (!refund) return undefined;
    try {
      const started = await startSessionFor(ctx, data.cookie, data, { practiceMode, courseCode });
      const state = {
        kind: 'learn', jid: ctx.jid, userId,
        session: started.session,
        learningLanguage: started.resolved.learningLanguage,
        fromLanguage: started.resolved.fromLanguage,
        courseTitle: started.resolved.courseTitle,
        pathNode: started.pathNode, beforeTotalXp: started.beforeTotalXp,
        pathLabel: started.pathLabel,
        mode: started.pathNode ? 'path' : 'practice',
        queue: started.session.challenges.map((_, i) => i),
        pos: 0, answered: 0, graded: 0, correct: 0, wrong: 0,
        skipped: 0, retried: 0, retriedIndexes: [], answers: [],
        finished: false, refund, refunded: false,
        startedAt: Date.now(), expiresAt: Date.now() + LEARN_TTL_MS,
      };
      if (!challengesOf(state).some((c) => c.kind !== 'unsupported')) {
        await refund();
        return send('❌ Sesi lesson dari Duolingo tidak memuat soal yang bisa dikerjakan di chat. Coba lagi nanti.\nLimit tidak terpotong.');
      }
      const collision = startLearnSession(SERVICE, userId, state);
      if (collision) {
        await refund();
        return send('▶️ Masih ada sesi learn/auto berjalan. Selesaikan atau batalkan dulu.');
      }
      return sendQuestion(ctx, state,
        `🦉 *Lesson ${state.courseTitle}* dimulai.\n`
        + (started.pathNode
          ? `🎯 Lesson path terbaru: *${started.pathLabel}*\n`
          : started.fallbackPractice
            ? `ℹ️ *${started.pathLabel}*\n`
            : `ℹ️ Ini ${DUOLINGO_PRACTICE_LABEL}.\n`
              + (started.resolved.nonActive && started.resolved.explicit && !practiceMode
                ? 'ℹ️ Kursus pilihanmu bukan kursus aktif akun, jadi node path terbarunya tidak terbaca; '
                  + 'sesi ini latihan pengulangan untuk bahasa itu. Untuk lesson terbaru kursus itu, '
                  + 'jadikan kursus aktif di aplikasi Duolingo dulu.\n'
                : ''))
        + 'Jawabanmu dinilai di sini lalu disubmit ke Duolingo agar XP naik. '
        + `Batal kapan saja: ${ctx.prefix}duolingo batal\n\n`);
    } catch (error) {
      await refund();
      const msg = userErrorText(error);
      if (!msg) console.error('[duolingo] learn', error.message);
      const practiceBtn = error?.code === 'PATH_NODE_UNSUPPORTED'
        ? [{ text: '🔁 Learn Practice', id: `${ctx.prefix}duolingo learn practice` }] : [];
      return sendButtons(ctx,
        `❌ ${msg || 'Gagal memulai lesson Duolingo. Coba lagi nanti.'}\nLimit tidak terpotong.`,
        practiceBtn);
    }
  }

  // ---------- AUTO ----------
  async function runAuto(ctx, state, data, practiceMode, total, refunds) {
    const send = sendOf(ctx);
    let progress = null;
    const sendProgress = async (text, final = false) => {
      if (!progress && !final && ctx.ui?.sendProgress) {
        try { progress = await ctx.ui.sendProgress(ctx.client, ctx.jid, text); return; }
        catch { progress = null; }
      }
      if (progress) {
        try { await (final ? progress.done(text) : progress.update(text)); return; }
        catch { progress = null; if (!final) return; }
      }
      if (final || !ctx.ui?.sendProgress) await send(text).catch(() => {});
    };
    let done = 0; let xpTotal = 0; let xpUnknown = 0;
    let listeningSkippedTotal = 0; let stopReason = null;
    const summaries = [];
    let finalModeLabel = practiceMode ? DUOLINGO_PRACTICE_LABEL
      : 'lesson path terbaru yang belum selesai';
    try {
      for (let sessionNo = 1; sessionNo <= total; sessionNo += 1) {
        if (state.cancelled) { stopReason = 'cancelled'; break; }
        const startedAt = Date.now();
        // Node aktif diambil ulang tiap sesi agar sesi berikutnya
        // lanjut ke node sesudahnya.
        const started = await startSessionFor(ctx, data.cookie, data, { practiceMode });
        const { session, pathNode, beforeTotalXp, resolved } = started;
        const courseTitle = resolved.courseTitle;
        const modeLabel = pathNode
          ? `lesson path terbaru: ${started.pathLabel}`
          : started.fallbackPractice ? started.pathLabel
            : DUOLINGO_PRACTICE_LABEL;
        finalModeLabel = modeLabel;
        if (sessionNo === 1) {
          await sendProgress(
            `🤖 *Auto learn ${courseTitle}* — ${total} sesi\n`
            + `ℹ️ Ini ${modeLabel}.\n`
            + 'AI menjawab soal lalu sesi disubmit ke Duolingo. Batal: ketik batal');
        }
        const challenges = session.challenges.map((raw, i) => api.normalizeChallenge(raw, i, { allowUnknownAnswer: true }));
        const supported = challenges.filter((c) => c.kind !== 'unsupported');
        if (!supported.length && !challenges.some((c) => api.needsAudio(c))) {
          throw new DuolingoError('API_ERROR',
            'Sesi dari Duolingo tidak memuat soal yang bisa dikerjakan AI di chat.');
        }
        const answers = []; const lines = [];
        let correct = 0; let wrong = 0; let skipped = 0; let aiUsed = 0;
        let listeningSkipped = 0;
        for (const challenge of challenges) {
          if (state.cancelled) break;
          if (challenge.kind === 'unsupported' && !api.needsAudio(challenge)) {
            answers[challenge.index] = { correct: false, answerText: '', skipped: true };
            skipped += 1;
            lines.push(`⏭️ ${challenge.type}: dilewati (tidak didukung di chat)`);
            continue;
          }
          await sendProgress(
            `🤖 *Auto learn ${courseTitle}* — sesi ${sessionNo}/${total}, `
            + `soal ${correct + wrong + skipped + 1}/${challenges.length}\n`
            + '🤔 Sedang berpikir…\n'
            + `✅ ${correct} • ❌ ${wrong}${skipped ? ` • ⏭️ ${skipped}` : ''}`
            + `${aiUsed ? ` • AI dipakai ${aiUsed}x` : ''}\n`
            + `ℹ️ ${modeLabel}.\nBatal: ketik batal`);
          await api.sleep(api.delayMs());
          if (state.cancelled) break;
          // Listening tanpa transkrip: skip can't-listen-now, lanjut.
          if (api.needsAudio(challenge)) {
            answers[challenge.index] = {
              correct: false, answerText: '', skipped: true, listeningSkipped: true,
            };
            skipped += 1; listeningSkipped += 1;
            lines.push(`⏭️ ${trunc(challenge.prompt || challenge.type, 60)}: dilewati (tidak bisa mendengar sekarang)`);
            continue;
          }
          let solved = api.solvePayload(challenge);
          if (!solved) {
            const gateway = api.resolveGateway(ctx.config);
            if (!gateway?.configured) {
              throw new DuolingoError('AI_UNAVAILABLE',
                'AI gateway bot belum dikonfigurasi owner, jadi soal tanpa jawaban payload tidak bisa diselesaikan auto.');
            }
            let reply;
            try {
              reply = await api.askGateway(gateway, api.aiPrompt(challenge, {
                learningLanguage: resolved.learningLanguage,
                fromLanguage: resolved.fromLanguage,
              }));
            } catch (error) {
              console.error('[duolingo] auto-ai', error.message);
              throw new DuolingoError('AI_UNAVAILABLE', 'AI gateway bot gagal menjawab soal ini.');
            }
            const parsed = api.parseAi(challenge, reply);
            if (!parsed) {
              throw new DuolingoError('AI_UNAVAILABLE',
                'Jawaban AI tidak valid untuk soal ini (di luar pilihan/format salah), auto dihentikan daripada menebak.');
            }
            aiUsed += 1;
            const graded = api.grade(challenge, parsed.answerText);
            solved = {
              source: 'ai', pickedIndex: parsed.pickedIndex,
              answerText: parsed.answerText,
              correct: challenge.correctText || challenge.correctIndex != null
                ? graded.correct : null,
            };
          }
          answers[challenge.index] = {
            correct: solved.correct === true,
            answerText: solved.answerText, skipped: false,
          };
          if (solved.correct === false) wrong += 1; else correct += 1;
          lines.push(`${solved.correct === false ? '❌' : '✅'} ${trunc(challenge.prompt, 60)} → `
            + `${trunc(solved.answerText, 60)}`
            + `${solved.source === 'ai' ? (solved.correct == null ? ' (AI, belum terverifikasi)' : ' (AI)') : ''}`);
          await sendProgress(
            `🤖 *Auto learn ${courseTitle}* — sesi ${sessionNo}/${total}, `
            + `soal ${correct + wrong + skipped}/${challenges.length}\n`
            + `✅ ${correct} • ❌ ${wrong}${skipped ? ` • ⏭️ ${skipped}` : ''}`
            + `${aiUsed ? ` • AI dipakai ${aiUsed}x` : ''}\n`
            + `ℹ️ ${modeLabel}.\nBatal: ketik batal`);
        }
        if (state.cancelled) { stopReason = 'cancelled'; break; }
        const result = await api.submit(ctx.net, data.cookie, session, {
          answers, startedAt, endedAt: Date.now(), pathNode,
        });
        const verification = await verifyAfterSubmit(ctx, data.cookie, pathNode, beforeTotalXp);
        done += 1;
        listeningSkippedTotal += listeningSkipped;
        if (result.xpGained != null) xpTotal += result.xpGained; else xpUnknown += 1;
        summaries.push([
          `*Sesi ${sessionNo}* — ✅ ${correct} ❌ ${wrong}`
            + `${skipped ? ` ⏭️ ${skipped}` : ''}`
            + `${listeningSkipped ? ` (🎧 ${listeningSkipped} dilewati)` : ''}`
            + `${result.xpGained != null ? ` • ⭐ +${result.xpGained} XP` : ' • ⭐ XP tidak dilaporkan server'}`,
          ...(verification ? [verification] : []),
          ...lines.slice(0, 12),
          ...(lines.length > 12 ? [`…dan ${lines.length - 12} soal lain`] : []),
        ].join('\n'));
        await sendProgress(
          `🤖 *Auto learn* — sesi ${done}/${total} selesai\n`
          + `⭐ XP dari server sejauh ini: +${xpTotal}`
          + `${xpUnknown ? ` (+${xpUnknown} sesi tanpa laporan XP)` : ''}\nBatal: ketik batal`);
      }
    } catch (error) {
      stopReason = error;
    } finally {
      // Refund limit sesi yang belum selesai disubmit.
      for (let i = done; i < refunds.length; i += 1) await refunds[i]().catch(() => {});
      endLearnSession(SERVICE, state.userId, state);
    }
    const header = stopReason === 'cancelled' ? '🛑 *Auto learn dibatalkan*'
      : stopReason ? '⚠️ *Auto learn berhenti*' : '🎉 *Auto learn selesai!*';
    const reason = stopReason === 'cancelled'
      ? 'Sesi yang sedang berjalan tidak disubmit. Limit sesi yang belum selesai dikembalikan.'
      : stopReason
        ? `${userErrorText(stopReason) || 'Auto learn gagal di tengah jalan.'}\n`
          + `Limit sesi yang belum selesai dikembalikan. Kerjakan manual saja: ${ctx.prefix}duolingo learn`
        : null;
    if (stopReason && stopReason !== 'cancelled' && !userErrorText(stopReason)) {
      console.error('[duolingo] auto', stopReason.message);
    }
    await sendProgress([
      header,
      `🦉 Sesi selesai disubmit: ${done}/${total}`,
      `⭐ Total XP dari server: +${xpTotal}`
        + `${xpUnknown ? ` (${xpUnknown} sesi XP tidak dilaporkan server, cek dashboard)` : ''}`,
      ...(listeningSkippedTotal
        ? [`🎧 Soal dengarkan dilewati (tidak bisa mendengar sekarang): ${listeningSkippedTotal}`] : []),
      `ℹ️ Ini ${finalModeLabel}.`,
      ...(summaries.length ? ['', ...summaries] : []),
      ...(reason ? ['', reason] : []),
      '',
      `Lagi: ${ctx.prefix}duolingo auto • Manual: ${ctx.prefix}duolingo learn • Progress: ${ctx.prefix}duolingo progress`,
    ].join('\n'), true);
  }

  async function startAuto(ctx, rawArgs) {
    const send = sendOf(ctx);
    const tokens = String(rawArgs ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    const practiceMode = tokens.includes('practice') || tokens.includes('latihan');
    const countText = tokens.find((t) => /^\d+$/.test(t)) || '';
    const total = countText === '' ? 1 : Number(countText);
    if (!Number.isInteger(total) || total < 1 || total > 3
      || tokens.some((t) => !/^\d+$/.test(t) && t !== 'practice' && t !== 'latihan')) {
      return send(`❌ Jumlah sesi auto harus 1-3. Contoh: ${ctx.prefix}duolingo auto 2 (lesson terbaru) atau ${ctx.prefix}duolingo auto practice 2 (latihan pengulangan)`);
    }
    let data;
    try { data = stored(ctx); } catch (e) { return send(`❌ ${userErrorText(e) || 'Sesi tidak dapat dibaca. Login ulang.'}`); }
    if (!data) return send(notLoggedIn(ctx.prefix));
    const userId = learnUserId(ctx);
    const existing = getLearnSession(SERVICE, userId);
    if (existing) {
      return send(existing.kind === 'auto'
        ? `🤖 Auto learn sedang berjalan. Batalkan dulu dengan ketik batal atau ${ctx.prefix}duolingo batal`
        : `▶️ Masih ada sesi learn manual berjalan. Selesaikan atau batalkan dulu (${ctx.prefix}duolingo batal), baru auto.`);
    }
    if (Date.now() - (lastUse.get(userId) || 0) < COOLDOWN_MS) {
      return send('⏳ Tunggu sebentar sebelum auto learn lagi.');
    }
    lastUse.set(userId, Date.now());
    // Charge 1 limit per sesi di muka; refund per sesi yang gagal.
    const refunds = [];
    for (let i = 0; i < total; i += 1) {
      const refund = await chargeLimit(ctx, send, { label: 'Duolingo auto', cost: 1 });
      if (!refund) {
        for (const r of refunds) await r().catch(() => {});
        return undefined;
      }
      refunds.push(refund);
    }
    const state = {
      kind: 'auto', jid: ctx.jid, userId, cancelled: false,
      total, expiresAt: Date.now() + LEARN_TTL_MS * total,
    };
    const collision = startLearnSession(SERVICE, userId, state);
    if (collision) {
      for (const r of refunds) await r().catch(() => {});
      return send('▶️ Masih ada sesi learn/auto berjalan. Selesaikan atau batalkan dulu.');
    }
    // Latar belakang: antrean per-chat bebas, ketik batal bisa masuk
    // dan menghentikan sebelum submit.
    const task = runAuto(ctx, state, data, practiceMode, total, refunds);
    task.catch((error) => console.error('[duolingo] auto task', error.message));
    state.task = task;
    return undefined;
  }

  async function run(ctx) {
    const send = sendOf(ctx);
    const prefix = ctx.prefix || '.';
    const input = String(ctx.text ?? '').trim();
    const [firstWord = ''] = input.split(/\s+/);
    const sub = firstWord.toLowerCase();
    const rest = input.slice(firstWord.length).trim();

    if (['help', 'bantuan', 'menu', 'cara'].includes(sub)) {
      return sendButtons(ctx, helpText(prefix), menuButtons(prefix));
    }

    if (sub === 'login') {
      if (await privateOnly(ctx, send, 'Duolingo')) return undefined;
      if (!rest) {
        return send(`👉🏻 *Contoh cookie*: ${prefix}duolingo login jwt_token=...; logged_in=...\n👉🏻 *Contoh password*: ${prefix}duolingo login email@contoh.com passwordkamu\n\nCara ambil cookie:\n1. Buka duolingo.com di browser (sudah login)\n2. DevTools → Application → Cookies → duolingo.com\n3. Salin semua cookie sebagai nama=nilai; nama2=nilai2`);
      }
      if (rest.length > MAX_COOKIE_CHARS) return send('❌ Input login terlalu panjang.');
      try { ctx.sessions?.assertConfigured('Duolingo'); } catch (e) {
        return send(`❌ ${userErrorText(e) || 'sessionSecret belum diatur owner.'}`);
      }
      if (!ctx.sessions) return send('❌ Penyimpanan sesi belum tersedia di bot ini.');
      const looksLikeCookie = /jwt_token\s*=/.test(rest) || rest.includes(';')
        || /^cookie\s*:/i.test(rest) || /^Bearer\s+\S+$/i.test(rest)
        || /^[A-Za-z0-9_-]+={0,2}\.[A-Za-z0-9_-]+={0,2}\.[A-Za-z0-9_-]+={0,2}$/.test(rest);
      try {
        let cookie; let verified;
        if (looksLikeCookie) {
          // Normalisasi dulu (buang segmen rusak), baru verifikasi +
          // simpan bentuk yang sama.
          cookie = api.validateCookie(rest);
          verified = await api.verifyCookie(ctx.net, cookie);
          if (!verified.valid) {
            return send(`❌ Cookie tidak valid: ${verified.reason}\n\n💡 Cara perbaiki:\n1. Pastikan login di duolingo.com di browser\n2. DevTools → Application → Cookies → duolingo.com\n3. Salin semua cookie (harus ada jwt_token)\n4. Coba lagi: ${prefix}duolingo login <cookie_baru>`);
          }
        } else {
          const space = rest.search(/\s/);
          const identifier = space === -1 ? rest : rest.slice(0, space);
          const password = space === -1 ? '' : rest.slice(space).trim();
          if (!password) {
            return send(`❌ Format login belum lengkap.\n👉🏻 Cookie: ${prefix}duolingo login <cookie>\n👉🏻 Password: ${prefix}duolingo login <email/username> <password>`);
          }
          const loggedIn = await api.loginPassword(ctx.net, identifier, password);
          cookie = loggedIn.cookie;
          verified = loggedIn;
        }
        // Pilihan kursus lama dipertahankan saat login ulang.
        let previous = null;
        try { previous = stored(ctx); } catch { previous = null; }
        saveStored(ctx, {
          cookie, username: verified.username,
          ...(previous?.course ? { course: previous.course } : {}),
        });
        return sendButtons(ctx,
          `✅ Login Duolingo berhasil!\nAkun: ${verified.username}\nSesi disimpan terenkripsi untuk akunmu. Hapus pesan login tadi ya.\n\n${formatDuolingoProfile(verified.profile, prefix)}`,
          menuButtons(prefix));
      } catch (error) {
        const msg = userErrorText(error);
        if (!msg) console.error('[duolingo] login', error.message);
        return send(`❌ ${msg || 'Login Duolingo gagal. Coba lagi nanti.'}`);
      }
    }

    if (sub === 'logout') {
      if (await privateOnly(ctx, send, 'Duolingo')) return undefined;
      const removed = ctx.sessions?.del(SERVICE, learnUserId(ctx));
      const state = getLearnSession(SERVICE, learnUserId(ctx));
      if (state?.kind === 'auto') state.cancelled = true;
      if (state) endLearnSession(SERVICE, learnUserId(ctx), state);
      if (!removed) return send('❌ Belum ada sesi Duolingo yang tersimpan.');
      return send('✅ Sesi Duolingo dihapus.');
    }

    if (sub === 'status' || sub === 'akun') {
      const status = ctx.sessions?.status(SERVICE, learnUserId(ctx));
      if (!status?.loggedIn) return send(notLoggedIn(prefix));
      let username = null;
      try { username = stored(ctx)?.username || null; } catch { username = null; }
      const since = status.since
        ? `\nSejak: ${new Date(status.since).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}` : '';
      return sendButtons(ctx,
        `✅ Sudah login ke Duolingo.${username ? `\nAkun: ${username}` : ''}${since}\nSesi tersimpan terenkripsi.`,
        menuButtons(prefix));
    }

    if (sub === 'learn' || sub === 'belajar') {
      const tokens = rest.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const practiceMode = tokens.includes('practice') || tokens.includes('latihan');
      const courseCode = tokens.find((t) => t !== 'practice' && t !== 'latihan') || '';
      return startLearn(ctx, courseCode, practiceMode);
    }
    if (sub === 'auto') return startAuto(ctx, rest);
    if (sub === 'jawab') {
      const state = getLearnSession(SERVICE, learnUserId(ctx));
      if (!state || state.kind !== 'learn' || state.jid !== ctx.jid) {
        return send(`Tidak ada sesi learn aktif. Mulai dengan ${prefix}duolingo learn`);
      }
      return answerLearn(ctx, state, rest);
    }
    if (sub === 'batal' || sub === 'stop' || sub === 'cancel') {
      const state = getLearnSession(SERVICE, learnUserId(ctx));
      if (!state) return send('Tidak ada sesi learn/auto aktif.');
      if (state.kind === 'auto') {
        state.cancelled = true;
        return send('🛑 Membatalkan auto learn… sesi yang sedang berjalan tidak akan disubmit.');
      }
      return cancelLearn(ctx, state);
    }
    if (sub === 'submit') {
      const state = getLearnSession(SERVICE, learnUserId(ctx));
      if (!state || state.kind !== 'learn') return send('Tidak ada sesi learn aktif.');
      if (!state.finished) return send('Lesson belum selesai; jawab soal yang sedang tampil dulu.');
      return finishLearn(ctx, state);
    }

    if (sub === '' || sub === 'dashboard' || sub === 'progress') {
      if (sub === '' && !ctx.sessions?.status(SERVICE, learnUserId(ctx))?.loggedIn) {
        return sendButtons(ctx, helpText(prefix), menuButtons(prefix));
      }
      const title = sub === 'progress' ? '📊 *Progress Duolingo*' : '🦉 *Dashboard Duolingo*';
      return withData(ctx, sub === 'progress' ? 'progress' : 'dashboard', async (cookie) => {
        const profile = await api.getProfile(ctx.net, cookie);
        return { send: () => sendButtons(ctx, formatDuolingoProfile(profile, prefix, title), menuButtons(prefix)) };
      });
    }

    if (sub === 'courses' || sub === 'kursus' || sub === 'course') {
      const choice = rest.trim().toLowerCase();
      if (choice === 'default' || choice === 'aktif') {
        let data = null;
        try { data = stored(ctx); } catch (e) { return send(`❌ ${userErrorText(e) || 'Sesi tidak dapat dibaca.'}`); }
        if (!data) return send(notLoggedIn(prefix));
        const { course, ...keep } = data;
        saveStored(ctx, keep);
        return send(`✅ Pilihan kursus learn dikembalikan ke kursus aktif akunmu (default). Mulai: ${prefix}duolingo learn`);
      }
      return withData(ctx, 'kursus', async (cookie, data) => {
        const profile = await api.getProfile(ctx.net, cookie);
        if (!profile.courses.length) return { unavailable: formatDuolingoCourses(profile) };
        if (choice) {
          const number = Number.parseInt(choice, 10);
          const course = /^\d+$/.test(choice)
            ? profile.courses[number - 1]
            : profile.courses.find((c) => c.learningLanguage === choice);
          if (!course?.learningLanguage || !course?.fromLanguage) {
            return { unavailable: `❌ Kursus "${trunc(choice, 20)}" tidak ditemukan. Pilih nomor 1-${profile.courses.length} dari daftar:\n\n${formatDuolingoCourses(profile, data.course)}` };
          }
          const chosen = {
            learningLanguage: course.learningLanguage,
            fromLanguage: course.fromLanguage,
            title: course.title || languageName(course.learningLanguage),
          };
          saveStored(ctx, { ...data, course: chosen });
          const isActive = course.learningLanguage === profile.learningLanguage
            && course.fromLanguage === profile.fromLanguage;
          return { send: () => sendButtons(ctx,
            `🎯 Kursus learn dipilih: *${chosen.title}* (${languageName(course.learningLanguage)} dari ${languageName(course.fromLanguage)}).\n`
            + (isActive
              ? 'Ini kursus aktif akunmu.'
              : 'Kursus aktif akun Duolingo-mu tidak diubah. Node path terbaru hanya terbaca untuk kursus aktif, '
                + 'jadi learn/auto kursus ini memakai latihan pengulangan (practice); untuk lesson terbarunya, '
                + 'jadikan kursus aktif di aplikasi Duolingo dulu.')
            + `\n\nMulai: ${prefix}duolingo learn • Kembali default: ${prefix}duolingo kursus default`,
            [{ text: '▶️ Learn', id: `${prefix}duolingo learn` }]) };
        }
        const rows = profile.courses.slice(0, 15).map((course, i) => ({
          title: trunc(`🎯 ${i + 1}. ${course.title || languageName(course.learningLanguage)}`, 24),
          description: `${languageName(course.learningLanguage)} dari ${languageName(course.fromLanguage)}`,
          id: `${prefix}duolingo kursus ${i + 1}`,
        }));
        return { send: () => sendList(ctx,
          `${formatDuolingoCourses(profile, data.course)}\n\n`
          + 'Ketuk kursus untuk memilihnya buat learn berikutnya (kursus aktif akun tidak diubah), '
          + `atau ${prefix}duolingo kursus default untuk kembali ke kursus aktif.`,
          rows, 'Pilih kursus') };
      }, { free: Boolean(choice) });
    }

    if (sub === 'achievements' || sub === 'achievement' || sub === 'prestasi') {
      return withData(ctx, 'achievements', async (cookie) => {
        const list = await api.getAchievements(ctx.net, cookie);
        if (!list.length) return { unavailable: formatDuolingoAchievements(list) };
        return { send: () => sendButtons(ctx, formatDuolingoAchievements(list), menuButtons(prefix)) };
      });
    }

    if (sub === 'leaderboard' || sub === 'peringkat') {
      return withData(ctx, 'leaderboard', async (cookie) => {
        const board = await api.getLeaderboard(ctx.net, cookie);
        if (!board.available) return { unavailable: `🏆 *Duolingo Leaderboard*\n\n${board.message}` };
        const lines = ['🏆 *Duolingo Leaderboard*', '',
          ...board.entries.slice(0, 10).map((e, i) => `${i + 1}. ${trunc(e.name, 40)} — XP ${show(e.xp)}`)];
        return { send: () => sendButtons(ctx, lines.join('\n'), menuButtons(prefix)) };
      });
    }

    if (sub === 'stories' || sub === 'story' || sub === 'cerita') {
      return withData(ctx, 'stories', async (cookie) => {
        const result = await api.getStories(ctx.net, cookie);
        if (!result.available) return { unavailable: `📖 *Duolingo Stories*\n\n${result.message}` };
        const lines = ['📖 *Duolingo Stories*', '',
          ...result.stories.slice(0, 10).map((s, i) => `${i + 1}. ${trunc(s.title, 60)} (${languageName(s.language)})`)];
        return { send: () => sendButtons(ctx, lines.join('\n'), menuButtons(prefix)) };
      });
    }

    return send(`❌ Perintah tidak dikenal: ${trunc(sub, 40)}\nKetik ${prefix}duolingo help untuk daftar perintah.`);
  }

  // Jawaban ketik learn / batal auto: hanya sesi aktif pengirim di
  // chat itu; command/tap tombol (prefix asli) diabaikan di sini
  // karena dispatch menanganinya sebagai command.
  async function onMessage(ctx) {
    const text = String(ctx.text ?? '').trim();
    if (!text || (ctx.prefix && text.startsWith(ctx.prefix))) return;
    const state = getLearnSession(SERVICE, learnUserId(ctx));
    if (!state || state.jid !== ctx.jid) return;
    if (state.kind === 'auto') {
      if (/^(batal|stop|cancel)$/i.test(text)) {
        state.cancelled = true;
        await sendOf(ctx)('🛑 Membatalkan auto learn… sesi yang sedang berjalan tidak akan disubmit.');
      }
      return;
    }
    if (state.finished) return;
    if (/^(batal|stop|cancel)$/i.test(text)) return cancelLearn(ctx, state);
    return answerLearn(ctx, state, text);
  }

  return { commands: ['duolingo', 'duo'], run, onMessage };
}

export default createDuolingoPlugin();
