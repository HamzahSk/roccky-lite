// commands: math, tebak, jawab
// category: fun
// description: kuis matematika & tebak kata per chat (tanpa timer)
// State kuis per chat di state host dengan timestamp kedaluwarsa — tidak
// ada setInterval/timer yang membebani CPU idle.
const WORDS = [
  ['kucing', 'hewan peliharaan berkumis'], ['sekolah', 'tempat belajar'],
  ['komputer', 'mesin pengolah data'], ['gunung', 'dataran tinggi menjulang'],
  ['pelangi', 'lengkungan warna setelah hujan'], ['perpustakaan', 'tempat meminjam buku'],
  ['kupu-kupu', 'serangga bersayap indah'], ['matahari', 'bintang pusat tata surya'],
];
const TTL_MS = 5 * 60 * 1000;
const rand = (n) => Math.floor(Math.random() * n);

export default {
  commands: ['math', 'tebak', 'jawab'],
  category: 'fun',
  async run(ctx) {
    const { client, jid, command, text, state, prefix } = ctx;
    const send = (content) => client.message.send(jid, content);
    const key = `quiz:${jid}`;

    if (command === 'math') {
      const a = 2 + rand(48);
      const b = 2 + rand(48);
      const op = ['+', '-', '×'][rand(3)];
      const answer = op === '+' ? a + b : op === '-' ? a - b : a * b;
      state.set(key, { kind: 'math', answer: String(answer), exp: Date.now() + TTL_MS });
      await send(`🧮 Berapa *${a} ${op} ${b}*? Jawab: ${prefix}jawab <angka> (5 menit)`);
      return;
    }
    if (command === 'tebak') {
      const [word, clue] = WORDS[rand(WORDS.length)];
      state.set(key, { kind: 'tebak', answer: word, exp: Date.now() + TTL_MS });
      await send(`🔤 Tebak kata (${word.length} huruf): ${clue}\nJawab: ${prefix}jawab <kata> (5 menit)`);
      return;
    }
    // jawab
    const quiz = state.get(key);
    if (!quiz || quiz.exp < Date.now()) {
      if (quiz) state.del(key);
      await send(`Tidak ada kuis aktif. Mulai: ${prefix}math atau ${prefix}tebak`);
      return;
    }
    const guess = text.trim().toLowerCase();
    if (guess === quiz.answer.toLowerCase()) {
      state.del(key);
      await send('🎉 Benar! Kerja bagus.');
    } else {
      await send('❌ Belum tepat, coba lagi.');
    }
  },
};
