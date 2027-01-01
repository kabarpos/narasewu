# Plan Fitur Blog — Acuan WordPress

Status: rencana disepakati, belum diimplementasikan (selain baseline di bawah).
Terakhir diperbarui: 2027-01-01.
Acuan perilaku: dokumentasi WordPress.org — [Categories](https://make.wordpress.org/support/user-manual/categories-and-tags/categories),
[Tags](https://make.wordpress.org/support/user-manual/categories-and-tags/tags),
[Writing Posts](https://wordpress.org/support/article/writing-posts) (revisions, scheduling, autosave).

## Baseline sekarang (sudah jalan)

- Post: slug unik, title, excerpt wajib, body blok terstruktur
  (paragraph / heading / list / FAQ — tanpa HTML mentah), status
  draft/published/archived, field SEO title/description, author + byline.
- Optimistic locking lewat `revision` (409 `STALE_REVISION` + `current`);
  `publishedAt` tidak berubah setelah terbit pertama.
- API: publik list + by-slug (draft hanya untuk pemegang `blog.view`),
  admin create/update/delete; permission `blog.view/create/edit/delete`.
- Publik: index + artikel SSR dengan head per halaman (canonical, OG,
  JSON-LD BlogPosting/Breadcrumb/FAQ kondisional), breadcrumb terlihat,
  daftar isi belum ada.
- Discovery: sitemap dinamis, RSS `feed.xml`, `llms.txt`.
- Modul: semua permukaan blog di belakang gate `modules.blog_enabled`
  (404 `MODULE_DISABLED` saat mati); lihat `src/app/modules.ts`.
- Audit SEO produksi (`scripts/seo-audit.mjs`) harus tetap 14/14 di setiap fase.

## Prinsip lintas fase

1. Semua route baru di dalam `createBlogRoutes` otomatis mewarisi gate modul.
2. Body tetap blok terstruktur — tidak ada HTML mentah dari editor.
3. Setiap fase: migrasi + contract + repository + API + web + test,
   lalu `npm run check` targeted (blog/settings/browser) hijau.
4. Permission baru dideklarasikan lewat binding yang sama; perubahan
   official feature (auth/users) wajib `nara evolve` sesudahnya.

---

## B1 — Fondasi konten (±4–6 hari)

Setara WordPress: Categories, Tags, Featured Image, Excerpt, Sticky Posts, pagination.

- **Kategori & Tag**: tabel taksonomi + relasi many-to-many ke post;
  slug otomatis dari nama; arsip SSR `/blog/category/:slug` dan
  `/blog/tag/:slug`; filter chips di index publik; kelola taksonomi
  sederhana di admin (buat/ubah/hapus); arsip masuk sitemap.
- **Featured image**: upload mengikuti pola branding/avatar existing
  (sharp → WebP, ukuran responsif + `srcset`); hero di artikel,
  thumbnail di kartu index, `og:image` per-post menggantikan fallback situs.
- **Excerpt opsional**: kosong diisi server dari blok pertama.
  Rantai fallback meta description: `seoDescription → excerpt`.
- **Sticky post + pagination index**: pin di atas daftar; pager
  ber-URL (`?page=`) dengan canonical per halaman.

Acceptance: kategori dibuat & di-assign → arsipnya 200 SSR berisi
post yang benar; cover tampil dan `og:image` sama dengan cover;
index halaman 2 berisi post berikutnya tanpa duplikasi.

## B2 — Alur kerja editorial (±3–5 hari)

Setara WordPress: Scheduling, Trash, Revisions, Autosave.

- **Scheduled publishing**: status `scheduled` + tanggal terbit;
  promosi otomatis saat jatuh tempo (interval proses server +
  invalidasi cache publik, pola yang sama dengan gate modul).
- **Trash & restore**: hapus menjadi soft-delete (`trashed`),
  pulihkan atau hapus permanen; tab status ala WP
  (All / Draft / Published / Scheduled / Trash) dengan hitungan.
- **Revisions**: snapshot isi tiap simpan di `blog_post_revisions`;
  panel riwayat di editor; pulihkan = revisi baru (bukan menimpa).
- **Autosave**: draft editor tersimpan otomatis ke server;
  ditawarkan pulih bila lebih baru dari revisi yang sedang dibuka.

Acceptance: post terjadwal muncul publik setelah waktunya (test
dengan waktu dimajukan/injeksi jam); trash → restore mengembalikan
isi persis; restore revisi menghasilkan isi snapshot.

## B3 — Editor & media (±5–8 hari)

Setara WordPress: block editor (versi sederhana), Media Library.

- **Block types baru**: image (upload + alt wajib), quote, code,
  table, link-card. Render SSR semantik untuk semuanya.
- **Block editor visual** menggantikan textarea markdown-lite:
  tambah/hapus/geser blok, satu kontrol per blok. Model datanya
  sama, post lama (paragraph/heading/list/FAQ) langsung terbuka.
- **Media library sederhana**: grid upload blog terpusat
  (folder storage blog), dipakai ulang untuk cover dan inline image.
- **Reading time** otomatis dari jumlah kata (kartu index + kepala artikel).

Acceptance: sisip gambar dengan alt kosong ditolak validasi;
urut blok tersimpan persis; reading time tampil dan masuk akal
(±200 kata/menit).

## B4 — Pembaca & discovery (±3–5 hari)

Setara WordPress: Search, Archives, widgets pembaca.

- **Pencarian publik** `/blog?q=`: UI + state SSR; halaman hasil
  cari `noindex` (API `q` sudah mendukung).
- **Daftar isi otomatis** dari heading (anchor id + rail sticky desktop),
  **related posts** (kategori/tag sama), navigasi **sebelumnya/berikutnya**.
- **Halaman penulis** `/authors/:id`: daftar post penulis; URL author
  masuk schema `Person`.
- **Share links**: X / WhatsApp / Telegram / salin tautan.

Acceptance: cari kata kunci menemukan post yang relevan; anchor TOC
mendarat di heading yang benar; related tidak kosong untuk post
bertaksonomi.

## B5 — Komentar (±5–8 hari, fase terbesar)

Setara WordPress core Comments.

- Model komentar: tamu (nama+email) dan pengguna login, balasan
  satu level, status pending/approved/spam; honeypot + rate-limit existing.
- Publik: form ber-CSRF; render SSR hanya komentar approved.
- Admin: antrean moderasi (approve / spam / hapus).
- Di luar scope v1: notifikasi email, like, nested thread dalam.

Acceptance: komentar tamu baru masuk pending dan tidak tampil
publik; setelah approve tampil di artikel (SSR); spam tidak tampil.

## B6 — Admin pro & permission granular (±3–5 hari)

Setara WordPress roles (Contributor/Author/Editor) versi starterkit ini.

- **Bulk actions** (terbitkan/arsipkan/hapus pilihan), filter
  status+kategori+cari di list admin, **clone post**.
- **Permission per kepemilikan**: pecah `edit` menjadi
  `edit_own`/`edit_any` + `publish`; author hanya post sendiri
  (cek kepemilikan di repository/routes). Sekalian menutup hutang
  modul: permission `blog.*` ikut hilang dari katalog Roles admin
  saat modul mati.
- **Activity log**: publish/edit/delete/moderasi komentar tercatat
  di feed Activity (pola sink yang sudah dipakai auth/users).

Acceptance: author A tidak bisa mengubah post author B
(403/404 sesuai pola existing); bulk publish 3 post sekaligus;
katalog Roles tanpa `blog.*` saat modul mati.

---

## Urutan & dependensi

Disarankan: **B1 → B2 → B4 → B3 → B5 → B6**.

- B1 dulu karena taksonomi + cover menyentuh migrasi dan SSR.
- B5 (komentar) terakhir: terbesar dan risikonya (moderasi/spam) berdiri sendiri.

Estimasi total: ±23–37 hari fokus satu developer.

## Sengaja tidak ditiru dari WordPress

- Editor Gutenberg penuh — block editor sederhana B3 cukup.
- Post formats, pingbacks/trackbacks (sudah mati di industri).
- Custom post types sebelum ada kebutuhan nyata — modul baru
  tetap lahir sebagai Feature baru, bukan post type.
- Sistem plugin/shortcodes.
