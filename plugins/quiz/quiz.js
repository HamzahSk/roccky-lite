// commands: brainout, caklontong, heroff, heroml, jkt48, drakor, riddle, whatanimal, whatchemistry, whatcountry, whatfilm, whatflag, whatfood, whatlyric, whatpicture, whatprofession, whatword, whoami, cluebrain, cluecak, clueff, clueml, cluejkt, cluedrakor, clueriddle, clueanimal, cluechemistry, cluecountry, cluefilm, clueflag, cluefood, cluelyric, cluepicture, clueprofession, clueword, cluewho, skipbrain, skipcak, skipff, skipml, skipjkt, skipdrakor, skipriddle, skipanimal, skipchemistry, skipcountry, skipfilm, skipflag, skipfood, skiplyric, skippicture, skipprofession, skipword, skipwho, tebakff, tebakml, tekateki, tebakhewan, tebakkimia, tebaknegara, tebakfilm, tebakbendera, tebakmakanan, tebaklirik, tebakgambar, tebakprofesi, tebakkata, siapaaku, jawab
// category: quiz
// description: 18 kuis tebak + clue/skip, hadiah limit/xp
// hooks: message
// Port _quiz-registry.js + lib/components/quiz-factory.js roccky_bot:
// 18 kuis data-driven satu handler. Data JSON di ../../data/quiz/*.json
// (relatif file plugin ini di plugins/quiz/, jadi folder data/ wajib ikut saat deploy
// plugin eksternal) di-load LAZY per kuis saat pertama dimainkan dan
// di-cache maks 3 kuis — startup/idle tidak menyentuh data sama sekali.
// Sesi per chat di state host key `quiz:<jid>` (key yang sama dengan
// math/tebak di fun.js) + timestamp kedaluwarsa, tanpa timer per soal:
// timeout baru ketahuan saat command berikutnya di chat itu.
// CATATAN INTEGRASI: command `jawab` didaftarkan juga di sini (menimpa
// fun.js, loader mencatat bentrok) karena hadiah limit/xp kuis hanya
// bisa diberikan handler yang menerima jawaban; perilaku jawab untuk
// sesi math/tebak fun.js direplikasi persis di bawah. Bersihnya: hapus
// `jawab` dari header+export fun.js (file batch lain, bukan file ini).
// Jawaban teks polos/reply (tanpa .jawab) diterima lewat onMessage —
// host hanya memanggil hook untuk pesan grup mirip-link secara default,
// jadi jalur itu aktif penuh bila features.hooksAllMessages=true;
// jalur .jawab selalu jalan di grup maupun private.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TTL_MS = 2 * 60 * 1000; // sumber 60 dtk; lite 2 mnt biar tidak buru-buru
const ENERGY_COST = 15; // sama seperti energy:15 di quiz-factory sumber
const CLUE_COST = 1; // limit:1 di clue sumber
const MAX_CLUES = 3;
const CACHE_MAX = 3; // LRU GameData sumber juga maks 3

// [command, file, clue, skip, judul, emoji, fieldSoal, fieldJawaban,
//  fieldGambar, soalTetap/template, alias]
const QUIZZES = [
  ['brainout', 'brainout.json', 'cluebrain', 'skipbrain', 'BRAINOUT', '🧠', 'pertanyaan', 'jawaban'],
  ['caklontong', 'caklontong.json', 'cluecak', 'skipcak', 'CAK LONTONG', '💭', 'pertanyaan', 'jawaban'],
  ['heroff', 'heroff.json', 'clueff', 'skipff', 'HERO FF', '👤', null, 'jawaban', 'img', 'Hero apa ini?', 'tebakff'],
  ['heroml', 'heroml.json', 'clueml', 'skipml', 'HERO ML', '👤', null, 'name', 'image', 'Hero apa ini?', 'tebakml'],
  ['jkt48', 'jkt48.json', 'cluejkt', 'skipjkt', 'JKT48', '🙆', null, 'jawaban', 'img', 'Siapa member ini?'],
  ['drakor', 'koreandrama.json', 'cluedrakor', 'skipdrakor', 'KOREAN DRAMA', '💕', 'deskripsi', 'jawaban', 'img'],
  ['riddle', 'riddle.json', 'clueriddle', 'skipriddle', 'RIDDLE', '🔎', 'pertanyaan', 'jawaban', null, null, 'tekateki'],
  ['whatanimal', 'whatanimal.json', 'clueanimal', 'skipanimal', 'WHAT ANIMAL', '🐱', 'soal', 'jawaban', null, null, 'tebakhewan'],
  ['whatchemistry', 'whatchemistry.json', 'cluechemistry', 'skipchemistry', 'WHAT CHEMISTRY', '🧪', 'lambang', 'unsur', null, 'Unsur dengan lambang *{q}* adalah?', 'tebakkimia'],
  ['whatcountry', 'whatcountry.json', 'cluecountry', 'skipcountry', 'WHAT COUNTRY', '🗺️', 'soal', 'jawaban', null, null, 'tebaknegara'],
  ['whatfilm', 'whatfilm.json', 'cluefilm', 'skipfilm', 'WHAT FILM', '🎥', 'soal', 'jawaban', null, null, 'tebakfilm'],
  ['whatflag', 'whatflag.json', 'clueflag', 'skipflag', 'WHAT FLAG', '🇮🇩', null, 'name', 'img', 'Bendera negara apa ini?', 'tebakbendera'],
  ['whatfood', 'whatfood.json', 'cluefood', 'skipfood', 'WHAT FOOD', '🍽️', 'deskripsi', 'jawaban', 'img', null, 'tebakmakanan'],
  ['whatlyric', 'whatlyric.json', 'cluelyric', 'skiplyric', 'WHAT LYRIC', '🎼', 'soal', 'jawaban', null, null, 'tebaklirik'],
  ['whatpicture', 'whatpicture.json', 'cluepicture', 'skippicture', 'WHAT PICTURE', '🖼️', 'deskripsi', 'jawaban', 'img', null, 'tebakgambar'],
  ['whatprofession', 'whatprofession.json', 'clueprofession', 'skipprofession', 'WHAT PROFESSION', '👩‍🚒', 'soal', 'jawaban', null, null, 'tebakprofesi'],
  ['whatword', 'whatword.json', 'clueword', 'skipword', 'WHAT WORD', '💬', 'acak', 'jawaban', null, 'Susun huruf ini jadi kata: *{q}*', 'tebakkata'],
  ['whoami', 'whoami.json', 'cluewho', 'skipwho', 'WHO AM I', '❔', 'pertanyaan', 'jawaban', null, null, 'siapaaku'],
].map(([command, file, clue, skip, title, emoji, qField, aField, imgField, template, alias]) => ({
  command, file, clue, skip, title, emoji, qField, aField, imgField, template, alias,
}));
const BY_COMMAND = new Map();
for (const q of QUIZZES) {
  BY_COMMAND.set(q.command, q);
  if (q.alias) BY_COMMAND.set(q.alias, q);
  BY_COMMAND.set(q.clue, { ...q, action: 'clue' });
  BY_COMMAND.set(q.skip, { ...q, action: 'skip' });
}

const dataCache = new Map(); // file -> array soal (maks CACHE_MAX)
async function loadQuizData(file) {
  const hit = dataCache.get(file);
  if (hit) { dataCache.delete(file); dataCache.set(file, hit); return hit; }
  // Relatif file plugin (../../data/quiz), fallback cwd untuk dev aneh.
  const candidates = [
    fileURLToPath(new URL(`../../data/quiz/${file}`, import.meta.url)),
    join(process.cwd(), 'data', 'quiz', file),
  ];
  let lastError;
  for (const path of candidates) {
    try {
      const data = JSON.parse(await readFile(path, 'utf8'));
      if (!Array.isArray(data) || !data.length) throw new Error('data kuis kosong');
      dataCache.set(file, data);
      while (dataCache.size > CACHE_MAX) dataCache.delete(dataCache.keys().next().value);
      return data;
    } catch (error) { lastError = error; }
  }
  throw new Error(`data kuis ${file} tidak terbaca (${lastError?.code || lastError?.message || 'error'}) — folder data/quiz wajib ikut ter-deploy di samping plugins/`);
}

const numOf = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
const me = (ctx) => ctx.senderAlt || ctx.sender || ctx.jid;
const todayKey = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Pontianak' }).format(new Date());
const energyOf = (u) => (u.energy == null || u.energyDate !== todayKey()
  ? 100 : Math.max(0, Math.min(100, Number(u.energy) || 0)));
const levelFromXp = (xp) => 1 + Math.floor(Math.sqrt(Math.max(0, Number(xp) || 0) / 100));
const normalize = (s) => String(s || '').toLowerCase().normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// Levenshtein terbatas (pola sumber: >90% benar, >70% hampir).
function similarity(a, b) {
  if (a === b) return 100;
  if (!a || !b) return 0;
  const maxDist = Math.max(2, Math.ceil(Math.max(a.length, b.length) / 2));
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > maxDist) return 0;
    prev = cur;
  }
  return (1 - prev[b.length] / Math.max(a.length, b.length)) * 100;
}

const sessionOf = (ctx) => ctx.state.get(`quiz:${ctx.jid}`);
const isQuizSession = (s) => String(s?.kind || '').startsWith('quiz:');

async function grantReward(ctx, session) {
  const id = me(ctx);
  const fast = Date.now() - session.startedAt <= TTL_MS * 0.2;
  const bonus = fast ? 1 + Math.floor(Math.random() * session.reward) : 0;
  const limitGain = session.reward + bonus;
  const xpGain = session.reward * 10 + bonus * 5;
  await ctx.db.users.inc(id, 'limit', limitGain);
  const after = await ctx.db.users.inc(id, 'xp', xpGain);
  const level = levelFromXp(after.xp);
  let levelUp = '';
  if (level > (after.level || 1)) {
    await ctx.db.users.upsert(id, { level });
    levelUp = `\n🎉 Naik ke *level ${level}*!`;
  }
  return { limitGain, xpGain, bonus, levelUp, limit: after.limit };
}

async function answerQuiz(ctx, guessText, { silentWrong = false } = {}) {
  const { client, jid, prefix } = ctx;
  const send = (content, opts) => client.message.send(jid, content, opts);
  const session = sessionOf(ctx);
  if (!session) {
    if (!silentWrong) await send(`Tidak ada kuis aktif. Mulai: ${prefix}math, ${prefix}tebak, atau ${prefix}brainout (18 kuis: ${prefix}allmenu quiz)`);
    return false;
  }
  if (session.exp < Date.now()) {
    ctx.state.del(`quiz:${jid}`);
    if (!silentWrong) {
      await send(isQuizSession(session)
        ? `🕒 Waktu habis! Jawaban *${session.title}* tadi: *${session.answer}*`
        : `Tidak ada kuis aktif. Mulai: ${prefix}math atau ${prefix}tebak`);
    }
    return false;
  }
  // Sesi math/tebak milik fun.js: perilaku persis aslinya.
  if (!isQuizSession(session)) {
    if (guessText.trim().toLowerCase() === String(session.answer).toLowerCase()) {
      ctx.state.del(`quiz:${jid}`);
      await send('🎉 Benar! Kerja bagus.');
      return true;
    }
    if (!silentWrong) await send('❌ Belum tepat, coba lagi.');
    return false;
  }
  const guess = normalize(guessText);
  const sim = similarity(guess, session.norm);
  if (sim > 90) {
    ctx.state.del(`quiz:${jid}`); // hapus dulu: anti dobel hadiah
    const r = await grantReward(ctx, session);
    const who = me(ctx);
    await send([
      `✅ Benar, @${numOf(who)}! Jawabannya *${session.answer}*.`,
      `🎁 +${r.limitGain} limit${r.bonus ? ` (termasuk bonus cepat +${r.bonus})` : ''} • +${r.xpGain} XP • saldo limit ${r.limit}${r.levelUp}`,
      session.desc ? `📝 ${session.desc}` : null,
    ].filter(Boolean).join('\n'), { mentions: [who] });
    return true;
  }
  if (sim > 70) {
    await send('🤏 Hampir! Sedikit lagi.');
    return false;
  }
  if (!silentWrong) {
    await send(`❌ Belum tepat, coba lagi. Butuh bantuan? ${prefix}${session.clueCmd} • menyerah: ${prefix}${session.skipCmd}`);
  }
  return false;
}

async function startQuiz(ctx, quiz) {
  const { client, jid, prefix, ui } = ctx;
  const send = (content, opts) => client.message.send(jid, content, opts);
  const existing = sessionOf(ctx);
  if (existing && existing.exp >= Date.now()) {
    const left = Math.ceil((existing.exp - Date.now()) / 1000);
    await send(isQuizSession(existing)
      ? `❌ Masih ada kuis *${existing.title}* berjalan di chat ini (sisa ±${left} dtk). Jawab: ${prefix}jawab <teks> • clue: ${prefix}${existing.clueCmd} • skip: ${prefix}${existing.skipCmd}`
      : `❌ Masih ada kuis ${existing.kind} berjalan di chat ini (sisa ±${left} dtk). Jawab: ${prefix}jawab <teks>`);
    return;
  }
  let expiredNote = '';
  if (existing) {
    ctx.state.del(`quiz:${jid}`);
    if (isQuizSession(existing)) expiredNote = `🕒 Kuis *${existing.title}* sebelumnya habis waktu, jawabannya *${existing.answer}*.\n\n`;
  }
  const starter = me(ctx);
  const user = await ctx.db.users.get(starter);
  const energy = energyOf(user);
  if (energy < ENERGY_COST) {
    await send(`🔋 Energi kamu ${energy}/100, mulai kuis butuh ${ENERGY_COST}. Isi: ${prefix}chargeenergy`);
    return;
  }
  const data = await loadQuizData(quiz.file);
  let item = null;
  let answer = '';
  let question = '';
  let imageUrl = '';
  for (let tries = 0; tries < 8 && !item; tries += 1) {
    const cand = data[Math.floor(Math.random() * data.length)];
    const ans = String(cand?.[quiz.aField] ?? '').trim();
    const rawQ = quiz.qField ? String(cand?.[quiz.qField] ?? '').trim() : '';
    const img = quiz.imgField ? String(cand?.[quiz.imgField] ?? '').trim() : '';
    if (!ans || (quiz.qField && !rawQ) || (quiz.imgField && !/^https?:\/\//.test(img))) continue;
    item = cand;
    answer = ans;
    imageUrl = img;
    question = quiz.template
      ? quiz.template.replace('{q}', rawQ)
      : rawQ || quiz.template || 'Tebak jawabannya!';
    if (quiz.command === 'whatword' && item.tipe) question += ` (kategori: ${item.tipe})`;
  }
  if (!item) throw new Error(`data kuis ${quiz.command} tidak ada soal valid`);
  const reward = 1 + Math.floor(Math.random() * 5);
  const body = [
    `${expiredNote}${quiz.emoji} *${quiz.title}*`,
    `❓ ${question}`,
    `⏱️ Waktu 2 menit • 🎁 Hadiah ${reward} limit + ${reward * 10} XP`,
    `Jawab: ${prefix}jawab <teks> • Clue: ${prefix}${quiz.clue} (-${CLUE_COST} limit) • Skip: ${prefix}${quiz.skip}`,
  ].join('\n');
  const buttons = [
    { text: '💡 Clue', id: `${prefix}${quiz.clue}` },
    { text: '⏭️ Skip', id: `${prefix}${quiz.skip}` },
  ];
  // Kirim soal dulu; sesi+energi baru dicatat setelah soal terkirim,
  // jadi kegagalan gambar/jaringan tidak mengunci chat / memotong energi.
  if (imageUrl) {
    let spooled = null;
    try {
      spooled = await ctx.net.spool(imageUrl, { maxBytes: 4 * 1048576, timeoutMs: 15_000 });
      if (!String(spooled.contentType || '').startsWith('image/')) throw new Error('bukan gambar');
      if (spooled.size <= 512 * 1024 && ui.sendCard) {
        await ui.sendCard(client, jid, {
          title: `${quiz.emoji} ${quiz.title}`, body, footer: 'roccky-lite quiz',
          buttons, thumbnailPath: spooled.path, thumbnailMimetype: spooled.contentType,
        });
      } else {
        await ui.sendMedia(client, jid, {
          type: 'image', media: spooled.path,
          mimetype: spooled.contentType.split(';')[0] || 'image/jpeg', caption: body,
        });
      }
    } catch {
      // Gambar gagal diunduh: soal tetap jalan, URL dibuka manual.
      if (ui.sendButtons) await ui.sendButtons(client, jid, { text: `${body}\n🖼️ Gambar soal: ${imageUrl}`, footer: 'roccky-lite quiz', buttons });
      else await send(`${body}\n🖼️ Gambar soal: ${imageUrl}`);
    } finally { spooled?.cleanup(); }
  } else if (ui.sendButtons) {
    await ui.sendButtons(client, jid, { text: body, footer: 'roccky-lite quiz', buttons });
  } else {
    await send(body);
  }
  const now = Date.now();
  ctx.state.set(`quiz:${jid}`, {
    kind: `quiz:${quiz.command}`, title: quiz.title, answer, norm: normalize(answer),
    reward, clues: 0, startedAt: now, exp: now + TTL_MS, starter,
    clueCmd: quiz.clue, skipCmd: quiz.skip,
    // deskripsi = penjelasan jawaban (caklontong/whatpicture/heroff dll),
    // ditampilkan setelah benar/skip, bukan sebagai soal/clue.
    desc: quiz.qField !== 'deskripsi' && item.deskripsi ? String(item.deskripsi).slice(0, 300) : '',
  });
  await ctx.db.users.upsert(starter, { energy: energy - ENERGY_COST, energyDate: todayKey() });
}

async function clueOrSkip(ctx, quiz) {
  const { client, jid, prefix } = ctx;
  const send = (content, opts) => client.message.send(jid, content, opts);
  const session = sessionOf(ctx);
  if (!session || !isQuizSession(session)) {
    await send(`❌ Tidak ada kuis ${quiz.title} berjalan. Mulai: ${prefix}${quiz.command}`);
    return;
  }
  if (session.exp < Date.now()) {
    ctx.state.del(`quiz:${jid}`);
    await send(`🕒 Waktu habis! Jawaban *${session.title}* tadi: *${session.answer}*`);
    return;
  }
  if (session.kind !== `quiz:${quiz.command}`) {
    const cmd = quiz.action === 'clue' ? session.clueCmd : session.skipCmd;
    await send(`❌ Kuis yang berjalan *${session.title}*, pakai ${prefix}${cmd}`);
    return;
  }
  const who = me(ctx);
  if (quiz.action === 'skip') {
    ctx.state.del(`quiz:${jid}`);
    const user = await ctx.db.users.get(who);
    const cut = Math.min(session.reward, Math.max(0, Number(user.limit) || 0));
    if (cut) await ctx.db.users.inc(who, 'limit', -cut);
    await send([
      `⏭️ Kuis *${session.title}* dilewati. Jawabannya: *${session.answer}*`,
      cut ? `🎟️ Limit kamu -${cut} (sisa ${(Number(user.limit) || 0) - cut}).` : '🎟️ Limit kamu 0, tidak ada yang dipotong.',
      session.desc ? `📝 ${session.desc}` : null,
    ].filter(Boolean).join('\n'));
    return;
  }
  // clue
  if (session.clues >= MAX_CLUES) {
    await send(`❌ Clue sudah dipakai ${MAX_CLUES}x, tidak ada lagi. Jawab: ${prefix}jawab <teks>`);
    return;
  }
  const user = await ctx.db.users.get(who);
  if ((Number(user.limit) || 0) < CLUE_COST) {
    await send(`❌ Clue butuh ${CLUE_COST} limit, saldo kamu ${user.limit}. Klaim: ${prefix}claim`);
    return;
  }
  await ctx.db.users.inc(who, 'limit', -CLUE_COST);
  session.clues += 1;
  ctx.state.set(`quiz:${jid}`, session);
  // Masking progresif: 1) konsonan disembunyikan (pola sumber),
  // 2) huruf pertama tiap kata dibuka, 3) separuh huruf dibuka.
  const masked = session.answer.split('').map((ch, i) => {
    if (!/[a-zA-Z0-9]/.test(ch)) return ch;
    if (session.clues === 1) return /[aeiouAEIOU]/.test(ch) ? ch : '_';
    if (session.clues === 2) return i === 0 || session.answer[i - 1] === ' ' || /[aeiouAEIOU]/.test(ch) ? ch : '_';
    return i % 2 === 0 ? ch : '_';
  }).join('');
  await send(`💡 Clue ${session.clues}/${MAX_CLUES} *${session.title}*: \`${masked}\` (${session.answer.length} karakter, -${CLUE_COST} limit)`);
}

export default {
  commands: [...BY_COMMAND.keys(), 'jawab'],
  category: 'quiz',
  async run(ctx) {
    if (ctx.command === 'jawab') {
      await answerQuiz(ctx, ctx.text || '');
      return;
    }
    const quiz = BY_COMMAND.get(ctx.command);
    if (!quiz) return;
    if (quiz.action) await clueOrSkip(ctx, quiz);
    else await startQuiz(ctx, quiz);
  },
  // Jawaban teks polos/reply di grup (aktif penuh dengan
  // features.hooksAllMessages=true; default host hanya memanggil hook
  // untuk pesan mirip-link). Salah = diam, seperti event kuis sumber,
  // supaya obrolan grup tidak dispam bot.
  async onMessage(ctx) {
    const text = String(ctx.text || '').trim();
    if (!text || text.length > 80 || text.startsWith(ctx.prefix)) return;
    if (/https?:\/\//i.test(text)) return;
    const session = sessionOf(ctx);
    if (!session || !isQuizSession(session) || session.exp < Date.now()) return;
    await answerQuiz(ctx, text, { silentWrong: true });
  },
};
