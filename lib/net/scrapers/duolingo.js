// lib/net/scrapers/duolingo.js — klien Duolingo lite, adaptasi
// roccky_bot lib/scrapers/duolingo-v2.js (termasuk fix HTTP 400
// 2026-12-29 c8ebdbc/27a0588/4d4c748) + validasi cookie
// lib/duolingo-session.js. Perilaku setara sumber terbaru:
// dashboard 15 field profil (fallback field inti), login cookie atau
// email/username+password (password tidak disimpan/di-log), learn/
// auto default node aktif currentCourse.pathSectioned (LESSON/
// LEVEL_REVIEW/LEXEME_PRACTICE/UNIT_REVIEW; story/chest/duo_radio/
// checkpoint jujur ke aplikasi; GLOBAL_PRACTICE practice eksplisit
// atau fallback terakhir berlabel latihan pengulangan), start sesi
// persis payload duobot (android dulu, fields query, header
// Duodroid, levelIndex indeks dalam unit, tanpa pathLevelId/
// Specifics di POST; varian berikutnya hanya pada HTTP 400,
// termasuk tangga node practice + practice polos), pasangan bahasa
// node dari currentCourse pemilik path, error menampilkan alasan
// server tersanitasi, submit lesson marking duobot +
// pathLevelId/Specifics fallback batch android, practice sesi utuh
// heartsLeft:0 enableBonusPoints:false, XP dari xpGain.
// Transport ctx.net lite (mockable): host terkunci www.duolingo.com
// (cookie user) + android-api-cf.duolingo.com (Bearer jwt saja,
// cookie tidak dikirim ke sana); transport lite membuang cookie/
// authorization lintas origin saat redirect. Cap streaming per
// request: umum 2 MiB, khusus request pathSectioned bounded 16 MiB
// (bug live "Respons Duolingo terlalu besar" 2026-12-28), hanya node
// aktif yang disimpan dari responsnya. Cookie/JWT/password tidak
// pernah muncul di error/output. Parser/solver murni diekspor untuk
// tes offline; tidak ada jaringan asli di tes.
import { randomUUID } from 'node:crypto'

const BASE = 'https://www.duolingo.com'
const API_VERSION = '2017-06-30'
const RESPONSE_LIMIT = 2 * 1024 * 1024
// Khusus request node aktif: pathSectioned kursus besar (9 section,
// ratusan unit/level) terbukti live 2026-12-28 melebihi cap umum
// 2 MiB ("Respons Duolingo terlalu besar"). Cap khusus ini bounded
// 16 MiB dan hanya untuk request itu; request lain tetap 2 MiB.
// Yang disimpan dari responsnya hanya node aktif (lihat normalisasi),
// bukan seluruh path.
export const DUOLINGO_PATH_RESPONSE_LIMIT = 16 * 1024 * 1024
const TIMEOUT_MS = 25000
const MAX_COOKIE_LENGTH = 16384
const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
// Header host android persis duobot (config.py HEADERS).
const ANDROID_USER_AGENT = 'Duodroid/5.84.3 Dalvik/2.1.0 (Linux; U; Android 13;sdk_gphone_x86_64 Build/TE1A.220922.034)'
// Query fields POST /sessions persis duobot URL_SESSIONS (ter-decode).
export const DUOLINGO_SESSION_FIELDS = 'askPriorProficiency,beginner,challengeTimeTakenCutoff,' +
   'checkpointIndex,explanation{title,url,intro},fromLanguage,hardModeLevelIndex,' +
   'id,isV2,learningLanguage,levelIndex,levelSessionIndex,metadata,skillId,' +
   'trackingProperties,type,challenges,adaptiveChallenges,adaptiveInterleavedChallenges' +
   '{challenges,speakOrListenReplacementIndices},sessionStartExperiments,speechConfig' +
   '{authorizationToken,region,validDuration},ttsAnnotations'
// challengeTypes SESSION_PAYLOAD duobot persis (50 tipe; tanpa
// 'typeComplete' — tipe ekstra itu tidak ada di daftar duobot).
export const DUOLINGO_PATH_CHALLENGE_TYPES = [
   'assist', 'characterIntro', 'characterMatch', 'characterPuzzle',
   'characterSelect', 'characterTrace', 'characterTraceFreehand',
   'characterTraceFreehandIntro', 'characterTraceFreehandPartialRecall',
   'characterTraceFreehandRecall', 'completeReverseTranslation',
   'definition', 'dialogue', 'dialogueSelectSpeak', 'drillSpeak',
   'form', 'freeResponse', 'gapFill', 'judge', 'listen',
   'listenComplete', 'listenComprehension', 'listenIsolation',
   'listenMatch', 'listenSpeak', 'listenTap', 'match', 'name',
   'partialListen', 'partialReverseTranslate', 'patternTapComplete',
   'readComprehension', 'select', 'selectPronunciation',
   'selectTranscription', 'selectMinimalPairs', 'speak', 'syllableTap',
   'syllableListenTap', 'tapCloze', 'tapClozeTable', 'tapComplete',
   'tapCompleteTable', 'tapDescribe', 'translate', 'typeCloze',
   'typeClozeTable', 'typeCompleteTable',
   'writeComplete', 'writeWordBank'
]

// Field extended persis yang terbukti diterima live 2026-12-27 (15
// field); field inti adalah subset-nya untuk fallback 400/404.
const CORE_FIELDS = 'id,username,name,streak,totalXp,learningLanguage,fromLanguage,lingots,gems'
const EXTENDED_FIELDS = 'id,username,name,streak,totalXp,learningLanguage,fromLanguage,courses,achievements,streakData,currentCourseId,creationDate,hasPlus,lingots,gems'

export class DuolingoError extends Error {
   constructor(code, message, { status } = {}) {
      super(message)
      this.name = 'DuolingoError'
      this.code = code
      if (status !== undefined) this.status = status
   }
}
// Nama lama dipertahankan sebagai alias kelas yang sama.
export const DuolingoV2Error = DuolingoError
const fail = (code, message, options) => { throw new DuolingoError(code, message, options) }

// Potongan body error server untuk diagnosis dari paste pengguna:
// dibatasi 300 karakter, kontrol dibuang, pola mirip JWT/cookie
// disamarkan. Body error Duolingo tidak memuat kredensial kita,
// tapi sanitasi tetap wajib sebelum tampil di chat.
export const sanitizeDuolingoErrorBody = raw => {
   if (typeof raw !== 'string') return null
   const clean = raw.replace(/[\u0000-\u001f\u007f]+/g, ' ')
      .replace(/[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '<token>')
      .replace(/jwt_token=[^;\s]+/gi, 'jwt_token=<redacted>')
      .replace(/\s+/g, ' ').trim().slice(0, 300)
   return clean || null
}

const statusError = (status, detail = null) => {
   const suffix = detail ? ` Respons server: ${detail}` : ''
   if ([401, 403].includes(status))
      return new DuolingoError('SESSION_EXPIRED',
         `Sesi Duolingo kamu ditolak (HTTP ${status}): cookie kedaluwarsa atau tidak valid. Login ulang di chat pribadi dengan cookie baru dari duolingo.com.${suffix}`,
         { status })
   if (status === 404)
      return new DuolingoError('NOT_FOUND',
         `Endpoint Duolingo tidak ditemukan (HTTP 404); API-nya mungkin berubah. Coba lagi nanti, atau laporkan ke owner.${suffix}`,
         { status })
   if (status === 429)
      return new DuolingoError('RATE_LIMITED',
         `Duolingo membatasi permintaan (HTTP 429). Tunggu beberapa menit lalu coba lagi.${suffix}`,
         { status })
   if (status >= 500)
      return new DuolingoError('API_ERROR',
         `Server Duolingo bermasalah (HTTP ${status}). Coba lagi nanti.${suffix}`, { status })
   return new DuolingoError('API_ERROR',
      `Duolingo menolak permintaan (HTTP ${status}). Coba lagi nanti; bila terus gagal, login ulang dengan cookie baru.${suffix}`,
      { status })
}

// ------------------------------------------------------------
// Cookie / JWT
// ------------------------------------------------------------

// Parse header Cookie menjadi Map (nama duplikat: nilai terakhir menang).
// Mengembalikan Map kosong untuk input tidak valid; tidak pernah
// menggemakan nilai cookie.
export const parseDuolingoCookie = cookieString => {
   const cookies = new Map()
   if (typeof cookieString !== 'string' || cookieString.length > MAX_COOKIE_LENGTH) return cookies
   const raw = cookieString.replace(/^\s*cookie\s*:\s*/i, '')
      .replace(/[\r\n\t]+/g, ';').trim()
   if (!raw || /[\u0000-\u001f\u007f]/.test(raw)) return cookies
   for (const segment of raw.split(';')) {
      const part = segment.trim()
      if (!part) continue
      const eq = part.indexOf('=')
      if (eq <= 0) continue
      const name = part.slice(0, eq).trim()
      const value = part.slice(eq + 1).trim().replace(/^"(.*)"$/, '$1')
      if (name && value && !/[\s;]/.test(value)) cookies.set(name, value)
   }
   return cookies
}

const jwtPayload = token => {
   if (typeof token !== 'string') return null
   const parts = token.split('.')
   if (parts.length !== 3) return null
   try {
      // JWT memakai base64url; Buffer 'base64' lama bisa gagal/mis-decode.
      return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
   } catch { return null }
}

// User id numerik dari klaim sub JWT (cookie jwt_token atau token Bearer).
// Id ini hanya untuk membangun URL API, tidak untuk ditampilkan.
export const duolingoUserId = auth => {
   let token = null
   if (typeof auth === 'string' && /^Bearer\s+/i.test(auth)) token = auth.replace(/^Bearer\s+/i, '').trim()
   else if (typeof auth === 'string') token = parseDuolingoCookie(auth).get('jwt_token')
   const sub = jwtPayload(token)?.sub
   return sub != null && /^\d+$/.test(String(sub)) ? String(sub) : null
}

// Validasi/normalisasi cookie toleran (pola duolingo-session sumber):
// header Cookie lengkap (prefix "Cookie:" opsional), JWT polos, atau
// "Bearer <jwt>" diterima; segmen rusak (mis. g_state ber-spasi)
// dibuang, hanya jwt_token valid yang wajib. Return string
// ternormalisasi; tidak pernah menggemakan input.
const JWT_SHAPE = /^[A-Za-z0-9_-]+={0,2}\.[A-Za-z0-9_-]+={0,2}\.[A-Za-z0-9_-]+={0,2}$/
export const validateDuolingoCookie = input => {
   const invalid = () => fail('INVALID_COOKIE',
      'Format cookie Duolingo tidak valid. Kirim header Cookie lengkap dari duolingo.com yang memuat jwt_token (nama=nilai; nama2=nilai2).')
   if (typeof input !== 'string') invalid()
   const raw = input.replace(/^\s*cookie\s*:\s*/i, '')
      .replace(/[\r\n\t]+/g, ';').trim()
   if (!raw || raw.length > MAX_COOKIE_LENGTH ||
      /[\u0000-\u001f\u007f]/.test(raw)) invalid()
   const bearer = /^Bearer\s+(\S+)$/i.exec(raw)
   const bare = bearer ? bearer[1] : raw
   if (JWT_SHAPE.test(bare)) {
      if (bare.length < 16) invalid()
      return `jwt_token=${bare}`
   }
   const pairs = new Map()
   for (const segment of raw.split(';')) {
      const part = segment.trim()
      if (!part) continue
      const eq = part.indexOf('=')
      if (eq <= 0) continue
      const name = part.slice(0, eq).trim()
      const value = part.slice(eq + 1).trim().replace(/^"(.*)"$/, '$1')
      if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name) || !value ||
         /[\s;]/.test(value)) continue
      pairs.set(name, value)
   }
   const jwt = pairs.get('jwt_token')
   if (!jwt || !JWT_SHAPE.test(jwt)) invalid()
   return [...pairs].map(([name, value]) => `${name}=${value}`).join('; ')
}

const authHeaders = auth => {
   if (typeof auth === 'string' && /^Bearer\s+\S+$/.test(auth.trim()))
      return { authorization: `Bearer ${auth.trim().replace(/^Bearer\s+/i, '')}` }
   const cookies = parseDuolingoCookie(auth)
   if (!cookies.get('jwt_token'))
      fail('MISSING_TOKEN', 'Cookie Duolingo tidak memuat jwt_token. Salin cookie lengkap dari duolingo.com (sudah login), lalu login ulang di chat pribadi.')
   return { cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; ') }
}

// Dua host Duolingo saja yang boleh disentuh transport ini. Host
// android hanya untuk fallback sesi path (duobot): autentikasi
// Bearer jwt pengguna sendiri, cookie browser TIDAK dikirim ke sana.
export const DUOLINGO_HOSTS = {
   www: 'www.duolingo.com',
   android: 'android-api-cf.duolingo.com'
}
const bearerHeaders = auth => {
   const token = typeof auth === 'string' && /^Bearer\s+/i.test(auth.trim())
      ? auth.trim().replace(/^Bearer\s+/i, '')
      : parseDuolingoCookie(auth).get('jwt_token')
   if (!token)
      fail('MISSING_TOKEN', 'Cookie Duolingo tidak memuat jwt_token. Salin cookie lengkap dari duolingo.com (sudah login), lalu login ulang di chat pribadi.')
   return { authorization: `Bearer ${token}` }
}

// ------------------------------------------------------------
// Transport bounded, host terkunci
// ------------------------------------------------------------
const request = async (net, auth, pathname,
   { method = 'GET', body, host = 'www', maxBytes = RESPONSE_LIMIT } = {}) => {
   if (!net || typeof net.fetchBytes !== 'function')
      fail('INVALID_INPUT', 'Transport Duolingo tidak tersedia.')
   if (typeof pathname !== 'string' || !pathname.startsWith('/') || pathname.startsWith('//') ||
      /[\u0000-\u001f\u007f\\]/.test(pathname))
      fail('INVALID_INPUT', 'Path API Duolingo tidak valid.')
   // Cap per-request tetap bounded: pemanggil hanya boleh menaikkan
   // sampai cap khusus path, tidak pernah tak terbatas.
   if (!Number.isFinite(maxBytes) || maxBytes <= 0 ||
      maxBytes > DUOLINGO_PATH_RESPONSE_LIMIT)
      fail('INVALID_INPUT', 'Batas ukuran respons Duolingo tidak valid.')
   const hostname = DUOLINGO_HOSTS[host]
   if (!hostname) fail('INVALID_INPUT', 'Host API Duolingo tidak diizinkan.')
   const url = `https://${hostname}${pathname}`
   const headers = host === 'android' ? {
      // Persis duobot HEADERS: Duodroid UA + trace id + Bearer.
      // Tanpa accept-language/origin/referer browser, tanpa cookie.
      accept: 'application/json',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      'user-agent': ANDROID_USER_AGENT,
      'x-amzn-trace-id': `User=${duolingoUserId(auth) || ''}`,
      ...bearerHeaders(auth)
   } : {
      accept: 'application/json',
      'accept-language': 'id-ID,id;q=0.9,en;q=0.8',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      origin: BASE, referer: `${BASE}/`,
      'user-agent': USER_AGENT,
      ...authHeaders(auth)
   }
   let text
   try {
      if (typeof net.requestRaw === 'function') {
         // requestRaw bounded dan tidak throw pada HTTP >=400, jadi
         // body error bisa dibaca (cap maxBytes sama) dan potongannya
         // ditampilkan tersanitasi; fetchBytes/postJson membuang body
         // error. Transport lite asli selalu menyediakan requestRaw.
         const result = await net.requestRaw(url, {
            maxBytes, timeoutMs: TIMEOUT_MS, headers, method,
            ...(body !== undefined ? { body: JSON.stringify(body) } : {})
         })
         text = (result?.bytes ?? result?.buffer)?.toString('utf8') ?? ''
         if (result?.status >= 400)
            throw statusError(result.status, sanitizeDuolingoErrorBody(text))
      } else if (method === 'POST' && typeof net.postJson === 'function') {
         const result = await net.postJson(url, body ?? {},
            { maxBytes, timeoutMs: TIMEOUT_MS, headers })
         text = result?.text ?? ''
      } else {
         const result = await net.fetchBytes(url, {
            maxBytes, timeoutMs: TIMEOUT_MS, headers, method,
            ...(body !== undefined ? { body: JSON.stringify(body) } : {})
         })
         text = result?.bytes?.toString('utf8') ?? ''
      }
   } catch (error) {
      if (error instanceof DuolingoError) throw error
      const match = /HTTP (\d+)/.exec(error?.message || '')
      if (match) throw statusError(Number(match[1]))
      if (/terlalu besar|melebihi batas/i.test(error?.message || ''))
         fail('API_ERROR',
            `Respons Duolingo terlalu besar untuk dibaca (melebihi batas ${Math.round(maxBytes / (1024 * 1024))} MiB). Coba lagi nanti.`)
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError')
         fail('TIMEOUT', 'Duolingo tidak merespons dalam 25 detik. Coba lagi nanti.')
      fail('NETWORK_ERROR', 'Gagal menghubungi Duolingo. Coba lagi nanti.')
   }
   if (!text) return null
   try { return JSON.parse(text) }
   catch { fail('API_ERROR', 'Respons Duolingo tidak dapat dibaca (bukan JSON). Coba lagi nanti.') }
}

// Inspect endpoint profil Duolingo (path relatif, host terkunci).
// Dipertahankan untuk pemanggil lama; path sembarang di host lain
// tidak lagi bisa (dulu inspectEndpoint menerima URL apa pun = SSRF).
export const inspectDuolingoApi = async (net, auth, path, options = {}) => request(net, auth, path, options)

// ------------------------------------------------------------
// Normalisasi profil (defensif terhadap bentuk respons)
// ------------------------------------------------------------
const num = value => {
   const n = Number(value)
   return value != null && value !== '' && Number.isFinite(n) ? n : null
}
const text = value => typeof value === 'string' && value.trim() ? value.trim() : null
const asArray = value => Array.isArray(value) ? value
   : value && typeof value === 'object' ? Object.values(value) : []

export const normalizeDuolingoCourse = course => {
   if (!course || typeof course !== 'object') return null
   return {
      // id kursus hanya untuk mencocokkan currentCourseId, tidak ditampilkan.
      id: text(course.id),
      title: text(course.title) || text(course.name),
      learningLanguage: text(course.learningLanguage) || text(course.language),
      fromLanguage: text(course.fromLanguage),
      xp: num(course.xp) ?? num(course.totalXp),
      crowns: num(course.crowns) ?? num(course.crown)
   }
}

export const normalizeDuolingoAchievement = item => {
   if (!item || typeof item !== 'object') return null
   return {
      name: text(item.name) || text(item.title) || text(item.id),
      status: text(item.status) || (item.completed === true ? 'selesai'
         : item.completed === false ? 'belum' : null),
      count: num(item.count) ?? num(item.current) ?? num(item.progress),
      goal: num(item.goal) ?? num(item.target) ?? num(item.total)
   }
}

// Profil ternormalisasi untuk tampilan; id pengguna tidak ikut keluar.
export const normalizeDuolingoProfile = raw => {
   const profile = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
   const courses = asArray(profile.courses).map(normalizeDuolingoCourse).filter(Boolean)
   const achievements = asArray(profile.achievements).map(normalizeDuolingoAchievement).filter(Boolean)
   const learningLanguage = text(profile.learningLanguage)
   const currentCourseId = text(profile.currentCourseId)
   const profileFrom = text(profile.fromLanguage)
   const activeCourse = courses.find(course => currentCourseId && course.id === currentCourseId) ||
      courses.find(course => course.learningLanguage === learningLanguage &&
         course.fromLanguage === profileFrom) ||
      courses.find(course => course.learningLanguage === learningLanguage) || courses[0] || null
   const streakData = profile.streakData && typeof profile.streakData === 'object' ? profile.streakData : {}
   return {
      username: text(profile.username),
      name: text(profile.name),
      xp: num(profile.totalXp) ?? num(profile.xp) ?? activeCourse?.xp ?? null,
      // Streak utama kosong -> currentStreak.length dari streakData.
      streak: num(profile.streak) ?? num(streakData.currentStreak?.length) ?? null,
      longestStreak: num(streakData.longestStreak?.length) ?? num(streakData.longestStreak),
      hasPlus: typeof profile.hasPlus === 'boolean' ? profile.hasPlus : null,
      creationDate: num(profile.creationDate),
      level: num(profile.level),
      learningLanguage,
      fromLanguage: profileFrom || activeCourse?.fromLanguage || null,
      crowns: num(profile.crowns) ?? num(profile.crown) ?? activeCourse?.crowns ?? null,
      lingots: num(profile.lingots) ?? num(profile.lingot),
      gems: num(profile.gems) ?? num(profile.gem),
      courses,
      achievements
   }
}

const rawProfile = async (net, auth, options = {}) => {
   const userId = duolingoUserId(auth)
   if (!userId)
      fail('MISSING_USER_ID', 'Tidak dapat membaca user id dari jwt_token cookie. Salin cookie lengkap dari duolingo.com (sudah login), lalu login ulang di chat pribadi.')
   try {
      return await request(net, auth, `/${API_VERSION}/users/${userId}?fields=${EXTENDED_FIELDS}`, options)
   } catch (error) {
      // Field tambahan ditolak API: ulangi dengan field inti terverifikasi
      // agar dashboard/progress tetap jalan (courses/achievements kosong).
      if (error instanceof DuolingoError && [400, 404].includes(error.status))
         return request(net, auth, `/${API_VERSION}/users/${userId}?fields=${CORE_FIELDS}`, options)
      throw error
   }
}

// Verifikasi cookie bekerja. Mengembalikan { valid, username, profile }
// atau { valid: false, reason } — alasan tidak memuat cookie.
export const verifyDuolingoCookie = async (net, cookieString, options = {}) => {
   if (!cookieString || typeof cookieString !== 'string')
      return { valid: false, reason: 'Cookie kosong.' }
   if (!duolingoUserId(cookieString))
      return { valid: false, reason: 'jwt_token tidak ditemukan atau tidak valid di cookie. Salin semua cookie dari duolingo.com saat sudah login.' }
   try {
      const profile = normalizeDuolingoProfile(await rawProfile(net, cookieString, options))
      if (!profile.username && !profile.name)
         return { valid: false, reason: 'Duolingo tidak mengembalikan profil untuk cookie ini. Login ulang di browser lalu salin cookie baru.' }
      return { valid: true, username: profile.username || profile.name, profile }
   } catch (error) {
      return { valid: false, reason: error.message || 'Cookie tidak valid.' }
   }
}

// Login cookie = verifikasi saja. Tidak mengembalikan cookie agar
// tidak ter-echo ke chat/log.
export const duolingoLogin = async (net, cookieString, options = {}) => {
   const verified = await verifyDuolingoCookie(net, cookieString, options)
   if (!verified.valid) fail('INVALID_COOKIE', `Cookie tidak valid: ${verified.reason}`)
   return { username: verified.username, profile: verified.profile }
}

// ------------------------------------------------------------
// Login email/username + password
// ------------------------------------------------------------
// Endpoint dari riwayat kode pengguna sendiri (reverse engineering APK,
// commit 9d91e28/11fe795) + dokumentasi komunitas duolingo-client:
//   POST https://www.duolingo.com/2023-05-23/login
//        { identifier, password, distinctId }
//   POST https://www.duolingo.com/login  { login, password }
//        (200 walau password ditolak; cek field `failure`; JWT di
//        header respons `jwt`, user id di field `user_id`)
// Kandidat pertama yang dipakai; kandidat kedua HANYA bila yang pertama
// 404/405 (endpoint tidak ada) — password tidak dikirim berulang pada
// kegagalan kredensial/captcha agar tidak memicu kunci akun. JWT ditangkap
// defensif dari header `jwt`, Set-Cookie `jwt_token`, atau body
// (jwt_token/token/access_token/jwt, termasuk bersarang di data).
// Password tidak pernah disimpan, di-log, atau masuk pesan error.
const LOGIN_CANDIDATES = [
   { path: '/2023-05-23/login', body: (identifier, password, distinctId) => ({ identifier, password, distinctId }) },
   { path: '/login', body: (identifier, password) => ({ login: identifier, password }) }
]

const tokenFromLogin = (headers, body) => {
   const candidates = [
      headers?.get?.('jwt'),
      ...[...(headers?.getSetCookie?.() || []),
         headers?.get?.('set-cookie') || '']
         .map(value => /(?:^|[,;]\s*)jwt_token=([^;,]+)/.exec(value)?.[1]),
      body?.jwt_token, body?.token, body?.access_token, body?.jwt,
      body?.data?.jwt_token, body?.data?.token, body?.data?.access_token
   ]
   return candidates.find(value => typeof value === 'string' &&
      /^[A-Za-z0-9_-]+={0,2}\.[A-Za-z0-9_-]+={0,2}\.[A-Za-z0-9_-]+={0,2}$/.test(value.trim()))?.trim() || null
}

const loginFailure = (status, body) => {
   const text = [body?.failure, body?.error, body?.message, body?.code]
      .filter(value => typeof value === 'string').join(' ').toLowerCase()
   if (/captcha|recaptcha|blocked|challenge|verify.*human|robot/.test(text) || status === 403)
      return new DuolingoError('LOGIN_BLOCKED',
         'Login Duolingo ditolak pemeriksa keamanan (captcha/blokir IP, HTTP ' + status + '). ' +
         'Login pakai cookie saja sebagai gantinya: buka duolingo.com di browser, salin cookie, lalu login cookie di chat pribadi.',
         { status })
   if (/two.?factor|2fa|otp|verification code/.test(text))
      return new DuolingoError('LOGIN_2FA',
         'Akun Duolingo ini meminta verifikasi tambahan (2FA/kode) yang tidak bisa diselesaikan bot. Login pakai cookie dari browser saja.',
         { status })
   if (status === 429)
      return new DuolingoError('RATE_LIMITED',
         'Duolingo membatasi percobaan login (HTTP 429). Tunggu beberapa menit, atau login pakai cookie dari browser.',
         { status })
   if (status >= 500)
      return new DuolingoError('API_ERROR', `Server Duolingo bermasalah (HTTP ${status}). Coba lagi nanti.`, { status })
   return new DuolingoError('INVALID_CREDENTIALS',
      'Login Duolingo gagal: email/username atau password salah. Periksa lagi, atau login pakai cookie dari browser.',
      { status })
}

// Transport lite tidak mengekspos header respons, jadi JWT login
// ditangkap dari body (jwt_token/token/…) atau Set-Cookie jwt_token
// yang diserap cookie jar net.session(). Bila server hanya mengirim
// header `jwt` tanpa body/set-cookie, login gagal jujur dan user
// diarahkan login cookie (tidak mengarang sesi).
const postLogin = async (net, candidate, identifier, password, { distinctId } = {}) => {
   if (!net || typeof net.postJson !== 'function')
      fail('INVALID_INPUT', 'Transport Duolingo tidak tersedia.')
   const sess = typeof net.session === 'function' ? net.session() : net
   const url = `${BASE}${candidate.path}`
   let status = 200, body = null
   try {
      const result = await sess.postJson(url,
         candidate.body(identifier, password, distinctId), {
            maxBytes: RESPONSE_LIMIT, timeoutMs: TIMEOUT_MS,
            headers: {
               accept: 'application/json',
               'accept-language': 'id-ID,id;q=0.9,en;q=0.8',
               origin: BASE, referer: `${BASE}/`,
               'user-agent': USER_AGENT
            }
         })
      status = result?.status ?? 200
      try { body = result?.text ? JSON.parse(result.text) : null } catch { body = null }
   } catch (error) {
      if (error instanceof DuolingoError) throw error
      const match = /HTTP (\d+)/.exec(error?.message || '')
      if (!match) {
         if (error?.name === 'TimeoutError' || error?.name === 'AbortError')
            fail('TIMEOUT', 'Duolingo tidak merespons dalam 25 detik. Coba lagi nanti.')
         fail('NETWORK_ERROR', 'Gagal menghubungi Duolingo. Coba lagi nanti.')
      }
      status = Number(match[1])
   }
   let jarCookie = ''
   try { jarCookie = sess.jar?.header(new URL(url)) || '' } catch { jarCookie = '' }
   const headers = {
      get: name => name.toLowerCase() === 'set-cookie' ? jarCookie : null,
      getSetCookie: () => jarCookie ? [jarCookie] : []
   }
   return { status, headers, body }
}

// Login dengan email/username + password. Mengembalikan
// { cookie, username, profile } — cookie HANYA untuk disimpan
// terenkripsi oleh plugin, tidak untuk ditampilkan. Password tidak
// ikut keluar dari fungsi ini.
export const loginDuolingoWithPassword = async (net, identifier, password, options = {}) => {
   const id = typeof identifier === 'string' ? identifier.trim() : ''
   if (!id || id.length > 254 || /\s/.test(id) ||
      typeof password !== 'string' || !password || password.length > 256)
      fail('INVALID_CREDENTIALS', 'Format login tidak valid. Gunakan: login <email/username> <password> di chat pribadi.')
   const distinctId = options.distinctId || randomUUID()
   let attempt = await postLogin(net, LOGIN_CANDIDATES[0], id, password, { ...options, distinctId })
   if ([404, 405].includes(attempt.status))
      attempt = await postLogin(net, LOGIN_CANDIDATES[1], id, password, { ...options, distinctId })
   const token = tokenFromLogin(attempt.headers, attempt.body)
   const failed = attempt.body?.failure || attempt.body?.error
   if (!token || failed || attempt.status >= 400)
      throw loginFailure(attempt.status, attempt.body)
   const cookie = `jwt_token=${token}`
   const verified = await verifyDuolingoCookie(net, cookie, options)
   if (!verified.valid)
      fail('LOGIN_FAILED', 'Login Duolingo diterima tetapi sesi hasilnya tidak dapat diverifikasi. Login pakai cookie dari browser saja.')
   return { cookie, username: verified.username, profile: verified.profile }
}

export const getDuolingoProfile = async (net, auth, options = {}) =>
   normalizeDuolingoProfile(await rawProfile(net, auth, options))

export const getDuolingoAchievements = async (net, auth, options = {}) =>
   (await getDuolingoProfile(net, auth, options)).achievements

const unavailable = what => ({
   available: false,
   message: what === 'Leaderboard'
      ? 'Data liga tidak tersedia lewat API profil Duolingo yang terverifikasi di bot ini, dan di web pun peserta liga baru tampil setelah kamu gabung minggu berjalan (selesaikan satu pelajaran dulu). Buka duolingo.com/leaderboard untuk melihatnya; dashboard/progress/courses/achievements tetap bisa dari sini.'
      : 'Stories tidak tersedia lewat API profil Duolingo yang terverifikasi di bot ini, dan tidak ada di navigasi web Duolingo. Dashboard/progress/courses/achievements tetap bisa dari sini.'
})

// Leaderboard/stories: hanya ditampilkan bila profil ternyata memuatnya;
// selain itu jujur tidak tersedia (endpoint terpisah belum terverifikasi,
// menebaknya hanya menghasilkan 404 seperti sebelumnya).
export const getDuolingoLeaderboard = async (net, auth, options = {}) => {
   const raw = await rawProfile(net, auth, options)
   const entries = asArray(raw?.leaderboard?.users ?? raw?.leaderboard)
      .filter(entry => entry && typeof entry === 'object')
      .map(entry => ({
         name: text(entry.name) || text(entry.username),
         xp: num(entry.xp) ?? num(entry.score) ?? num(entry.totalXp)
      }))
      .filter(entry => entry.name)
   return entries.length ? { available: true, entries } : unavailable('Leaderboard')
}

export const getDuolingoStories = async (net, auth, options = {}) => {
   const raw = await rawProfile(net, auth, options)
   const stories = asArray(raw?.stories?.stories ?? raw?.stories)
      .filter(story => story && typeof story === 'object')
      .map(story => ({
         title: text(story.title) || text(story.name),
         language: text(story.language) || text(story.learningLanguage)
      }))
      .filter(story => story.title)
   return stories.length ? { available: true, stories } : unavailable('Stories')
}

// ------------------------------------------------------------
// Learn: sesi lesson (mulai + submit jawaban pengguna)
// ------------------------------------------------------------
// Tipe challenge yang diminta ke server: hanya yang bisa dikerjakan
// lewat chat WhatsApp (pilihan ganda / ketik / dengarkan). Tipe lain
// (speak, match, dll.) tidak diminta; bila server tetap mengirimnya,
// normalisasi menandainya unsupported dan plugin melewatinya jujur.
export const DUOLINGO_CHALLENGE_TYPES = [
   'assist', 'characterMatch', 'characterSelect',
   'completeReverseTranslation', 'extendedMatch', 'form',
   'judge', 'listen', 'listenComplete', 'listenTap', 'match', 'name',
   'readComprehension', 'select', 'selectTranscription', 'translate'
]

const LANGUAGE_CODE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/
const MAX_CHALLENGES = 40

// Media soal hanya dari host Duolingo/CDN-nya, https saja. URL lain
// dibuang saat normalisasi (tidak pernah di-fetch plugin).
export const isDuolingoMediaUrl = value => {
   try {
      const url = new URL(String(value ?? ''))
      return url.protocol === 'https:' &&
         (url.hostname === 'duolingo.com' || url.hostname.endsWith('.duolingo.com') ||
          url.hostname.endsWith('.cloudfront.net'))
   } catch { return false }
}
const mediaUrl = value => isDuolingoMediaUrl(value) ? String(value) : null

const tokenText = value => typeof value === 'string' ? text(value)
   : text(value?.text) || text(value?.phrase) || text(value?.character) ||
     text(value?.transliteration) || null

// Penilaian ketik longgar: huruf kecil, aksen/tanda baca diabaikan,
// spasi diringkas. Bukan longgar soal kata yang berbeda.
export const normalizeDuolingoAnswer = value => String(value ?? '')
   .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
   .toLowerCase().replace(/[’‘]/g, "'")
   .replace(/[^a-z0-9' ]+/g, ' ')
   .replace(/\s+/g, ' ').trim()

const promptOf = raw => {
   const prompt = raw.prompt
   const direct = typeof prompt === 'string' ? text(prompt)
      : text(prompt?.text) || text(prompt?.sentence)
   if (direct) return direct
   if (Array.isArray(raw.displayTokens) && raw.displayTokens.length)
      return raw.displayTokens
         .map(token => token?.isBlank ? '_____' : tokenText(token) || '')
         .join(' ').replace(/\s+([.,!?])/g, '$1').trim() || null
   return text(raw.sentence) || text(raw.question) || text(raw.text)
}

const audioOf = raw => mediaUrl(raw.tts) || mediaUrl(raw.audio) ||
   mediaUrl(raw.audioUrl) || mediaUrl(raw.prompt?.tts) ||
   mediaUrl(raw.prompt?.audio) || mediaUrl(raw.metadata?.tts) || null

// Normalisasi satu challenge mentah menjadi soal chat:
// { index, type, kind: 'choice'|'typing'|'unsupported', prompt,
//   options: [{text, image}], correctIndex, correctText,
//   correctSolutions, bank: [kata], audioUrl, imageUrl }
// Soal tanpa prompt/pilihan/jawaban yang bisa dinilai = unsupported,
// tidak pernah jadi soal kosong.
// options.allowUnknownAnswer: untuk auto learn — soal pilihan/ketik
// tetap bisa dikerjakan AI walau payload tidak memuat jawaban benar
// (correctIndex/correctText null; kebenaran jawaban AI tidak diketahui
// lokal dan tidak boleh diklaim pasti).
export const normalizeDuolingoChallenge = (raw, index = 0, options = {}) => {
   const challenge = raw && typeof raw === 'object' ? raw : {}
   const type = text(challenge.type) || 'unknown'
   const choices = (Array.isArray(challenge.choices) ? challenge.choices : [])
      .map(choice => ({
         text: tokenText(choice),
         image: mediaUrl(choice?.image),
         correct: choice?.correct === true
      }))
      .filter(choice => choice.text)
   let correctIndex = Number.isInteger(challenge.correctIndex)
      ? challenge.correctIndex
      : choices.findIndex(choice => choice.correct)
   if (correctIndex < 0 || correctIndex >= choices.length) correctIndex = null
   const correctSolutions = (Array.isArray(challenge.correctSolutions)
      ? challenge.correctSolutions : []).map(tokenText).filter(Boolean)
   const correctTokens = (Array.isArray(challenge.correctTokens)
      ? challenge.correctTokens : []).map(tokenText).filter(Boolean)
   const blank = Array.isArray(challenge.displayTokens)
      ? challenge.displayTokens.find(token => token?.isBlank) : null
   const bank = [...choices.map(choice => choice.text),
      ...(Array.isArray(challenge.tokens) ? challenge.tokens.map(tokenText).filter(Boolean) : [])]
   // Soal pencocokan pasangan (match/extendedMatch/characterMatch):
   // pairs[{learningToken, fromToken, …}] — bentuk dari solver
   // komunitas ancym0n/Cerolingo solveMatch (field alternatif
   // learningWord/character/phrase/token/source/prompt dan
   // fromWord/translation/transliteration/target/answer).
   const pairs = (Array.isArray(challenge.pairs) ? challenge.pairs : [])
      .map(pair => ({
         left: tokenText(pair?.learningToken) || tokenText(pair?.learningWord) ||
            tokenText(pair?.character) || tokenText(pair?.phrase) ||
            tokenText(pair?.token) || tokenText(pair?.source) || tokenText(pair?.prompt),
         right: tokenText(pair?.fromToken) || tokenText(pair?.fromWord) ||
            tokenText(pair?.translation) || tokenText(pair?.transliteration) ||
            tokenText(pair?.target) || tokenText(pair?.answer)
      }))
      .filter(pair => pair.left && pair.right)
   const base = {
      index, type, kind: 'unsupported',
      pairs,
      prompt: promptOf(challenge),
      options: choices.map(({ text: optionText, image }) => ({ text: optionText, image })),
      correctIndex,
      correctSolutions,
      correctText: correctSolutions[0] || correctTokens.join(' ') ||
         tokenText(blank) || (correctIndex != null ? choices[correctIndex].text : null),
      bank: [...new Set(bank)],
      audioUrl: audioOf(challenge),
      imageUrl: mediaUrl(challenge.image) || mediaUrl(challenge.prompt?.image) ||
         mediaUrl(challenge.metadata?.image) || null
   }
   if (['match', 'extendedMatch', 'characterMatch'].includes(type)) {
      if (pairs.length >= 2)
         return {
            ...base, kind: 'match',
            prompt: base.prompt || 'Pindutin ang magkapares — ketuk/ketik pasangan yang cocok:',
            correctText: pairs.map(pair => `${pair.left} = ${pair.right}`).join(', ')
         }
      return base
   }
   const choiceTypes = ['assist', 'characterSelect', 'form', 'judge',
      'readComprehension', 'select', 'selectTranscription']
   if (choiceTypes.includes(type)) {
      // selectTranscription tanpa audio tidak bisa didengar = lewati.
      if (type === 'selectTranscription' && !base.audioUrl) return base
      if (choices.length >= 2 && (correctIndex != null || options.allowUnknownAnswer))
         return { ...base, kind: 'choice', prompt: base.prompt || 'Pilih jawaban yang benar:' }
      return base
   }
   if (['translate', 'listenTap', 'name', 'completeReverseTranslation',
      'listen', 'listenComplete'].includes(type)) {
      if (['listen', 'listenTap', 'listenComplete'].includes(type) && !base.audioUrl)
         return base
      if (!base.correctText && !options.allowUnknownAnswer) return base
      // name dengan pilihan lebih enak sebagai tombol.
      if (type === 'name' && choices.length >= 2 &&
         (correctIndex != null || options.allowUnknownAnswer))
         return { ...base, kind: 'choice', prompt: base.prompt || 'Pilih jawaban yang benar:' }
      const prompt = base.prompt ||
         (type.startsWith('listen')
            ? '🎧 Dengarkan voice note di atas, lalu ketik yang kamu dengar.'
            : null)
      if (!prompt) return base
      return { ...base, kind: 'typing', prompt }
   }
   return base
}

// Nilai jawaban pengguna untuk soal ternormalisasi.
// -> { recognized, correct, pickedIndex, answerText }
export const gradeDuolingoAnswer = (challenge, answer) => {
   const input = String(answer ?? '').trim()
   if (!challenge || challenge.kind === 'unsupported' || !input)
      return { recognized: false, correct: false, pickedIndex: null, answerText: input }
   if (challenge.kind === 'match') {
      // Terima "kiri = kanan" per baris/koma, atau "1=a, 2=b" terhadap
      // kolom yang ditampilkan plugin (kanan dirotasi deterministik).
      const pairs = challenge.pairs || []
      const rightShown = pairs.map((_, i) => pairs[(i + 1) % pairs.length].right)
      const wanted = new Set(pairs.map(pair =>
         [normalizeDuolingoAnswer(pair.left), normalizeDuolingoAnswer(pair.right)]
            .sort().join('|')))
      const given = new Set()
      for (const part of input.split(/[\n;,]+/).map(item => item.trim()).filter(Boolean)) {
         const split = part.split(/=|->|:/).map(item => item.trim())
         if (split.length !== 2) continue
         let [a, b] = split
         const numA = /^\d+$/.test(a) ? Number(a) - 1 : -1
         const letterB = /^[a-z]$/i.test(b) ? b.toLowerCase().charCodeAt(0) - 97 : -1
         if (numA >= 0 && letterB >= 0 && pairs[numA] && rightShown[letterB]) {
            a = pairs[numA].left; b = rightShown[letterB]
         }
         given.add([normalizeDuolingoAnswer(a), normalizeDuolingoAnswer(b)].sort().join('|'))
      }
      if (!given.size)
         return { recognized: false, correct: false, pickedIndex: null, answerText: input }
      return {
         recognized: true,
         correct: given.size === wanted.size && [...given].every(item => wanted.has(item)),
         pickedIndex: null, answerText: input
      }
   }
   if (challenge.kind === 'choice') {
      let picked = null
      const number = Number.parseInt(input, 10)
      if (/^\d+$/.test(input) && number >= 1 && number <= challenge.options.length)
         picked = number - 1
      else {
         const normalized = normalizeDuolingoAnswer(input)
         picked = challenge.options.findIndex(option =>
            normalizeDuolingoAnswer(option.text) === normalized)
         if (picked < 0) picked = null
      }
      if (picked === null)
         return { recognized: false, correct: false, pickedIndex: null, answerText: input }
      return {
         recognized: true,
         correct: picked === challenge.correctIndex,
         pickedIndex: picked,
         answerText: challenge.options[picked].text
      }
   }
   const accepted = [challenge.correctText, ...(challenge.correctSolutions || [])]
      .filter(Boolean).map(normalizeDuolingoAnswer)
   return {
      recognized: true,
      correct: accepted.includes(normalizeDuolingoAnswer(input)),
      pickedIndex: null,
      answerText: input
   }
}

// ------------------------------------------------------------
// Auto learn: solver berlapis (payload pasti -> AI gateway bot)
// ------------------------------------------------------------
// Label jujur sesi GLOBAL_PRACTICE (mode practice eksplisit) untuk UI.
export const DUOLINGO_PRACTICE_LABEL =
   'latihan pengulangan dari server (materi bisa yang sudah selesai, bukan lesson path terbaru)'

// Jawaban pasti dari payload challenge, atau null bila payload tidak
// memuatnya (baru saat itu AI gateway ditanya).
export const solveDuolingoChallengePayload = challenge => {
   if (!challenge || challenge.kind === 'unsupported') return null
   if (challenge.kind === 'choice' && challenge.correctIndex != null &&
      challenge.options?.[challenge.correctIndex])
      return {
         source: 'payload', pickedIndex: challenge.correctIndex,
         answerText: challenge.options[challenge.correctIndex].text, correct: true
      }
   if (challenge.kind === 'match' && challenge.pairs?.length)
      return {
         source: 'payload', pickedIndex: null,
         answerText: challenge.correctText, correct: true
      }
   if (challenge.kind === 'typing' && challenge.correctText)
      return {
         source: 'payload', pickedIndex: null,
         answerText: challenge.correctText, correct: true
      }
   return null
}

// Soal dengarkan tanpa transkrip di prompt tidak bisa dijawab AI teks:
// audio tidak dikirim ke gateway, jadi jangan menebak. Auto learn
// melewatinya seperti tombol "tidak bisa mendengar sekarang"
// (skipped + jawaban kosong di payload submit; tidak ada field
// cantListen terverifikasi di sumber komunitas), sesi tetap submit.
export const duolingoChallengeNeedsAudio = challenge =>
   ['listen', 'listenTap', 'listenComplete', 'selectTranscription']
      .includes(challenge?.type) && !solveDuolingoChallengePayload(challenge)

// Prompt AI gateway: soal + pilihan/bank kata saja, tanpa cookie,
// tanpa jawaban benar payload, format balasan dikunci ketat.
export const buildDuolingoAiPrompt = (challenge, { learningLanguage, fromLanguage } = {}) => {
   const lines = [
      'Kamu menjawab soal Duolingo. Ikuti format balasan persis; ' +
      'jangan menambah penjelasan, jangan mengarang pilihan di luar daftar.',
      `Kursus Duolingo: belajar ${learningLanguage || '?'} dari ${fromLanguage || '?'}.`,
      `Tipe soal: ${challenge.type}`,
      `Soal: ${challenge.prompt}`
   ]
   if (challenge.kind === 'match')
      lines.push('Pasangan kiri:', ...challenge.pairs.map((pair, i) => `${i + 1}. ${pair.left}`),
         'Pilihan kanan:', ...challenge.pairs.map((pair, i) => `${String.fromCharCode(97 + i)}. ${pair.right}`),
         'Balas HANYA pasangan dalam format 1=a, 2=b, dst, tanpa penjelasan.')
   else if (challenge.kind === 'choice')
      lines.push('Pilihan:', ...challenge.options.map((option, i) => `${i + 1}. ${option.text}`),
         'Balas HANYA nomor pilihan yang benar (satu angka), tanpa penjelasan.')
   else {
      if (challenge.bank?.length)
         lines.push(`Bank kata (susun hanya dari kata ini): ${challenge.bank.join(' • ')}`)
      lines.push('Balas HANYA teks jawaban akhirnya, satu baris, tanpa penjelasan.')
   }
   return lines.join('\n')
}

// Parse balasan AI secara ketat + validasi terhadap pilihan/bank kata.
// -> { pickedIndex, answerText } atau null bila format tidak valid /
// jawaban di luar pilihan. Nomor yang ambigu (dua angka berbeda)
// ditolak, bukan ditebak.
export const parseDuolingoAiAnswer = (challenge, reply) => {
   const text = String(reply ?? '').trim()
   if (!challenge || challenge.kind === 'unsupported' || !text || text.length > 500)
      return null
   if (challenge.kind === 'choice') {
      const normalized = normalizeDuolingoAnswer(text)
      const byText = challenge.options.findIndex(option =>
         normalizeDuolingoAnswer(option.text) === normalized)
      if (byText >= 0)
         return { pickedIndex: byText, answerText: challenge.options[byText].text }
      const numbers = [...new Set((text.match(/\d+/g) || []).map(Number))]
      if (numbers.length !== 1) return null
      const picked = numbers[0] - 1
      if (picked < 0 || picked >= challenge.options.length) return null
      // Selain nomor (dan label "jawaban:"), tidak boleh ada teks lain
      // yang bisa berarti pilihan berbeda.
      const rest = normalizeDuolingoAnswer(text.replace(/\d+/g, ' '))
         .replace(/\b(jawaban|pilihan|nomor|answer|option)\b/g, '').trim()
      if (rest) return null
      return { pickedIndex: picked, answerText: challenge.options[picked].text }
   }
   if (challenge.kind === 'match') {
      const graded = gradeDuolingoAnswer(challenge, text)
      return graded.recognized && graded.correct
         ? { pickedIndex: null, answerText: challenge.correctText } : null
   }
   const firstLine = text.split(/\r?\n/).map(line => line.trim()).find(Boolean) || ''
   const answer = firstLine
      .replace(/^(jawaban|answer)\s*[:\-]\s*/i, '')
      .replace(/^["'“”]+|["'“”]+$/g, '').trim()
   if (!answer || answer.length > 200) return null
   if (challenge.bank?.length) {
      const bank = new Set(challenge.bank.map(normalizeDuolingoAnswer))
      const words = normalizeDuolingoAnswer(answer).split(' ').filter(Boolean)
      if (!words.length || words.some(word => !bank.has(word))) return null
   }
   return { pickedIndex: null, answerText: answer }
}

// ------------------------------------------------------------
// Node path aktif (lesson terbaru yang belum selesai)
// ------------------------------------------------------------
// Field seminimal bukti live 2026-12-28 + totalXp untuk verifikasi
// sesudah submit; index/teachingObjective dibuang (tidak dipakai
// logika/label utama). pathLevelMetadata SENGAJA utuh, tidak
// dipersempit ke skillId/anchorSkillId/pathLevelClientData saja:
// submit lesson mengirimnya apa adanya sebagai pathLevelSpecifics
// (bentuk duobot), dan tidak ada bukti server menerima specifics
// yang dipangkas — memangkasnya berisiko XP/node tidak maju lagi.
// Ukuran respons ditangani cap khusus DUOLINGO_PATH_RESPONSE_LIMIT.
// pathSectioned hanya untuk kursus aktif akun.
const PATH_FIELDS = 'totalXp,currentCourse{id,learningLanguage,fromLanguage,title,pathSectioned{units{' +
   'levels{id,state,finishedSessions,totalSessions,' +
   'debugName,type,subtype,hasLevelReview,pathLevelMetadata,pathLevelClientData}}}}'

// Normalisasi respons pathSectioned -> { totalXp, course, node }
// dengan node = tepat satu level state='active' (atau null bila
// tidak ada). course = pasangan bahasa currentCourse pemilik path
// (sumber pasangan bahasa sesi node; profil/pilihan lama bisa beda
// kursus — live 2026-12-29 aktif en/id, pilihan lama en/tl -> 400
// semua varian). id level/skill hanya untuk membangun permintaan
// sesi, tidak ditampilkan mentah ke chat.
export const normalizeDuolingoActivePathNode = raw => {
   const cc = raw?.currentCourse && typeof raw.currentCourse === 'object'
      ? raw.currentCourse : {}
   const course = {
      learningLanguage: text(cc.learningLanguage),
      fromLanguage: text(cc.fromLanguage),
      title: text(cc.title)
   }
   const sections = asArray(cc.pathSectioned)
   for (const section of sections) {
      const units = asArray(section?.units)
      for (let unitIndex = 0; unitIndex < units.length; unitIndex++) {
         const unit = units[unitIndex]
         const levels = asArray(unit?.levels)
         for (let levelPosition = 0; levelPosition < levels.length; levelPosition++) {
            const level = levels[levelPosition]
            if (!level || level.state !== 'active') continue
            const metadata = level.pathLevelMetadata &&
               typeof level.pathLevelMetadata === 'object'
               ? level.pathLevelMetadata : {}
            // duobot membaca skillIds node practice dari
            // level.pathLevelClientData (selevel level, bukan di
            // dalam metadata); metadata.pathLevelClientData hanya
            // fallback bentuk lama.
            const clientData = level.pathLevelClientData &&
               typeof level.pathLevelClientData === 'object'
               ? level.pathLevelClientData
               : metadata.pathLevelClientData &&
                  typeof metadata.pathLevelClientData === 'object'
                  ? metadata.pathLevelClientData : {}
            const skillIds = asArray(clientData.skillIds ?? metadata.skillIds)
               .map(value => text(value) || (num(value) != null ? String(value) : null))
               .filter(Boolean)
            const skillId = text(metadata.skillId) ||
               (num(metadata.skillId) != null ? String(metadata.skillId) : null) ||
               skillIds[0] || null
            const debugName = text(level.debugName)
            // levelIndex persis duobot get_next_lesson: indeks level
            // aktif di dalam unitnya (enumerate), bukan "Level N"
            // debugName dan bukan metadata.
            const levelIndex = levelPosition
            return {
               totalXp: num(raw?.totalXp), course,
               node: {
                  id: text(level.id) ||
                     (num(level.id) != null ? String(level.id) : null),
                  state: 'active',
                  type: text(level.type),
                  subtype: text(level.subtype),
                  debugName,
                  finishedSessions: num(level.finishedSessions) ?? 0,
                  totalSessions: num(level.totalSessions),
                  hasLevelReview: level.hasLevelReview === true,
                  sectionIndex: num(section?.index),
                  unitIndex,
                  teachingObjective: text(unit?.teachingObjective),
                  levelPosition,
                  levelIndex,
                  skillId,
                  skillIds: skillIds.length ? skillIds
                     : skillId ? [skillId] : [],
                  anchorSkillId: text(metadata.anchorSkillId) ||
                     text(clientData.anchorSkillId) || skillId,
                  // Node practice live 2026-12-29: metadata hanya
                  // anchorSkillId dkk. (tanpa skillId), clientData
                  // skillIds[7] + practiceType null. practiceType
                  // disimpan apa adanya (null tetap null) agar
                  // varian start bisa membedakannya.
                  practiceType: text(clientData.practiceType) || null,
                  pathLevelMetadata: metadata
               }
            }
         }
      }
   }
   return { totalXp: num(raw?.totalXp), course, node: null }
}

export const getDuolingoActivePathNode = async (net, auth, options = {}) => {
   const userId = duolingoUserId(auth)
   if (!userId)
      fail('MISSING_USER_ID', 'Tidak dapat membaca user id dari jwt_token cookie. Salin cookie lengkap dari duolingo.com (sudah login), lalu login ulang di chat pribadi.')
   // Cap khusus 16 MiB hanya di sini (path kursus besar); options
   // pemanggil tidak boleh menimpanya. Normalisasi hanya menyimpan
   // node aktif, seluruh path tidak masuk state pengguna.
   const raw = await request(net, auth,
      `/${API_VERSION}/users/${userId}?fields=${PATH_FIELDS}`,
      { ...options, maxBytes: DUOLINGO_PATH_RESPONSE_LIMIT })
   return normalizeDuolingoActivePathNode(raw)
}

// Label UI node aktif: debugName + sesi berikutnya/total + unit.
export const formatDuolingoPathNodeLabel = node => {
   if (!node) return 'lesson path terbaru'
   const name = node.debugName || node.teachingObjective || 'Lesson'
   const session = node.totalSessions
      ? `sesi ${Math.min(node.finishedSessions + 1, node.totalSessions)}/${node.totalSessions}`
      : `sesi ${node.finishedSessions + 1}`
   const unit = node.unitIndex != null ? `Unit ${node.unitIndex + 1}` : null
   return [name, session, unit].filter(Boolean).join(' • ')
}

// Tipe node yang bisa dikerjakan bot; selain ini (story/chest/
// duo_radio/checkpoint/dll.) jujur diarahkan ke aplikasi.
export const duolingoPathNodeSupported = node =>
   Boolean(node?.id) && ['skill', 'practice', 'unit_review'].includes(node.type)

// Body POST /sessions untuk node aktif (SESSION_PAYLOAD duobot
// persis; pathLevelId/Specifics hanya untuk submit, tidak pernah di
// POST start — menambahkannya tetap 400 live 2026-12-29). Null bila
// node tidak didukung / skillId tidak terbaca — jangan menembak
// LESSON untuk node yang bukan skill.
export const buildDuolingoPathSessionRequest = (node,
   { fromLanguage, learningLanguage } = {},
   { challengeTypes = DUOLINGO_PATH_CHALLENGE_TYPES, variant = null } = {}) => {
   if (!duolingoPathNodeSupported(node)) return null
   const common = {
      challengeTypes,
      fromLanguage, learningLanguage,
      isV2: true,
      forceChallengeTypes: false, isHarderPractice: false,
      isFirstLesson: false, smartTipsVersion: 2,
      zhTw: false, isResurrectedShorterLesson: false
   }
   // Node tersimpan dari versi lama mungkin levelIndex-nya turunan
   // debugName; levelPosition (indeks dalam unit) selalu menang.
   const levelIndex = node.levelPosition ?? node.levelIndex ?? 0
   if (node.type === 'skill') {
      if (!node.skillId) return null
      const isLast = node.totalSessions != null &&
         node.finishedSessions + 1 >= node.totalSessions
      if (isLast && node.hasLevelReview)
         return {
            ...common, type: 'LEVEL_REVIEW',
            skillId: node.skillId, levelIndex,
            generatorIdentifiersOfRecentMistakes: []
         }
      return {
         ...common, type: 'LESSON',
         skillId: node.skillId, levelIndex,
         levelSessionIndex: node.finishedSessions ?? 0
      }
   }
   if (node.type === 'practice') {
      // Node practice live 2026-12-29 (Personalised Practice,
      // debugName 'Course Practice 43', practiceType null, metadata
      // hanya anchorSkillId): LEXEME_PRACTICE persis duobot tetap
      // 400 di kedua host, jadi varian berikutnya (hanya dicoba
      // startDuolingoPathSession pada HTTP 400, berlabel jujur di
      // UI lewat requestType) adalah GLOBAL_PRACTICE membawa
      // skillIds node ini, lalu LESSON anchorSkillId. Duobot
      // sendiri tidak mencontohkan practiceType null.
      const skillIds = node.skillIds?.length
         ? node.skillIds
         : node.skillId ? [node.skillId] : []
      if (variant === 'global-practice')
         return {
            ...common, type: 'GLOBAL_PRACTICE',
            skillIds,
            levelSessionIndex: node.finishedSessions ?? 0,
            enableBonusPoints: true, isFinalLevel: false, juicy: true
         }
      if (variant === 'anchor-lesson') {
         if (!node.anchorSkillId) return null
         return {
            ...common, type: 'LESSON',
            skillId: node.anchorSkillId, levelIndex,
            levelSessionIndex: node.finishedSessions ?? 0
         }
      }
      return {
         ...common, type: 'LEXEME_PRACTICE',
         skillIds,
         levelSessionIndex: node.finishedSessions ?? 0,
         lexemePracticeType: 'practice_level'
      }
   }
   // unit_review
   if (!node.anchorSkillId) return null
   return {
      ...common, type: 'UNIT_REVIEW', skillIds: [node.anchorSkillId]
   }
}

const validateSession = session => {
   if (!session || typeof session !== 'object' || session.id == null ||
      !Array.isArray(session.challenges) || !session.challenges.length)
      fail('API_ERROR', 'Duolingo tidak mengembalikan sesi lesson yang bisa dikerjakan. Coba lagi nanti, atau kerjakan lesson di aplikasi Duolingo.')
   if (session.challenges.length > MAX_CHALLENGES)
      session.challenges = session.challenges.slice(0, MAX_CHALLENGES)
   return session
}

const hostStatus = error => error?.status != null
   ? `HTTP ${error.status}` : (error?.code || 'gagal')

// Mulai sesi node path aktif persis duobot: android dulu, varian
// berikutnya hanya pada HTTP 400 (lihat urutan di dalam).
// -> { session, host: 'www'|'android', requestType, fallbackPractice }
export const startDuolingoPathSession = async (net, auth, node,
   { fromLanguage, learningLanguage } = {}, options = {}) => {
   if (!LANGUAGE_CODE.test(String(fromLanguage ?? '')) ||
      !LANGUAGE_CODE.test(String(learningLanguage ?? '')))
      fail('INVALID_INPUT', 'Pasangan bahasa kursus Duolingo tidak valid. Cek daftar kursusmu lalu coba lagi.')
   const course = { fromLanguage, learningLanguage }
   const exact = buildDuolingoPathSessionRequest(node, course)
   if (!exact)
      fail('PATH_NODE_UNSUPPORTED',
         `Node aktif Duolingo (${node?.type || 'tidak dikenal'}) tidak bisa dikerjakan lewat bot. Selesaikan node ini di aplikasi Duolingo, atau kerjakan latihan pengulangan dengan mode practice.`)
   // Urutan percobaan (hanya lanjut pada HTTP 400, penolakan bentuk
   // payload; 401/403/429/5xx langsung berhenti):
   // 1. android persis duobot (host+header+fields+payload)
   // 2. www payload yang sama (cookie)
   // 3. android challengeTypes minimal (tipe yang bot bisa nilai)
   // 4. www challengeTypes minimal
   // Node practice saja, sesudah itu (live 2026-12-29 LEXEME_PRACTICE
   // practiceType null tetap 400 kedua host):
   // 5-6. GLOBAL_PRACTICE membawa skillIds node (android, www)
   // 7-8. LESSON anchorSkillId (android, www)
   // Varian practice bukan fallback diam-diam: requestType
   // dikembalikan dan plugin melabelinya jujur sebagai node practice.
   const minimal = buildDuolingoPathSessionRequest(node, course,
      { challengeTypes: DUOLINGO_CHALLENGE_TYPES })
   const attempts = [
      { host: 'android', body: exact },
      { host: 'www', body: exact },
      { host: 'android', body: minimal },
      { host: 'www', body: minimal }
   ]
   if (node.type === 'practice')
      for (const variant of ['global-practice', 'anchor-lesson']) {
         const body = buildDuolingoPathSessionRequest(node, course, { variant })
         if (body) attempts.push(
            { host: 'android', body }, { host: 'www', body })
      }
   // Varian terakhir: GLOBAL_PRACTICE polos persis mode practice
   // eksplisit (tanpa skillIds, tanpa fields query, www+cookie) —
   // bentuk yang terbukti pernah jalan. Berlabel fallbackPractice:
   // XP bisa naik tapi node path TIDAK maju, plugin wajib jujur.
   attempts.push({ host: 'www', plainPractice: true, body: {
      challengeTypes: DUOLINGO_CHALLENGE_TYPES,
      fromLanguage, learningLanguage, type: 'GLOBAL_PRACTICE',
      enableBonusPoints: true, isFinalLevel: false, isV2: true,
      juicy: true, smartTipsVersion: 2
   } })
   const path = `/${API_VERSION}/sessions?fields=${DUOLINGO_SESSION_FIELDS}`
   const failures = []
   for (const attempt of attempts) {
      try {
         const session = await request(net, auth,
            attempt.plainPractice ? `/${API_VERSION}/sessions` : path,
            { ...options, method: 'POST', body: attempt.body, host: attempt.host })
         return { session: validateSession(session), host: attempt.host, requestType: attempt.body.type, fallbackPractice: attempt.plainPractice === true }
      } catch (error) {
         if (!(error instanceof DuolingoError) || error.status !== 400) throw error
         failures.push(`${attempt.body.type} ${DUOLINGO_HOSTS[attempt.host]} ${hostStatus(error)}` +
            (error.message.includes('Respons server:')
               ? ` (${error.message.split('Respons server: ')[1]})` : ''))
      }
   }
   fail('API_ERROR',
      'Duolingo menolak memulai lesson path terbaru (' +
      failures.join('; ') + '). ' +
      'Coba lagi nanti, selesaikan lesson di aplikasi, atau pakai mode practice.',
      { status: 400 })
}

// Mulai sesi practice (GLOBAL_PRACTICE, mode eksplisit): sesi latihan
// berikutnya dari server, materi bisa pengulangan.
export const startDuolingoSession = async (net, auth, { fromLanguage, learningLanguage } = {}, options = {}) => {
   if (!LANGUAGE_CODE.test(String(fromLanguage ?? '')) ||
      !LANGUAGE_CODE.test(String(learningLanguage ?? '')))
      fail('INVALID_INPUT', 'Pasangan bahasa kursus Duolingo tidak valid. Cek daftar kursusmu lalu coba lagi.')
   const session = await request(net, auth, `/${API_VERSION}/sessions`, {
      ...options,
      method: 'POST',
      body: {
         challengeTypes: DUOLINGO_CHALLENGE_TYPES,
         fromLanguage, learningLanguage,
         type: 'GLOBAL_PRACTICE', enableBonusPoints: false,
         isFinalLevel: false, isV2: true, juicy: true, smartTipsVersion: 2
      }
   })
   return validateSession(session)
}

const xpFromResult = result =>
   num(result?.xpGain) ?? num(result?.xpGained) ?? num(result?.xp) ??
   num(result?.xpGainedInSession) ?? null

// Submit sesi. Tanpa pathNode: bentuk practice terverifikasi
// komunitas (sesi utuh tanpa mutasi + heartsLeft:0, enableBonusPoints
// false). Dengan pathNode: bentuk lesson duobot — challenge ditandai
// correct (sesuai penilaian lokal sebenarnya)/timeTaken 800-1500/
// numHintsTapped 0/highlights []/guess jawaban, progressUpdates
// dibuang, pathLevelId + pathLevelSpecifics ditambah,
// enableBonusPoints:true; PUT langsung www dulu, ditolak 4xx ->
// fallback POST /batch di android-api-cf + Bearer (PUT
// sessions/{id}?fields=trackingProperties). XP hanya dari respons
// server (xpGain); gagal total = error menyebut host+status.
export const submitDuolingoSession = async (net, auth, session, {
   answers = [], startedAt = Date.now(), endedAt = Date.now(),
   pathNode = null, random = Math.random
} = {}, options = {}) => {
   if (!session || typeof session !== 'object' || session.id == null ||
      !Array.isArray(session.challenges))
      fail('INVALID_INPUT', 'Sesi lesson Duolingo tidak valid untuk disubmit.')
   let streak = 0, maxInLessonStreak = 0
   for (const answer of answers) {
      streak = answer?.correct ? streak + 1 : 0
      maxInLessonStreak = Math.max(maxInLessonStreak, streak)
   }
   const endTime = Math.floor(Math.max(endedAt, startedAt + 1000) / 1000)
   const startTime = Math.min(Math.floor(startedAt / 1000), endTime - 1)
   const sessionPath =
      `/${API_VERSION}/sessions/${encodeURIComponent(String(session.id))}`
   if (!pathNode) {
      const body = {
         ...session,
         heartsLeft: 0, startTime, enableBonusPoints: false, endTime,
         failed: false,
         maxInLessonStreak: Math.max(maxInLessonStreak, 1),
         shouldLearnThings: true
      }
      const result = await request(net, auth, sessionPath,
         { ...options, method: 'PUT', body })
      return {
         xpGained: xpFromResult(result),
         heartsLeft: num(result?.heartsLeft) ?? num(result?.health?.heartsLeft),
         streak: num(result?.streak), host: 'www'
      }
   }
   const { progressUpdates, ...restSession } = session
   const body = {
      ...restSession,
      challenges: session.challenges.map((challenge, i) => ({
         ...challenge,
         correct: answers[i]?.correct === true,
         timeTaken: 800 + Math.floor(random() * 701),
         numHintsTapped: 0,
         highlights: [],
         guess: typeof answers[i]?.answerText === 'string'
            ? answers[i].answerText : ''
      })),
      heartsLeft: 0, startTime, enableBonusPoints: true, endTime,
      failed: false,
      maxInLessonStreak: Math.max(maxInLessonStreak, 1),
      shouldLearnThings: true,
      pathLevelId: pathNode.id,
      pathLevelSpecifics: pathNode.pathLevelMetadata || {}
   }
   try {
      const result = await request(net, auth, sessionPath,
         { ...options, method: 'PUT', body })
      return {
         xpGained: xpFromResult(result),
         heartsLeft: num(result?.heartsLeft) ?? num(result?.health?.heartsLeft),
         streak: num(result?.streak), host: 'www'
      }
   } catch (error) {
      if (!(error instanceof DuolingoError) ||
         !(error.status >= 400 && error.status < 500)) throw error
      try {
         const batch = await request(net, auth, `/${API_VERSION}/batch`, {
            ...options, method: 'POST', host: 'android',
            body: {
               requests: [{
                  method: 'PUT',
                  url: `${sessionPath}?fields=trackingProperties`,
                  body
               }]
            }
         })
         // Respons batch: {responses:[{body|...}]}; body bisa objek
         // atau string JSON. Bentuk tak dikenal = XP tidak dilaporkan,
         // bukan dikarang.
         let inner = batch?.responses?.[0]?.body ?? batch?.responses?.[0] ?? batch
         if (typeof inner === 'string') {
            try { inner = JSON.parse(inner) } catch { inner = null }
         }
         return {
            xpGained: xpFromResult(inner),
            heartsLeft: num(inner?.heartsLeft) ??
               num(inner?.health?.heartsLeft),
            streak: num(inner?.streak), host: 'android'
         }
      } catch (androidError) {
         fail('API_ERROR',
            `Submit lesson Duolingo ditolak ` +
            `(www.duolingo.com ${hostStatus(error)}; ` +
            `android-api-cf.duolingo.com ${hostStatus(androidError)}). ` +
            'XP belum naik dari lesson ini.',
            { status: androidError?.status ?? error.status })
      }
   }
}

// Referensi endpoint yang dipakai bot (dua host Duolingo saja).
export const DUOLINGO_ENDPOINTS = {
   base: BASE,
   androidBase: `https://${DUOLINGO_HOSTS.android}`,
   profile: id => `/${API_VERSION}/users/${id}?fields=${CORE_FIELDS}`,
   path: id => `/${API_VERSION}/users/${id}?fields=${PATH_FIELDS}`,
   sessions: `/${API_VERSION}/sessions`,
   batch: `/${API_VERSION}/batch`
}
