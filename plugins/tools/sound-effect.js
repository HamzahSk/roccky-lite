// commands: bass, blown, chipmunk, deep, earrape, fast, fat, nightcore, reverse, robot, slow, smooth, vibrato, echo, tremolo, cave, haunted, underwater, cursed, dizzy, demonic, alien, ghost, glitch, vintage, telephone, 8d, drunk, helium, muted, underworld, squirrel, boostbass, boosttreble, whisper, darthvader, chipdemon, megaphone, immersive, reverb, tupai
// description: efek suara ffmpeg (reply audio/VN/video)
// Port dari roccky_bot plugins/tools/sound-effect.js (40 efek, filter persis
// dari switch sumber; bentuk -af/-filter:a/-filter_complex diseragamkan jadi
// string filter audio saja) + tupai (atempo=0.6,asetrate=70000).
// Konversi lewat antrean ffmpeg global (lib/media/ffmpeg.js) dan limit/progress
// lewat runConvertJob (lib/media/ffmpeg-command.js).
import { resolveMedia } from '../../lib/core/tools-shared.js';
import { convertMedia, probeDuration } from '../../lib/media/ffmpeg.js';
import { runConvertJob } from '../../lib/media/ffmpeg-command.js';

const MAX_BYTES = 16 * 1048576;
const MAX_SECONDS = 900; // 15 menit

// String filter audio ffmpeg saja (tanpa -af), diekspor untuk tes.
export const SOUND_EFFECTS = {
  bass: 'equalizer=f=94:width_type=o:width=2:g=30',
  blown: 'acrusher=.1:1:64:0:log',
  chipmunk: 'atempo=0.5,asetrate=65100',
  deep: 'atempo=4/4,asetrate=44500*2/3',
  earrape: 'volume=12',
  fast: 'atempo=1.63,asetrate=44100',
  fat: 'atempo=1.6,asetrate=22100',
  nightcore: 'atempo=1.06,asetrate=44100*1.25',
  reverse: 'areverse',
  robot: "afftfilt=real='hypot(re,im)*sin(0)':imag='hypot(re,im)*cos(0)':win_size=512:overlap=0.75",
  slow: 'atempo=0.7,asetrate=44100',
  smooth: 'lowpass=f=3000,highpass=f=200',
  vibrato: 'vibrato=f=5.0',
  echo: 'aecho=0.8:0.9:1000:0.3',
  tremolo: 'tremolo=f=5.0:d=0.7',
  cave: 'aecho=0.8:0.88:60:0.4',
  haunted: 'aecho=0.9:0.9:1000:0.6,asetrate=22050',
  underwater: 'aecho=0.6:0.3:1000:0.5,lowpass=f=300',
  cursed: 'aecho=0.8:0.9:1000:0.4,asetrate=16000,atempo=0.8',
  dizzy: 'apulsator=hz=0.3',
  demonic: 'asetrate=44100*0.7,atempo=1.1',
  alien: "afftfilt=real='hypot(re,im)':imag='0':win_size=512:overlap=0.75",
  ghost: 'aecho=0.9:0.7:500:0.6',
  glitch: 'acrusher=8:0.5:3:0.6:0.1',
  vintage: 'highpass=f=200,lowpass=f=3000',
  telephone: 'bandpass=f=1000:width_type=h:width=200',
  '8d': 'apulsator=hz=0.125',
  drunk: 'asetrate=44100*0.9,atempo=0.9',
  helium: 'asetrate=88000,atempo=1.5',
  muted: 'volume=0.1',
  underworld: 'asetrate=22050,atempo=0.75,bass=g=10',
  squirrel: 'atempo=1.8,asetrate=88200',
  boostbass: 'equalizer=f=40:width_type=h:width=50:g=10',
  boosttreble: 'equalizer=f=10000:width_type=h:width=2000:g=8',
  whisper: 'lowpass=f=1000,volume=0.5',
  darthvader: 'asetrate=44100*0.7,atempo=1.2,volume=1.2',
  chipdemon: "asetrate=65100,volume=1.5,afftfilt=real='hypot(re,im)*cos(0)':imag='hypot(re,im)*sin(0)'",
  // Sumber: 'highpass=f=1000, lowpass=...' (spasi setelah koma dibersihkan).
  megaphone: 'highpass=f=1000,lowpass=f=3000,volume=1.5',
  immersive: 'stereotools=mlev=1.7,volume=1.15,acompressor=level_in=1:threshold=0.4:ratio=2.5:attack=15:release=200,aecho=0.8:0.88:950|1250:0.3|0.25',
  reverb: 'aecho=0.6:0.5:60|120:0.4|0.3',
  tupai: 'atempo=0.6,asetrate=70000',
};

const userError = (message) => Object.assign(new Error(message), { userError: true });

export default {
  commands: Object.keys(SOUND_EFFECTS),
  async run(ctx) {
    const { client, jid, command, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const filter = SOUND_EFFECTS[command];
    // Validasi sebelum kerja berat: tanpa media tidak kena limit.
    const media = filter ? await resolveMedia(ctx, {
      kinds: ['audioMessage', 'videoMessage'],
      maxBytes: Math.min(ctx.config?.mediaMaxBytes || MAX_BYTES, MAX_BYTES),
      allowUrl: false,
    }) : null;
    if (!media) {
      await send(`Reply audio/VN/video dengan ${prefix}${command} untuk menerapkan efek ${command}, contoh: reply VN lalu ketik ${prefix}${command}.`);
      return;
    }
    try {
      await runConvertJob(ctx, {
        label: `efek ${command}`,
        cost: 1,
        async work(progress) {
          const home = ctx.host?.home;
          const duration = await probeDuration(media.path, { home });
          if (duration != null && duration > MAX_SECONDS) {
            throw userError('Audio terlalu panjang (maks 15 menit). Potong dulu ya, lalu coba lagi.');
          }
          await progress.update(`🎧 Menerapkan efek ${command}...`);
          let out;
          try {
            try {
              out = await convertMedia({
                inputs: [{ path: media.path, args: [] }],
                outputArgs: ['-map', '0:a:0', '-vn', '-af', filter,
                  '-ac', '2', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '128k'],
                ext: 'mp3',
                timeoutMs: 120_000,
                maxOutputBytes: MAX_BYTES,
                home,
                onQueued: (position) => progress.queued(position),
              });
            } catch (error) {
              // Error antrean penuh dari convertMedia sudah ramah (userError).
              if (error?.userError) throw error;
              console.error('[sound-effect]', command, error);
              throw userError(`Efek ${command} gagal diproses. Pastikan audionya valid, lalu coba lagi ya.`);
            }
            // VN seperti roccky_bot (ptt:true); sendMedia mengonversi mp3->opus.
            await ui.sendMedia(client, jid, {
              type: 'vn', media: out.path, mimetype: 'audio/mpeg',
            });
          } finally { out?.cleanup(); }
          return `✅ Efek ${command} selesai.`;
        },
      });
    } finally { media.cleanup(); }
  },
};
