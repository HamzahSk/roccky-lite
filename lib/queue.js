// Semaphore command terbatas untuk CPU 35%: maksimal `concurrency` plugin
// jalan bersamaan, antrean FIFO dibatasi `cap`, dan satu chat tidak boleh
// menguasai antrean (maks 2 di sistem: 1 jalan + 1 antre). Kelebihan
// ditolak seketika (bukan ditumpuk) agar spam grup tidak jadi delay
// berantai / memori bengkak. Saat slot bebas, chat yang belum jalan
// didahulukan (fairness murah, antrean pendek).
export function createQueue({ concurrency = 3, cap = 12, perChat = 2 } = {}) {
  let running = 0;
  let done = 0;
  let rejected = 0;
  const waiting = [];
  const inSystem = new Map(); // chat -> jumlah (jalan + antre)
  const runningChat = new Map(); // chat -> jumlah jalan

  const bump = (map, key, delta) => {
    const next = (map.get(key) || 0) + delta;
    if (next <= 0) map.delete(key); else map.set(key, next);
  };

  function pump() {
    while (running < concurrency && waiting.length) {
      let idx = waiting.findIndex((job) => !runningChat.has(job.chat));
      if (idx < 0) idx = 0;
      const [job] = waiting.splice(idx, 1);
      running += 1;
      bump(runningChat, job.chat, 1);
      (async () => {
        try { job.resolve(await job.fn()); }
        catch (error) { job.reject(error); }
        finally {
          running -= 1;
          done += 1;
          bump(runningChat, job.chat, -1);
          bump(inSystem, job.chat, -1);
          pump();
        }
      })();
    }
  }

  return {
    // Kembalikan null bila ditolak (antrean penuh / chat kebanyakan).
    run(chat, fn) {
      if ((inSystem.get(chat) || 0) >= perChat || waiting.length >= cap && running >= concurrency) {
        rejected += 1;
        return null;
      }
      bump(inSystem, chat, 1);
      return new Promise((resolve, reject) => {
        waiting.push({ chat, fn, resolve, reject });
        pump();
      });
    },
    stats() {
      return { running, waiting: waiting.length, done, rejected, concurrency, cap };
    },
  };
}
