// commands: math
// description: kuis matematika per chat
// State kuis per chat di state host (key quiz:<jid>, sama dengan
// quiz) dengan timestamp kedaluwarsa — tanpa timer. Jawaban lewat
// .jawab ditangani plugin quiz (pemilik command jawab).
const TTL_MS = 5 * 60 * 1000;
const rand = (n) => Math.floor(Math.random() * n);

export default {
  commands: ['math'],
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
  },
};
