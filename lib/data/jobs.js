// Job persisten lintas restart (tahap 3: sesi render AM). Disimpan di
// kv SQLite lokal (.auth/state.sqlite) — bukan Mongo, agar payload
// (URL media user) tidak menyebar ke cloud. Payload serializable dan
// bebas rahasia (tanpa token/cookie/buffer). Satu key berisi array
// job aktif; jumlah kecil (sesi render), tulis sinkron murah.
//
// Bentuk job: { id, type, chatJid, sender, payload, limitReserved,
//   createdAt, updatedAt }
import { randomUUID } from 'node:crypto';

const KEY = 'jobs:amrender';
const MAX_JOBS = 100;
const TTL_MS = 24 * 60 * 60 * 1000;

export function createJobs(state) {
  const read = () => {
    const list = state.get(KEY, []);
    return Array.isArray(list) ? list : [];
  };
  const write = (list) => state.set(KEY, list.slice(-MAX_JOBS));
  return {
    list() {
      const now = Date.now();
      const fresh = read().filter((job) => job && now - (job.createdAt || 0) < TTL_MS);
      if (fresh.length !== read().length) write(fresh);
      return fresh;
    },
    create({ type, chatJid, sender, payload, limitReserved = 0 }) {
      const job = {
        id: randomUUID(), type, chatJid, sender, payload,
        limitReserved, createdAt: Date.now(), updatedAt: Date.now(),
      };
      write([...read(), job]);
      return job;
    },
    update(id, payload) {
      const list = read();
      const job = list.find((item) => item.id === id);
      if (!job) return null;
      job.payload = payload;
      job.updatedAt = Date.now();
      write(list);
      return job;
    },
    complete(id) {
      write(read().filter((job) => job.id !== id));
    },
    get(id) {
      return read().find((job) => job.id === id) || null;
    },
  };
}
