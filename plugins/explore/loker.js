// commands: loker
// description: cari lowongan kerja Pintarnya (tamu, tanpa login)
import {
  lokerSearch, lokerSimilar, lokerCategories, lokerLocations,
} from '../../lib/net/scrapers/explore.js';
import { exploreContext, trunc, fail } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['loker'],
  category: 'explore',
  async run(ctx) {
    const { client, jid, net, ui, prefix } = ctx;
    const h = exploreContext(ctx);
    const { send, job, arg, tokens, usage } = h;
    try {
      const salary = (j) => {
        const fmt = (n) => (n ? `Rp${n.toLocaleString('id-ID')}` : null);
        return [fmt(j.minSalary), fmt(j.maxSalary)].filter(Boolean).join(' – ') || null;
      };
      const jobLines = (jobs) => jobs.map((j, i) => `${i + 1}. *${j.title}*${j.urgent ? ' 🔥' : ''}`
        + `\n   ${[j.employer, j.city || j.province, salary(j)].filter(Boolean).join(' • ')}`
        + `\n   ${[j.employments.join('/'), j.workType, j.minEducation,
          j.vacancies && `${j.vacancies} lowongan`].filter(Boolean).join(' • ')}`
        + `\n   ID ${j.id} • serupa: ketik ${prefix}loker serupa ${j.id}`);
      const sendJobs = async (jobs, heading, footerLines = []) => {
        const body = [heading, '', ...jobLines(jobs),
          ...(footerLines.length ? ['', ...footerLines] : [])].join('\n');
        await ui.sendList(client, jid, {
          text: body, footer: 'Ketuk lowongan untuk yang serupa',
          buttonTitle: 'Pilih lowongan',
          sections: [{
            title: '💼 Lowongan',
            rows: jobs.slice(0, 10).map((j) => ({
              title: trunc(j.title, 24),
              description: [j.employer, j.city, salary(j)].filter(Boolean).join(' • '),
              id: `${prefix}loker serupa ${j.id}`,
            })),
          }],
        }).catch(() => send(body));
      };
      const menu = () => send([
        '💼 *Pintarnya — Cari Lowongan Kerja* (mode tamu, tanpa login)',
        '',
        `${prefix}loker <kata kunci> [filter]`,
        `Contoh: ${prefix}loker kasir --kota "jakarta pusat" --gaji 5jt`,
        `Contoh: ${prefix}loker admin --wfh --tanpa-pengalaman`,
        'Filter: --kota <nama>, --kategori <nama>, --gaji <5jt|5000000>, --wfh, --tanpa-pengalaman, --halaman <n>.',
        `${prefix}loker kategori — daftar kategori`,
        `${prefix}loker kota [nama] — daftar/cari kota`,
        `${prefix}loker serupa <id> — lowongan serupa`,
        '',
        'ℹ️ Login akun Pintarnya (cookie) belum diport ke lite; pencarian tamu tetap bisa.',
      ].join('\n'));

      const sub = (tokens[0] || '').toLowerCase();
      if (!arg || ['bantuan', 'help', 'menu'].includes(sub)) return menu();
      if (['login', 'akun', 'status', 'logout'].includes(sub)) {
        return send('ℹ️ Akun Pintarnya belum diport ke lite (butuh penyimpanan sesi terenkripsi). '
          + `Pencarian tamu tetap bisa: ${prefix}loker kasir`);
      }
      if (sub === 'kategori') {
        return job('Mengambil kategori loker', async () => {
          const cats = await lokerCategories(net);
          await send(['💼 *Kategori Pintarnya*', '',
            ...cats.slice(0, 40).map((c, i) => `${i + 1}. ${c.name}\n   ketik ${prefix}loker --kategori "${c.name}"`)].join('\n'));
          return '✅ Kategori terkirim.';
        });
      }
      if (sub === 'kota') {
        const name = tokens.slice(1).join(' ').toLowerCase();
        return job('Mengambil kota loker', async () => {
          const places = await lokerLocations(net);
          const shown = (name ? places.filter((p) => p.name.toLowerCase().includes(name)) : places).slice(0, 30);
          if (!shown.length) throw fail(`Kota "${name}" tidak ketemu. Lihat semua: ${prefix}loker kota`);
          await send(['💼 *Kota/provinsi Pintarnya*', '',
            ...shown.map((p, i) => `${i + 1}. ${p.name}${p.type ? ` (${p.type})` : ''}\n   ketik ${prefix}loker --kota "${p.name}"`)].join('\n'));
          return '✅ Kota terkirim.';
        });
      }
      if (sub === 'serupa') {
        if (!tokens[1]) return usage('serupa 12345');
        return job('Mencari lowongan serupa', async () => {
          const jobs = await lokerSimilar(net, tokens[1]);
          if (!jobs.length) throw fail('Tidak ada lowongan serupa untuk ID itu.');
          await sendJobs(jobs.slice(0, 10), '💼 *Lowongan serupa*');
          return '✅ Lowongan serupa terkirim.';
        });
      }
      // Pencarian + filter sederhana (nilai multi-kata pakai tanda kutip).
      const parsed = { query: '', page: 1, filters: {} };
      const words = arg.match(/"([^"]+)"|\S+/g)?.map((w) => w.replace(/^"|"$/g, '')) || [];
      const keywords = [];
      for (let i = 0; i < words.length; i += 1) {
        const w = words[i];
        if (w === '--wfh') parsed.filters.type_of_work = 2; // fallback terdokumentasi sumber
        else if (w === '--tanpa-pengalaman') parsed.filters.filter_no_experience = true;
        else if (w === '--halaman' || w === '--page') parsed.page = Number(words[++i]) || 1;
        else if (w === '--gaji') {
          const raw = String(words[++i] || '').toLowerCase().replace(/\./g, '');
          const m = raw.match(/^([\d,]+)(jt|juta|rb|ribu)?$/);
          if (!m) throw fail('Nilai --gaji tidak valid. Contoh: --gaji 5jt atau --gaji 5000000.');
          parsed.filters.min_salary = Math.round(Number(m[1].replace(',', '.'))
            * (m[2]?.startsWith('j') ? 1e6 : m[2] ? 1e3 : 1));
        } else if (w === '--kota') parsed.city = words[++i];
        else if (w === '--kategori') parsed.category = words[++i];
        else if (w.startsWith('--')) {
          throw fail(`Filter "${w}" belum didukung lite. Tersedia: --kota, --kategori, --gaji, --wfh, --tanpa-pengalaman, --halaman.`);
        } else keywords.push(w);
      }
      parsed.query = keywords.join(' ').trim();
      if (!parsed.query && !Object.keys(parsed.filters).length && !parsed.city && !parsed.category) return menu();
      return job('Mencari lowongan Pintarnya', async () => {
        if (parsed.city) {
          const places = await lokerLocations(net);
          const place = places.find((p) => p.name.toLowerCase() === parsed.city.toLowerCase())
            || places.find((p) => p.name.toLowerCase().includes(parsed.city.toLowerCase()));
          if (!place) throw fail(`Kota "${parsed.city}" tidak ketemu. Lihat daftar: ${prefix}loker kota ${parsed.city}`);
          if (/prov/i.test(place.type || '')) parsed.filters.province_id = place.id;
          else parsed.filters.city_id = place.id;
        }
        if (parsed.category) {
          const cats = await lokerCategories(net);
          const cat = cats.find((c) => c.name.toLowerCase() === parsed.category.toLowerCase())
            || cats.find((c) => c.name.toLowerCase().includes(parsed.category.toLowerCase()));
          if (!cat) throw fail(`Kategori "${parsed.category}" tidak ketemu. Lihat daftar: ${prefix}loker kategori`);
          parsed.filters.job_category = cat.id;
        }
        const result = await lokerSearch(net, parsed);
        if (!result.items.length) {
          throw fail(`Tidak ada lowongan${parsed.query ? ` untuk "${parsed.query}"` : ''}`
            + `${parsed.page > 1 ? ` di halaman ${parsed.page}` : ''}. `
            + `Coba kata kunci lebih umum atau ${prefix}loker kategori`);
        }
        const footer = [`📄 Halaman ${result.page}${result.totalPage ? ` dari ${result.totalPage}` : ''}`
          + `${result.totalData ? ` • ${result.totalData.toLocaleString('id-ID')} lowongan` : ''}`];
        if (result.totalPage && result.page < result.totalPage) {
          footer.push(`Halaman berikutnya: ${prefix}loker ${parsed.query} --halaman ${result.page + 1}`.trim());
        }
        await sendJobs(result.items,
          `💼 *Lowongan Pintarnya${parsed.query ? ` — "${parsed.query}"` : ''}*`, footer);
        return '✅ Lowongan terkirim.';
      });
    } catch (e) {
      await send(`❌ ${e.message || 'Gagal.'}`);
    }
  },
};
