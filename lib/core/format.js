// Helper format bersama semua plugin, disalurkan host lewat ctx.fmt
// (plugin eksternal tidak perlu import file lib untuk format).
export const fmtNum = (n) => (Number.isFinite(Number(n)) ? Number(n).toLocaleString('id-ID') : '-');

export const fmtBytes = (n) => {
  if (!Number.isFinite(n)) return '-';
  if (n >= 1073741824) return `${(n / 1073741824).toFixed(2)} GB`;
  if (n >= 1048576) return `${(n / 1048576).toFixed(1)} MB`;
  return `${Math.round(n / 1024)} KB`;
};

// Durasi dari milidetik: "45 dtk", "3 jam 12 mnt", "2 hari 4 jam".
export const fmtDur = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} dtk`;
  if (s < 3600) return `${Math.floor(s / 60)} mnt`;
  if (s < 86400) return `${Math.floor(s / 3600)} jam ${Math.floor((s % 3600) / 60)} mnt`;
  return `${Math.floor(s / 86400)} hari ${Math.floor((s % 86400) / 3600)} jam`;
};

export const fmtUptime = () => fmtDur(process.uptime() * 1000);

export const fmt = { num: fmtNum, bytes: fmtBytes, dur: fmtDur, uptime: fmtUptime };

// Durasi media gaya jam "3:25" / "1:02:03"; 0/tidak diketahui -> null
// (pemanggil menyaring null dari baris info).
export const fmtClock = (sec) => {
  const s = Math.round(Number(sec) || 0);
  if (!s) return null;
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const d = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(d).padStart(2, '0')}`
    : `${m}:${String(d).padStart(2, '0')}`;
};

// Ukuran file ringkas; tidak diketahui -> null (bukan '-').
export const fmtBytesOrNull = (n) => {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return null;
  return v >= 1048576 ? `${(v / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(v / 1024))} KB`;
};
