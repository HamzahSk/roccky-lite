// Error ramah ke user: detail teknis (ENOTFOUND/HTTP/host) hanya ke
// console log, user dapat pesan jelas + saran. Dipakai dispatch
// lib/core/dispatch.js dan lib/net/apis.js. userError=true = pesan sudah ramah,
// tampilkan apa adanya.
export function friendlyError(error, feature = '') {
  if (error?.userError) return error.message;
  const msg = String(error?.message || error || '');
  const label = feature ? `Fitur ${feature}` : 'Fitur ini';
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(msg)) {
    return `😔 ${label} lagi tidak bisa dihubungi (provider-nya sedang down). Coba lagi beberapa menit lagi ya.`;
  }
  if (/HTTP 403|HTTP 429|rate.?limit|too many/i.test(msg)) {
    return `⏳ ${label} lagi dibatasi provider (terlalu ramai/ditolak server). Tunggu sebentar lalu coba lagi ya.`;
  }
  if (/HTTP 5\d\d|ECONNRESET|ECONNREFUSED|socket|fetch failed|network/i.test(msg)) {
    return `😔 ${label} lagi gangguan di sisi provider. Coba lagi beberapa menit lagi ya.`;
  }
  if (/timeout|timed out|aborted/i.test(msg)) {
    return `⏳ ${label} kelamaan merespons. Coba lagi ya, kalau berulang berarti provider-nya lagi lambat.`;
  }
  if (/terlalu besar|melebihi batas/i.test(msg)) {
    return `📦 ${msg.charAt(0).toUpperCase()}${msg.slice(1)}. Coba file yang lebih kecil ya.`;
  }
  if (/provider lagi down|provider.*down/i.test(msg)) {
    return `😔 ${label} provider-nya lagi down. Coba lagi nanti ya.`;
  }
  return `😔 ${label} gagal diproses. Coba lagi sebentar lagi ya.`;
}

export function providerDownError(feature = '') {
  const err = new Error(feature
    ? `😔 Fitur ${feature} provider-nya lagi down. Coba lagi nanti ya.`
    : '😔 Provider fitur ini lagi down. Coba lagi nanti ya.');
  err.userError = true;
  err.code = 'PROVIDER_DOWN';
  return err;
}
