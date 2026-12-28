// commands: tebak
// description: tebak kata per chat
// State kuis per chat di state host (key quiz:<jid>, sama dengan
// quiz) dengan timestamp kedaluwarsa — tanpa timer. Jawaban lewat
// .jawab ditangani plugin quiz (pemilik command jawab).
const WORDS = [
  ['kucing', 'hewan peliharaan berkumis'], ['sekolah', 'tempat belajar'],
  ['komputer', 'mesin pengolah data'], ['gunung', 'dataran tinggi menjulang'],
  ['pelangi', 'lengkungan warna setelah hujan'], ['perpustakaan', 'tempat meminjam buku'],
  ['kupu-kupu', 'serangga bersayap indah'], ['matahari', 'bintang pusat tata surya'],
];
const TTL_MS = 5 * 60 * 1000;
const rand = (n) => Math.floor(Math.random() * n);

export default {
  commands: ['tebak'],
  category: 'fun',
  async run(ctx) {
    const { client, jid, command, text, state, prefix } = ctx;
    const send = (content) => client.message.send(jid, content);
    const key = `quiz:${jid}`;

    if (command === 'tebak') {
      const [word, clue] = WORDS[rand(WORDS.length)];
      state.set(key, { kind: 'tebak', answer: word, exp: Date.now() + TTL_MS });
      await send(`🔤 Tebak kata (${word.length} huruf): ${clue}\nJawab: ${prefix}jawab <kata> (5 menit)`);
      return;
    }
  },
};
