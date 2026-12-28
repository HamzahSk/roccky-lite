// commands: busuu
// category: explore
// description: Busuu dashboard, kursus, progress, learn interaktif (login cookie chat pribadi)
// hooks: message
// Busuu (.busuu) lite: dashboard, kursus, progress, dan learn interaktif
// memakai cookie sesi pengguna sendiri (terenkripsi ctx.sessions).
// `.busuu learn` mengambil lesson berikutnya, mengirim exercise satu-satu
// (tombol/list + jawaban ketik lewat hook onMessage), menilai jawaban
// yang dipilih pengguna, lalu mensubmit jawaban itu ke Busuu
// (lib/net/scrapers/busuu.js) sampai lesson selesai — progress naik,
// keputusan user; bukan auto-answer. Tipe exercise yang tidak bisa
// dikerjakan lewat chat (speaking, roleplay, match-up, dll.) dilewati
// dengan jujur dan tidak disubmit sebagai benar.
//
// Limit pola sumber (limit:1 di roccky_bot, refund bila handler gagal):
// dashboard/kursus/progress/learn kena 1 limit, refund penuh bila gagal
// sebelum hasil terkirim. Login/akun/logout/batal/jawab + jawaban ketik
// gratis (di sumber jawaban ketik lewat passive event juga tidak kena
// limit listener). Sesi learn aktif satu per user (learn-shared),
// timeout 15 menit diperpanjang tiap jawaban, hanya di chat tempat
// learn dimulai.
import {
  busuuMe, busuuUserUuid, busuuCourses, busuuProgress, busuuDashboard,
  busuuNextLesson, busuuSubmitExercise, busuuSubmitFinished, busuuSessionId,
  gradeBusuuAnswer, parseBusuuCookieInput, validateBusuuCookie, busuuMediaUrl,
} from '../../lib/net/scrapers/busuu.js';
import {
  learnUserId, privateOnly, chargeLimit,
  getLearnSession, startLearnSession, endLearnSession,
} from '../../lib/core/learn-shared.js';
import { exploreContext, trunc } from '../../lib/media/media-command-helpers.js';
import { convertMedia, probeDuration } from '../../lib/media/ffmpeg.js';

const LEARN_TTL_MS = 15 * 60 * 1000;
const MEDIA_MAX_BYTES = 16 * 1024 * 1024;
const LANGUAGE_NAMES = {
  en: 'Inggris', es: 'Spanyol', fr: 'Prancis', de: 'Jerman', it: 'Italia',
  pt: 'Portugis', ru: 'Rusia', ja: 'Jepang', zh: 'Mandarin', ar: 'Arab',
  ko: 'Korea', tr: 'Turki', pl: 'Polandia', id: 'Indonesia',
};
const languageName = (code) => LANGUAGE_NAMES[code] || String(code || '').toUpperCase();

// Transcode video soal ke H.264/AAC yuv420p faststart maks 720p lewat
// antrean ffmpeg lite (1 job). WhatsApp menolak sebagian file asli
// Busuu ("something is wrong with the video file"), jadi jangan kirim
// mentah: gagal transcode = video dilewati dengan catatan jujur.
async function defaultConvertVideo(ctx, inputPath) {
  const converted = await convertMedia({
    inputs: [{ path: inputPath }],
    outputArgs: [
      '-vf', "scale='min(720,iw)':-2,format=yuv420p",
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '26',
      '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart',
    ],
    ext: 'mp4',
    timeoutMs: 120_000,
    maxOutputBytes: Math.min(ctx.config?.mediaMaxBytes || MEDIA_MAX_BYTES, MEDIA_MAX_BYTES),
  });
  const seconds = await probeDuration(converted.path).catch(() => null);
  return {
    path: converted.path,
    seconds: seconds ? Math.round(seconds) : undefined,
    cleanup: converted.cleanup,
  };
}

export function createBusuuPlugin(deps = {}) {
  const api = {
    busuuMe, busuuUserUuid, busuuCourses, busuuProgress, busuuDashboard,
    busuuNextLesson, busuuSubmitExercise, busuuSubmitFinished, busuuSessionId,
    ...deps.api,
  };
  const convertVideo = deps.convertVideo || defaultConvertVideo;

  // Konteks per-pesan: sender/helper diturunkan dari ctx dispatch.
  function context(ctx) {
    const h = exploreContext(ctx);
    const { client, jid, ui, prefix } = ctx;
    const userId = learnUserId(ctx);
    const send = h.send;

    const menuText = () => [
      '🦉 *Busuu — Belajar Bahasa*',
      '',
      `${prefix}busuu — dashboard akun`,
      `${prefix}busuu learn [bahasa] — kerjakan lesson berikutnya (jawabanmu disubmit ke Busuu, progress naik)`,
      `${prefix}busuu kursus — daftar kursus kamu`,
      `${prefix}busuu progress [bahasa] — progress & streak`,
      '',
      '*Akun (chat pribadi saja)*',
      `${prefix}busuu login <cookie> — simpan sesi Busuu kamu (terenkripsi)`,
      `${prefix}busuu akun — status login`,
      `${prefix}busuu logout — hapus sesi tersimpan`,
      'Cookie adalah kunci akunmu: jangan bagikan ke siapa pun, hapus pesan cookie setelah login. Cookie hanya dipakai untuk akunmu sendiri ke Busuu.',
    ].join('\n');

    // Tombol maks 3; gagal kirim interaktif -> teks biasa (body sudah
    // memuat fallback command manual).
    const sendButtons = (view, buttons) => ui.sendButtons(client, jid, {
      text: view, footer: 'roccky-lite • Busuu', buttons: buttons.slice(0, 3),
    }).catch(() => send(view));

    const sendList = (view, rows, buttonTitle = 'Pilih') => ui.sendList(client, jid, {
      text: view, footer: 'roccky-lite • Busuu', buttonTitle,
      sections: [{ title: '🦉 Busuu', rows }],
    }).catch(() => send(view));

    // Cookie tersimpan, null bila belum login, undefined bila error
    // session sudah dilaporkan ke user (corrupt dihapus, secret hilang).
    async function sessionCookie() {
      if (!ctx.sessions) {
        await send('❌ Penyimpanan sesi terenkripsi tidak tersedia di bot ini.');
        return undefined;
      }
      try {
        return ctx.sessions.get('busuu', userId);
      } catch (error) {
        if (error?.code === 'SESSION_CORRUPT') {
          ctx.sessions.del('busuu', userId);
          endLearnSession('busuu', userId);
          await send(`❌ Sesi Busuu tersimpan tidak dapat dibaca dan sudah dihapus. Login ulang di chat pribadi: ${prefix}busuu login <cookie>`);
          return undefined;
        }
        await send(`❌ ${error?.userError ? error.message : 'Sesi Busuu tidak dapat dibaca. Coba lagi nanti.'}`);
        return undefined;
      }
    }

    async function requireCookie() {
      const cookie = await sessionCookie();
      if (cookie === undefined) return null;
      if (!cookie) {
        await send(ctx.isGroup
          ? `🔒 Kamu belum login Busuu. Login di chat pribadi: ${prefix}busuu login <cookie>`
          : `👤 Kamu belum login Busuu.\nLogin: ${prefix}busuu login <cookie>\n\n${menuText()}`);
        return null;
      }
      return cookie;
    }

    // Error Busuu/session yang pesannya aman untuk user. Sesi kedaluwarsa
    // dihapus sekalian agar user tidak berputar di error yang sama.
    async function handleKnownError(error) {
      if (error?.code === 'SESSION_EXPIRED') {
        ctx.sessions?.del('busuu', userId);
        endLearnSession('busuu', userId);
        await send(`❌ Sesi Busuu kamu sudah kedaluwarsa atau tidak valid dan sudah dihapus. Login ulang di chat pribadi: ${prefix}busuu login <cookie>`);
        return true;
      }
      if (error?.userError || error?.name === 'BusuuError' || error?.name === 'SessionError') {
        await send(`❌ ${error.message}`);
        return true;
      }
      return false;
    }

    // Jalankan work dengan charge 1 limit; gagal -> refund + pesan jujur.
    async function withCharge(label, work) {
      const refund = await chargeLimit(ctx, send, { label, cost: 1 });
      if (!refund) return undefined;
      try {
        return await work(refund);
      } catch (error) {
        await refund();
        if (!await handleKnownError(error)) {
          console.error('[lite] busuu gagal:', error?.message);
          await send('❌ Busuu gagal dihubungi dari server ini. Limit kamu dikembalikan, coba lagi nanti ya.');
        }
        return undefined;
      }
    }

    // --- media soal ---------------------------------------------------
    // Audio -> voice note terpisah (sendMedia lite mengonversi ke
    // OGG/Opus bila perlu). Gambar pertama -> header card pesan soal.
    // Video pertama -> transcode H.264 lalu media caption soal + pesan
    // tombol menyusul (card lite hanya header gambar). Media visual
    // tambahan dikirim terpisah. Kegagalan media tidak menggagalkan
    // soal teksnya; yang gagal dicatat jujur di note.
    async function prepareExerciseMedia(exercise) {
      let headerImageUrl = null;
      let headerVideo = null; // { path, seconds, cleanup }
      let note = '';
      const maxBytes = Math.min(ctx.config?.mediaMaxBytes || MEDIA_MAX_BYTES, MEDIA_MAX_BYTES);
      for (const media of exercise.media ?? []) {
        const url = busuuMediaUrl(media.url);
        if (!url) continue;
        let spool = null;
        try {
          if (media.type === 'image' && !headerImageUrl && !headerVideo) {
            // Header card: resolver thumbnail lite yang spool+resize;
            // gagal pun card jatuh ke teks+tombol.
            headerImageUrl = url;
            continue;
          }
          spool = await ctx.net.spool(url, { maxBytes, timeoutMs: 60_000 });
          if (media.type === 'audio') {
            await ui.sendMedia(client, jid, { type: 'vn', media: spool.path });
          } else if (media.type === 'video' && !headerVideo && !headerImageUrl) {
            headerVideo = await convertVideo(ctx, spool.path);
          } else if (media.type === 'video') {
            const converted = await convertVideo(ctx, spool.path);
            try {
              await ui.sendMedia(client, jid, {
                type: 'video', media: converted.path, mimetype: 'video/mp4',
                seconds: converted.seconds,
              });
            } finally { converted.cleanup?.(); }
          } else if (media.type === 'image') {
            await ui.sendMedia(client, jid, {
              type: 'image', media: spool.path,
              mimetype: spool.contentType || undefined,
            });
          }
        } catch (error) {
          console.error('[lite] busuu media gagal:', media.type, error?.message);
          if (media.type === 'video') {
            note += '\n⚠️ Video soal tidak bisa dimuat dengan format yang bisa diputar WhatsApp, jadi dilewati. Soal tetap bisa dikerjakan.';
          } else if (media.type === 'audio') {
            note += '\n⚠️ Audio soal gagal dimuat, jadi dilewati. Soal tetap bisa dikerjakan dari teksnya.';
          }
        } finally {
          spool?.cleanup();
        }
      }
      return { headerImageUrl, headerVideo, note };
    }

    // Kirim satu tampilan soal: buttons (<=3) atau list (>3 pilihan),
    // dengan header gambar (card) / video (caption + tombol menyusul)
    // bila ada. Semua jalur punya fallback teks.
    async function sendExerciseView({ heading, body, buttons, rows, headerImageUrl, headerVideo }) {
      const view = `${heading}\n\n${body}`;
      const sendChoices = (text) => (rows
        ? sendList(text, rows, 'Pilih jawaban')
        : sendButtons(text, buttons));
      if (headerVideo) {
        try {
          await ui.sendMedia(client, jid, {
            type: 'video', media: headerVideo.path, mimetype: 'video/mp4',
            caption: trunc(view, 1000), seconds: headerVideo.seconds,
          });
          return await sendChoices('👆 Soal di atas — ketuk tombol atau ketik jawabanmu di chat ini.');
        } catch (error) {
          console.error('[lite] busuu video header gagal:', error?.message);
          return sendChoices(`${view}\n⚠️ Video soal gagal dikirim, soal teksnya tetap bisa dikerjakan.`);
        } finally {
          headerVideo.cleanup?.();
        }
      }
      if (headerImageUrl) {
        try {
          return await ui.sendCard(client, jid, {
            title: trunc(heading.replace(/\*/g, ''), 60),
            body, footer: 'roccky-lite • Busuu',
            thumbnailUrl: headerImageUrl, net: ctx.net,
            buttons: rows ? undefined : buttons.slice(0, 3),
            list: rows ? { buttonTitle: 'Pilih jawaban', sections: [{ title: '🦉 Busuu', rows }] } : undefined,
          });
        } catch (error) {
          console.error('[lite] busuu card header gagal:', error?.message);
          return sendChoices(view);
        }
      }
      return sendChoices(view);
    }

    // --- learn ----------------------------------------------------------
    const flatExercises = (state) => state.lesson.activities.flatMap((activity) => activity.exercises
      .map((exercise) => ({ activity, exercise })));

    async function finishLesson(state) {
      const graded = state.graded;
      const score = graded ? Math.round((state.correct / graded) * 100) : 100;
      let progressLine = '';
      const cookie = await sessionCookie().catch(() => null);
      if (cookie) {
        try {
          const me = state.me || await api.busuuMe(ctx.net, cookie);
          await api.busuuSubmitFinished(ctx.net, cookie, {
            me,
            language: state.lesson.language,
            objectiveId: state.lesson.objectiveId,
            unitId: state.lesson.unitId,
            unitType: state.lesson.unitType,
            activityId: state.lesson.activities[0]?.id,
            activityType: state.lesson.activities[0]?.type,
            startedAt: state.startedAt,
            totalAttempts: graded,
            successfulAttempts: state.correct,
          });
          const progress = await api.busuuProgress(ctx.net, cookie, me, state.lesson.language);
          progressLine = `\n📈 Progress ${languageName(state.lesson.language)}: ${progress.completed}/${progress.entries} selesai`
            + (progress.completedLessons
              ? ` • lesson selesai: ${progress.completedLessons.totalUnique} (hari ini ${progress.completedLessons.today})`
              : '');
        } catch (error) {
          console.error('[lite] busuu finish gagal:', error?.message);
          progressLine = '\n⚠️ Lesson selesai di chat, tapi konfirmasi penyelesaian ke Busuu gagal. Cek progress di aplikasi Busuu.';
        }
      }
      endLearnSession('busuu', userId, state);
      const view = [
        '🎉 *Lesson selesai!*',
        `📚 ${state.lesson.objectiveTitle || 'Lesson Busuu'}`,
        `✅ Benar ${state.correct}/${graded} (${score}%)${state.skipped ? ` • dilewati ${state.skipped} (tidak didukung di chat)` : ''}`,
        progressLine.trim(),
        '',
        `Lanjut lesson berikutnya: ${prefix}busuu learn`,
      ].filter(Boolean).join('\n');
      return sendButtons(view, [
        { text: '▶️ Lesson Berikutnya', id: `${prefix}busuu learn` },
        { text: '📊 Progress', id: `${prefix}busuu progress` },
      ]);
    }

    async function sendExercise(state) {
      const items = flatExercises(state);
      while (state.index < items.length && items[state.index].exercise.kind === 'unsupported') {
        state.skipped += 1;
        state.index += 1;
      }
      if (state.index >= items.length) return finishLesson(state);
      const { exercise } = items[state.index];
      // Penomoran hanya menghitung exercise yang benar-benar dikerjakan,
      // supaya tidak melompat saat tipe tak didukung dilewati.
      const supported = items.filter((item) => item.exercise.kind !== 'unsupported');
      const shownIndex = items.slice(0, state.index + 1)
        .filter((item) => item.exercise.kind !== 'unsupported').length;
      const heading = `📚 *${state.lesson.objectiveTitle || 'Lesson Busuu'}* (${shownIndex}/${supported.length})`;
      const { headerImageUrl, headerVideo, note } = await prepareExerciseMedia(exercise);
      const batal = { text: '🛑 Batal', id: `${prefix}busuu batal` };
      if (exercise.kind === 'info') {
        return sendExerciseView({
          heading, headerImageUrl, headerVideo,
          body: `${exercise.prompt}${note}\n\nKetuk Lanjut kalau sudah dibaca.`,
          buttons: [{ text: '▶️ Lanjut', id: `${prefix}busuu jawab lanjut` }, batal],
        });
      }
      if (exercise.kind === 'choice') {
        const lines = exercise.options.map((option, i) => `${i + 1}. ${option.text}`);
        const body = `${exercise.prompt}${note}\n\n${lines.join('\n')}\n\nKetuk tombol atau ketik nomor/jawabannya.`;
        if (exercise.options.length <= 2) {
          return sendExerciseView({
            heading, body, headerImageUrl, headerVideo,
            buttons: [...exercise.options.map((option, i) => ({
              text: trunc(`${i + 1}. ${option.text}`, 24),
              id: `${prefix}busuu jawab ${i + 1}`,
            })), batal],
          });
        }
        return sendExerciseView({
          heading, body, headerImageUrl, headerVideo,
          rows: [...exercise.options.map((option, i) => ({
            title: trunc(`${i + 1}. ${option.text}`, 24),
            description: trunc(option.text, 72),
            id: `${prefix}busuu jawab ${i + 1}`,
          })), { title: '🛑 Batal', description: 'Batalkan sesi learn', id: `${prefix}busuu batal` }],
        });
      }
      // typing
      return sendExerciseView({
        heading, headerImageUrl, headerVideo,
        body: `${exercise.prompt}${note}${exercise.hint ? `\n💡 ${exercise.hint}` : ''}\n\nKetik jawabanmu di chat ini.`,
        buttons: [batal],
      });
    }

    async function answerLearn(rawAnswer) {
      const state = getLearnSession('busuu', userId);
      if (!state || state.chatJid !== jid) {
        return send(`Tidak ada sesi learn aktif di chat ini. Mulai dengan ${prefix}busuu learn`);
      }
      if (state.busy) return send('⏳ Jawaban sebelumnya masih disubmit ke Busuu, tunggu sebentar ya.');
      const items = flatExercises(state);
      const current = items[state.index];
      if (!current) return finishLesson(state);
      const { activity, exercise } = current;
      const graded = gradeBusuuAnswer(exercise, rawAnswer);
      if (graded.error) return send(graded.error);

      const cookie = await sessionCookie();
      if (!cookie) {
        endLearnSession('busuu', userId, state);
        return send(`❌ Sesi Busuu tidak tersedia, learn dibatalkan. Login ulang: ${prefix}busuu login <cookie>`);
      }
      state.busy = true;
      try {
        const me = state.me || await api.busuuMe(ctx.net, cookie);
        state.me = me;
        if (!state.userUuid) {
          state.userUuid = await api.busuuUserUuid(ctx.net, cookie).catch(() => null);
        }
        await api.busuuSubmitExercise(ctx.net, cookie, {
          me,
          userUuid: state.userUuid,
          language: state.lesson.language,
          courseId: state.lesson.courseId,
          packLevelId: state.lesson.packLevelId,
          objectiveId: state.lesson.objectiveId,
          activityId: activity.id,
          activityType: activity.type,
          exercise,
          order: state.index + 1,
          sessionId: state.sessionId,
          passed: graded.passed,
          inputText: graded.inputText,
          entityId: graded.entityId,
          startedAt: state.exerciseStartedAt,
        });
      } catch (error) {
        if (!await handleKnownError(error)) {
          console.error('[lite] busuu submit gagal:', error?.message);
          await send('❌ Jawaban gagal disubmit ke Busuu, soal yang sama belum maju. Coba jawab lagi sebentar lagi.');
        }
        return undefined;
      } finally {
        state.busy = false;
      }

      if (graded.passed !== null) {
        state.graded += 1;
        if (graded.passed) state.correct += 1;
      }
      state.index += 1;
      state.exerciseStartedAt = Date.now();
      state.expiresAt = Date.now() + LEARN_TTL_MS;
      if (graded.passed !== null) {
        await send(graded.passed
          ? '✅ Benar!'
          : `❌ Kurang tepat. Jawaban benar: *${exercise.correctText}*${exercise.explanation ? `\n💡 ${exercise.explanation}` : ''}`);
      }
      return sendExercise(state);
    }

    return {
      h, send, menuText, sendButtons, sendList, sessionCookie, requireCookie,
      handleKnownError, withCharge, answerLearn, sendExercise, userId,
    };
  }

  async function run(ctx) {
    const c = context(ctx);
    const { send, menuText, sendButtons, sendList } = c;
    const { prefix } = ctx;
    const arg = c.h.arg;
    const tokens = c.h.tokens;
    const sub = (tokens[0] || '').toLowerCase();
    const rest = arg.slice((tokens[0] || '').length).trim();
    const restWords = tokens.slice(1);

    try {
      if (['bantuan', 'help', 'menu'].includes(sub)) return send(menuText());

      if (['login', 'akun', 'status', 'logout'].includes(sub)) {
        if (await privateOnly(ctx, send, 'Busuu')) return undefined;
        if (!ctx.sessions) return send('❌ Penyimpanan sesi terenkripsi tidak tersedia di bot ini.');
        if (sub === 'login') {
          if (!rest) {
            return send(`👉🏻 *Contoh*: ${prefix}busuu login nama=FAKE-COOKIE; nama2=FAKE-COOKIE-2\nKirim header Cookie lengkap (atau JSON Cookie-Editor) dari akun Busuu kamu sendiri. Cookie adalah kunci akun: jangan bagikan ke siapa pun dan hapus pesan cookie setelah login.`);
          }
          // Validasi format dulu, verifikasi ke Busuu, baru simpan —
          // cookie buruk tidak menyentuh sesi lama.
          const cookie = validateBusuuCookie(parseBusuuCookieInput(rest));
          ctx.sessions.assertConfigured('login Busuu');
          await api.busuuMe(ctx.net, cookie);
          ctx.sessions.set('busuu', c.userId, cookie);
          return sendButtons(
            '✅ Login Busuu berhasil, sesi tersimpan terenkripsi untuk akunmu. Segera hapus pesan berisi cookie tadi.\n\nMulai belajar sekarang?',
            [
              { text: '▶️ Learn', id: `${prefix}busuu learn` },
              { text: '🦉 Dashboard', id: `${prefix}busuu` },
            ],
          );
        }
        if (sub === 'logout') {
          const removed = ctx.sessions.del('busuu', c.userId);
          endLearnSession('busuu', c.userId);
          return send(removed
            ? '✅ Sesi Busuu kamu sudah dihapus dari bot.'
            : 'Kamu memang belum login Busuu.');
        }
        const status = ctx.sessions.status('busuu', c.userId);
        return send(status.loggedIn
          ? `✅ Kamu login Busuu${status.since ? ` sejak ${new Date(status.since).toLocaleString('id-ID')}` : ''}.`
          : `👤 Kamu belum login Busuu. Login: ${prefix}busuu login <cookie>`);
      }

      if (sub === 'batal' || sub === 'cancel') {
        const state = getLearnSession('busuu', c.userId);
        if (state) endLearnSession('busuu', c.userId, state);
        return send(state
          ? '🛑 Sesi learn dibatalkan. Jawaban yang sudah disubmit tetap tercatat di Busuu.'
          : 'Tidak ada sesi learn aktif.');
      }
      if (sub === 'jawab') return c.answerLearn(rest);

      if (sub === 'learn' || sub === 'belajar') {
        const cookie = await c.requireCookie();
        if (!cookie) return undefined;
        const existing = getLearnSession('busuu', c.userId);
        if (existing) {
          return send(existing.chatJid === ctx.jid
            ? `📚 Sesi learn Busuu masih aktif di chat ini. Lanjutkan soal terakhir, atau batalkan dulu: ${prefix}busuu batal`
            : `📚 Sesi learn Busuu masih aktif di chat lain. Batalkan dulu dari chat mana pun: ${prefix}busuu batal`);
        }
        return c.withCharge('Busuu learn', async (refund) => {
          const me = await api.busuuMe(ctx.net, cookie);
          const language = (restWords[0] || me.learningDefault || 'en').toLowerCase();
          if (!/^[a-z]{2,3}(-[a-z]{2})?$/.test(language)) {
            await refund();
            return send(`❌ Kode bahasa "${trunc(language, 16)}" tidak valid. Contoh: ${prefix}busuu learn es`);
          }
          const lesson = await api.busuuNextLesson(ctx.net, cookie, me, { language });
          const supported = lesson.activities
            .reduce((sum, a) => sum + a.exercises.filter((e) => e.kind !== 'unsupported').length, 0);
          if (!supported) {
            await refund();
            return send('⚠️ Lesson berikutnya tidak punya exercise yang bisa dikerjakan lewat chat (mis. speaking/roleplay). Kerjakan di aplikasi Busuu, lalu coba learn lagi. Limit dikembalikan.');
          }
          const state = {
            chatJid: ctx.jid,
            lesson,
            me,
            index: 0,
            correct: 0,
            graded: 0,
            skipped: 0,
            busy: false,
            sessionId: api.busuuSessionId(),
            userUuid: await api.busuuUserUuid(ctx.net, cookie).catch(() => null),
            startedAt: Date.now(),
            exerciseStartedAt: Date.now(),
            expiresAt: Date.now() + LEARN_TTL_MS,
          };
          if (startLearnSession('busuu', c.userId, state)) {
            await refund();
            return send(`📚 Sesi learn Busuu sudah aktif. Batalkan dulu: ${prefix}busuu batal`);
          }
          try {
            await send(`🦉 *Lesson ${languageName(language)} ${lesson.level?.toUpperCase() || ''}*\n📚 ${lesson.objectiveTitle || lesson.unitTitle || 'Lesson Busuu'}\n🧩 ${lesson.exerciseCount} exercise${lesson.points ? ` • ${lesson.points} poin` : ''}\n\nJawabanmu akan disubmit ke Busuu. Batal kapan saja: ${prefix}busuu batal`);
            return await c.sendExercise(state);
          } catch (error) {
            // Soal pertama gagal terkirim sebelum ada jawaban: batalkan
            // sesi + refund agar user tidak terkunci sesi hantu.
            endLearnSession('busuu', c.userId, state);
            throw error;
          }
        });
      }

      if (sub === 'kursus' || sub === 'courses') {
        const cookie = await c.requireCookie();
        if (!cookie) return undefined;
        return c.withCharge('Busuu kursus', async () => {
          const me = await api.busuuMe(ctx.net, cookie);
          const courses = await api.busuuCourses(ctx.net, cookie, me);
          const owned = courses.filter((course) => course.owned);
          const lines = owned.map((course) => `• *${languageName(course.language)}* (${course.language})${course.fluency ? ` — ${course.fluency}` : ''}${course.language === me.learningDefault ? ' ⭐ aktif' : ''}`);
          const view = `🦉 *Kursus Busuu Kamu*\n\n${lines.join('\n') || 'Belum ada kursus.'}\n\nLearn bahasa tertentu: ${prefix}busuu learn <kode> (mis. ${prefix}busuu learn es)`;
          if (owned.length > 2) {
            return sendList(view, owned.slice(0, 10).map((course) => ({
              title: trunc(`▶️ ${languageName(course.language)}`, 24),
              description: `${course.language}${course.fluency ? ` • ${course.fluency}` : ''}`,
              id: `${prefix}busuu learn ${course.language}`,
            })), 'Pilih kursus');
          }
          return sendButtons(view, owned.map((course) => ({
            text: trunc(`▶️ ${languageName(course.language)}`, 24),
            id: `${prefix}busuu learn ${course.language}`,
          })));
        });
      }

      if (sub === 'progress') {
        const cookie = await c.requireCookie();
        if (!cookie) return undefined;
        return c.withCharge('Busuu progress', async (refund) => {
          const me = await api.busuuMe(ctx.net, cookie);
          const language = (restWords[0] || me.learningDefault || 'en').toLowerCase();
          if (!/^[a-z]{2,3}(-[a-z]{2})?$/.test(language)) {
            await refund();
            return send(`❌ Kode bahasa "${trunc(language, 16)}" tidak valid. Contoh: ${prefix}busuu progress es`);
          }
          const progress = await api.busuuProgress(ctx.net, cookie, me, language);
          const percent = progress.entries ? Math.round((progress.completed / progress.entries) * 100) : 0;
          const view = [
            `📊 *Progress Busuu ${languageName(language)}*`,
            `✅ Selesai: ${progress.completed}/${progress.entries} (${percent}%)`,
            progress.completedLessons ? `📚 Lesson selesai: ${progress.completedLessons.totalUnique} (hari ini ${progress.completedLessons.today})` : null,
            progress.streak ? `🔥 Streak: ${progress.streak.streak} hari (terbaik ${progress.streak.latestStreak})` : null,
            me.exercisesDone !== null && me.exercisesDone !== undefined ? `🧩 Exercise dikerjakan: ${me.exercisesDone}` : null,
          ].filter(Boolean).join('\n');
          return sendButtons(view, [
            { text: '▶️ Learn', id: `${prefix}busuu learn ${language}` },
            { text: '📚 Kursus', id: `${prefix}busuu kursus` },
          ]);
        });
      }

      if (!arg) {
        // Dashboard bila sudah login; menu bila belum (gratis).
        const cookie = await c.sessionCookie();
        if (cookie === undefined) return undefined;
        if (!cookie) return send(menuText());
        return c.withCharge('Busuu dashboard', async () => {
          const { me, language, owned, progress } = await api.busuuDashboard(ctx.net, cookie);
          const percent = progress.entries ? Math.round((progress.completed / progress.entries) * 100) : 0;
          const view = [
            '🦉 *Dashboard Busuu*',
            `⭐ Kursus aktif: ${languageName(language)}${me.isPremium ? ' • Premium' : ''}`,
            `📊 Progress: ${progress.completed}/${progress.entries} (${percent}%)`,
            progress.streak ? `🔥 Streak: ${progress.streak.streak} hari` : null,
            progress.completedLessons ? `📚 Lesson selesai hari ini: ${progress.completedLessons.today}` : null,
            `🌍 Bahasa dimiliki: ${owned.map((course) => languageName(course.language)).join(', ') || '-'}`,
            '',
            'Mau belajar sekarang? Jawabanmu disubmit ke Busuu, progress naik.',
          ].filter(Boolean).join('\n');
          return sendButtons(view, [
            { text: '▶️ Learn', id: `${prefix}busuu learn` },
            { text: '📚 Kursus', id: `${prefix}busuu kursus` },
            { text: '📊 Progress', id: `${prefix}busuu progress` },
          ]);
        });
      }

      return send(menuText());
    } catch (error) {
      if (!await c.handleKnownError(error)) {
        console.error('[lite] busuu gagal:', error?.message);
        await send('❌ Busuu gagal dihubungi dari server ini. Coba lagi nanti ya.');
      }
      return undefined;
    }
  }

  // Jawaban ketik saat sesi learn aktif milik pengirim di chat itu.
  // Hook dipanggil sebelum dispatch untuk semua pesan: abaikan teks
  // berawalan prefix bot asli (command + tap tombol/list yang id-nya
  // ".busuu ..."), abaikan chat/pengirim tanpa sesi. Pelajaran bug
  // sumber: jangan turunkan prefix dari huruf pertama body.
  async function onMessage(ctx) {
    const text = String(ctx.text || '').trim();
    if (!text || text.length > 500) return;
    if (ctx.prefix && text.startsWith(ctx.prefix)) return;
    const state = getLearnSession('busuu', learnUserId(ctx));
    if (!state || state.chatJid !== ctx.jid || state.busy) return;
    const items = state.lesson.activities.flatMap((activity) => activity.exercises);
    const current = items[state.index];
    if (!current || current.kind === 'unsupported') return;
    // Soal info hanya maju dengan kata lanjut eksplisit, supaya obrolan
    // biasa di grup tidak menggeser materi tanpa sengaja.
    if (current.kind === 'info' && !/^(lanjut|next|ok|oke)$/i.test(text)) return;
    const c = context(ctx);
    try {
      await c.answerLearn(text);
    } catch (error) {
      console.error('[lite] busuu jawaban ketik gagal:', error?.message);
      await c.send('❌ Jawaban gagal diproses. Coba lagi, atau batalkan: '
        + `${ctx.prefix}busuu batal`).catch(() => {});
    }
  }

  return { commands: ['busuu'], category: 'explore', run, onMessage };
}

export default createBusuuPlugin();
