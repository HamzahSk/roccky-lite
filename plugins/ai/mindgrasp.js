// commands: mindgrasp, ringkas, catatan, flashcard, quizmaker, parafrase, grammar, plagiat, pr, aimath, matematika, soal, latihan, esai, tesis, akademik, transkripyt
// description: tool belajar Mindgrasp (menu + 15 tool, aimath = pemecah matematika)
import { runMindgrasp, isYoutubeUrl } from '../../lib/net/scrapers/ai.js';
import {
  clean, splitText, startProgress, inputMedia, quotedText, mediaExt,
  downloadMediaBuffer as downloadMedia,
} from '../../lib/core/ai-shared.js';

// Tool Mindgrasp: command lite -> tool scraper. aimath menggantikan math.
const MG_TOOLS = {
  ringkas: { tool: 'summarize', title: '📝 Ringkasan', label: 'Ringkas teks, artikel, video, atau file', example: 'https://www.youtube.com/watch?v=VIDEO_ID' },
  catatan: { tool: 'notes', title: '🗒️ Catatan', label: 'Buat catatan belajar terstruktur', example: 'https://contoh.com/artikel-pelajaran' },
  flashcard: { tool: 'flashcards', title: '🃏 Flashcard', label: 'Buat kartu tanya-jawab untuk menghafal', example: 'Fotosintesis adalah proses tumbuhan membuat makanan dari cahaya matahari.' },
  quizmaker: { tool: 'quiz', title: '❓ Kuis', label: 'Buat kuis pilihan ganda + kunci jawaban', example: 'Materi: sistem tata surya', quantity: true },
  parafrase: { tool: 'paraphrase', title: '🔁 Parafrase', label: 'Tulis ulang teks dengan kata lain', example: 'Belajar konsisten tiap hari lebih efektif daripada semalam suntuk.' },
  grammar: { tool: 'grammarCheck', title: '✅ Cek Grammar', label: 'Periksa dan perbaiki tata bahasa', example: 'She go to school every day and dont likes homework.' },
  plagiat: { tool: 'plagiarismReview', title: '🔍 Ulasan Orisinalitas', label: 'Ulasan orisinalitas AI (bukan cek database)', example: 'Tempel teks yang ingin diulas orisinalitasnya di sini.' },
  pr: { tool: 'homeworkHelper', title: '🏠 Bantuan PR', label: 'Bantu kerjakan dan jelaskan PR', example: 'Jelaskan perbedaan mitosis dan meiosis.' },
  aimath: { tool: 'mathSolver', title: '🧮 Pemecah Matematika', label: 'Selesaikan soal matematika langkah demi langkah', example: 'Selesaikan 2x + 6 = 14, tentukan x.' },
  soal: { tool: 'questionGenerator', title: '📚 Generator Soal', label: 'Buat soal latihan dari materi', example: 'Materi: pecahan dan operasi hitung campuran', quantity: true },
  latihan: { tool: 'practiceTest', title: '✍️ Tes Latihan', label: 'Buat tes latihan + kunci jawaban', example: 'Materi: tata bahasa Inggris dasar (tenses)', quantity: true },
  esai: { tool: 'essayWriter', title: '📄 Penulis Esai', label: 'Tulis esai dari topik atau kerangka', example: 'Dampak media sosial terhadap konsentrasi belajar' },
  tesis: { tool: 'thesisGenerator', title: '🎓 Generator Tesis', label: 'Bantu susun tesis dari topik penelitian', example: 'Pengaruh pembelajaran daring terhadap motivasi belajar' },
  akademik: { tool: 'academicWriter', title: '🏫 Penulis Akademik', label: 'Tulis teks akademik dari topik/materi', example: 'Tinjauan pustaka tentang energi terbarukan di Indonesia' },
  transkripyt: { tool: 'transcribeYoutube', title: '🎬 Transkrip YouTube', label: 'Transkrip + ringkasan video YouTube', example: 'https://www.youtube.com/watch?v=VIDEO_ID' },
};
MG_TOOLS.matematika = MG_TOOLS.aimath;
const QUOTA_NOTE = '⚠️ Input dikirim ke Mindgrasp. Kuota guest hanya 2x per tool per 24 jam dan terikat IP bot bersama, jadi bisa cepat habis.';

// --- Mindgrasp: args, menu, usage, format hasil (port plugin sumber) ---
function parseMgArgs(text = '') {
  let language = 'id';
  let quantity;
  const input = String(text || '').replace(/(^|\s)--(lang|jumlah)(?:=(\S+)|[ \t]+(\S+))?/gi,
    (match, lead, flag, inline, next) => {
      const value = inline ?? next;
      if (!value || value.startsWith('--')) {
        throw new Error(flag.toLowerCase() === 'lang'
          ? 'Opsi --lang butuh kode bahasa, contoh: --lang en'
          : 'Opsi --jumlah butuh angka 1–20, contoh: --jumlah 10');
      }
      if (flag.toLowerCase() === 'lang') {
        if (!/^[a-z]{2,3}(?:-[a-z]{2,4})?$/i.test(value)) {
          throw new Error(`Kode bahasa "${value}" tidak valid. Gunakan kode seperti id, en, atau en-US.`);
        }
        language = value.toLowerCase();
      } else {
        if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 20) {
          throw new Error('Opsi --jumlah harus angka 1–20, contoh: --jumlah 10');
        }
        quantity = Number(value);
      }
      return ' ';
    }).replace(/[ \t]+\n/g, '\n').trim();
  return { input, language, quantity };
}

const subjectsLine = (subjects) => {
  const list = (Array.isArray(subjects) ? subjects : []).map(clean).filter(Boolean);
  return list.length ? `🏷️ ${list.join(', ')}` : '';
};
const optionText = (o) => clean(typeof o === 'string' ? o : o?.text ?? o?.label ?? o?.value);
const letter = (i) => String.fromCharCode(65 + i);

function formatQuiz(meta, result) {
  const blocks = [];
  const keys = [];
  (Array.isArray(result?.questions) ? result.questions : []).forEach((q, index) => {
    const text = clean(q?.text ?? q?.question);
    if (!text) return;
    const options = (Array.isArray(q.options) ? q.options : [])
      .map((o) => ({ id: o && typeof o === 'object' ? o.id : undefined, text: optionText(o) }))
      .filter((o) => o.text);
    blocks.push([`*${index + 1}.* ${text}`,
      ...options.map((o, i) => `${letter(i)}. ${o.text}`)].join('\n'));
    const correctIds = [q.correctOptionId,
      ...(Array.isArray(q.correctOptionIds) ? q.correctOptionIds : [])]
      .filter((v) => v !== undefined && v !== null && v !== '');
    const matched = correctIds.map((id) => {
      const byId = options.findIndex((o) => o.id !== undefined && String(o.id) === String(id));
      if (byId >= 0) return byId;
      const byText = options.findIndex((o) => o.text === String(id));
      if (byText >= 0) return byText;
      const n = Number(id);
      return Number.isInteger(n) && n >= 0 && n < options.length ? n : -1;
    }).filter((i) => i >= 0);
    let answer = '';
    if (matched.length) answer = matched.map((i) => `${letter(i)}. ${options[i].text}`).join('; ');
    else if (Array.isArray(q.correctAnswers) && q.correctAnswers.length) {
      answer = q.correctAnswers.map((v) => clean(String(v))).filter(Boolean).join('; ');
    } else answer = clean(String(q.correctAnswer ?? ''));
    keys.push([`*${index + 1}.* ${answer || '(kunci tidak diberikan provider)'}`,
      clean(q.explanation), subjectsLine(q.subjects)].filter(Boolean).join('\n'));
  });
  if (!blocks.length) return '';
  const name = clean(result?.name);
  return [`${meta.title}${name ? ` — ${name}` : ''}`, blocks.join('\n\n'),
    '🔑 *KUNCI JAWABAN & PENJELASAN*', keys.join('\n\n')].join('\n\n');
}

function formatMgResult(meta, result) {
  if (!result || typeof result !== 'object') return '';
  if (meta.tool === 'summarize' || meta.tool === 'transcribeYoutube') {
    const summary = clean(result.summary);
    const transcript = clean(result.transcript);
    const head = [meta.title,
      result.videoTitle ? `🎬 *${clean(result.videoTitle)}*` : '',
      result.videoDuration ? `⏱️ ${result.videoDuration}` : ''].filter(Boolean).join('\n');
    const parts = meta.tool === 'transcribeYoutube'
      ? [transcript && `*Transkrip:*\n${transcript}`, summary && `*Ringkasan:*\n${summary}`]
      : [summary && `*Ringkasan:*\n${summary}`,
        transcript && transcript !== summary && `*Transkrip:*\n${transcript}`];
    const body = parts.filter(Boolean).join('\n\n');
    return body ? `${head}\n\n${body}` : '';
  }
  if (meta.tool === 'notes') {
    const sections = (Array.isArray(result.sections) ? result.sections : [])
      .map((s) => clean(s?.content ?? s?.text)).filter(Boolean);
    const body = sections.length
      ? sections.map((c, i) => `*Bagian ${i + 1}*\n${c}`).join('\n\n')
      : clean(result.text) || clean(result.content);
    return body ? `${meta.title}\n\n${body}` : '';
  }
  if (meta.tool === 'flashcards') {
    const cards = (Array.isArray(result.cards) ? result.cards : [])
      .filter((c) => clean(c?.question) || clean(c?.answer));
    if (!cards.length) return clean(result.content) ? `${meta.title}\n\n${clean(result.content)}` : '';
    return `${meta.title}\n\n` + cards.map((c, i) => [
      `*${i + 1}. ❓ ${clean(c.question)}*`,
      clean(c.answer) && `💡 ${clean(c.answer)}`,
      subjectsLine(c.subjects),
    ].filter(Boolean).join('\n')).join('\n\n');
  }
  if (Array.isArray(result.questions) && result.questions.length) return formatQuiz(meta, result);
  const content = clean(result.content) || clean(result.text);
  return content ? `${meta.title}\n\n${content}` : '';
}

function mgMenuText(prefix) {
  const seen = new Set();
  const lines = ['🧠 *Mindgrasp — Tool Belajar AI*', ''];
  for (const [cmd, meta] of Object.entries(MG_TOOLS)) {
    if (seen.has(meta.tool)) continue;
    seen.add(meta.tool);
    lines.push(`• ${prefix}${cmd} — ${meta.label}`);
  }
  lines.push('',
    'Cara pakai: kirim teks/URL setelah perintah, balas pesan teks/file dengan perintahnya, atau kirim file dengan caption perintah. Opsi: --lang en (default id); --jumlah 10 untuk quizmaker/soal/latihan.',
    QUOTA_NOTE,
    `🔍 Catatan: ${prefix}plagiat adalah ulasan orisinalitas oleh AI, bukan pengecekan ke database plagiarisme.`);
  return lines.join('\n');
}

function mgUsage(prefix, command, meta) {
  const lines = [`${meta.title} — ${meta.label}`, '',
    `Contoh: ${prefix}${command} ${meta.example}`];
  if (meta.tool === 'transcribeYoutube') {
    lines.push(`Hanya menerima URL YouTube (watch/shorts/live/youtu.be). Bisa juga membalas pesan berisi URL YouTube dengan ${prefix}${command}.`);
  } else {
    lines.push(`Bisa juga: balas pesan teks/URL/file dengan ${prefix}${command}, atau kirim file (pdf, docx, pptx, txt, epub, gambar, audio, video) dengan caption ${prefix}${command}.`);
  }
  lines.push(`Opsi: --lang en untuk bahasa hasil (default id)${meta.quantity ? ', --jumlah 10 untuk jumlah soal (1–20)' : ''}.`);
  if (meta.tool === 'plagiarismReview') {
    lines.push('🔍 Hasilnya ulasan orisinalitas oleh AI, bukan pengecekan ke database plagiarisme.');
  }
  lines.push(QUOTA_NOTE);
  return lines.join('\n');
}

export default {
  commands: ['mindgrasp', 'ringkas', 'catatan', 'flashcard', 'quizmaker', 'parafrase', 'grammar', 'plagiat', 'pr', 'aimath', 'matematika', 'soal', 'latihan', 'esai', 'tesis', 'akademik', 'transkripyt'],
  category: 'ai',
  async run(ctx) {
    const { client, jid, command, text, net, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();

    // --- menu Mindgrasp ---
    if (command === 'mindgrasp') {
      const wanted = arg.toLowerCase().replace(/^\./, '');
      if (MG_TOOLS[wanted]) { await send(mgUsage(prefix, wanted, MG_TOOLS[wanted])); return; }
      const row = (cmd) => ({
        title: `${prefix}${cmd}`, description: MG_TOOLS[cmd].label, id: `${prefix}${cmd}`,
      });
      try {
        await ui.sendList(client, jid, {
          text: mgMenuText(prefix),
          footer: 'Mindgrasp guest • kuota 2x/tool/24 jam per IP bot',
          buttonTitle: 'Pilih tool',
          sections: [
            { title: '📝 Ringkasan & Catatan', rows: ['ringkas', 'catatan', 'transkripyt', 'flashcard'].map(row) },
            { title: '❓ Kuis & Latihan', rows: ['quizmaker', 'soal', 'latihan'].map(row) },
            { title: '✍️ Tulis & Perbaiki', rows: ['parafrase', 'grammar', 'plagiat', 'akademik', 'esai', 'tesis'].map(row) },
            { title: '🏠 Bantu Belajar', rows: ['pr', 'aimath'].map(row) },
          ],
        });
      } catch { await send(mgMenuText(prefix)); }
      return;
    }

    // --- tool Mindgrasp ---
    if (MG_TOOLS[command]) {
      const meta = MG_TOOLS[command];
      let parsed;
      try { parsed = parseMgArgs(arg); }
      catch (error) {
        await send(`❌ ${error.message}\n\n${mgUsage(prefix, command, meta)}`);
        return;
      }
      const media = inputMedia(ctx);
      const maxFile = Math.min(20 * 1048576, ctx.config?.mediaMaxBytes || 16 * 1048576);
      let input = parsed.input;
      if (media && meta.tool === 'transcribeYoutube') {
        await send(`❌ ${prefix}${command} hanya menerima URL YouTube, bukan file.\n\n${mgUsage(prefix, command, meta)}`);
        return;
      }
      if (!media && !input) input = quotedText(ctx);
      if (!media && !input) { await send(mgUsage(prefix, command, meta)); return; }
      if (meta.tool === 'transcribeYoutube') {
        const url = input.match(/https?:\/\/[^\s<>]+/i)?.[0]?.replace(/[),.!?]+$/, '') || '';
        if (!isYoutubeUrl(url)) {
          await send(`❌ ${prefix}${command} hanya menerima URL YouTube yang valid.\n\n${mgUsage(prefix, command, meta)}`);
          return;
        }
        input = url;
      }
      const progress = await startProgress(ctx, `${meta.title} — memproses di Mindgrasp…`);
      try {
        let payload = input;
        if (media) {
          const ext = mediaExt(media);
          if (!ext) {
            throw new Error('jenis file tidak didukung Mindgrasp (pdf, docx, pptx, txt, epub, gambar, audio, video)');
          }
          const data = await downloadMedia(ctx, media, maxFile);
          if (!data.length) throw new Error('file gagal diunduh dari WhatsApp atau kosong');
          if (data.length > maxFile) {
            throw new Error(`file terlalu besar (maks ${Math.round(maxFile / 1048576)} MB)`);
          }
          const base = clean(media.node.fileName).split(/[\\/]/).pop()
            .replace(/[^\w.\- ]+/g, '_').trim().slice(0, 100)
            .replace(/\.[^.]*$/, '').trim() || 'mindgrasp-input';
          payload = { name: `${base}.${ext}`, data };
        }
        const stageText = {
          upload: '📤 Mengunggah file ke Mindgrasp…',
          task: `${meta.title} — task dibuat, menunggu hasil…`,
          poll: `${meta.title} — masih memproses…`,
        };
        let lastStage = '';
        const result = await runMindgrasp(meta.tool, payload, {
          language: parsed.language,
          quantity: meta.quantity ? parsed.quantity : undefined,
          onProgress: (stage) => {
            if (stage !== lastStage && stageText[stage]) {
              lastStage = stage;
              progress.update(stageText[stage]);
            }
          },
        });
        const formatted = formatMgResult(meta, result);
        if (!formatted) {
          await progress.done('❌ Tidak ada hasil');
          await send('❌ Mindgrasp tidak mengembalikan hasil untuk input ini. Coba input lain atau ulangi nanti.');
          return;
        }
        for (const chunk of splitText(formatted)) await send(chunk);
        await progress.done(`✅ ${meta.title} selesai`);
      } catch (error) {
        await progress.done('❌ Mindgrasp gagal');
        const message = `❌ ${String(error.message || error).slice(0, 500)}`;
        const retryable = ['TIMEOUT', 'NETWORK'].includes(error.code)
          && !media && input.length <= 500 && !input.includes('\n');
        if (retryable) {
          const retry = `${prefix}${command} ${input}`
            + (parsed.language !== 'id' ? ` --lang ${parsed.language}` : '')
            + (parsed.quantity !== undefined && meta.quantity ? ` --jumlah ${parsed.quantity}` : '');
          try {
            await ui.sendCard(client, jid, {
              title: meta.title,
              body: `${message}\n\nCoba lagi: ${retry}`,
              footer: 'Mindgrasp guest',
              buttons: [{ text: '🔁 Coba lagi', id: retry }],
            });
            return;
          } catch { /* jatuh ke teks biasa */ }
        }
        await send(message);
      }
      return;
    }
  },
};
