# Plan Fitur Media Gallery — Acuan WordPress Media Library

Status: rencana, belum diimplementasikan.
Terakhir diperbarui: 2027-01-01.
Acuan perilaku: [Media Library Screen](https://wordpress.org/documentation/article/media-library-screen),
[Edit Media](https://wordpress.org/documentation/article/edit-media) (WordPress.org Docs).

## Tujuan

Satu tempat semua user mengunggah dan mengelola gambar/media, dipakai
blog (cover + inline image) dan modul lain nanti (mis. foto produk
Ecommerce). Perilaku meniru WordPress Media Library, dengan satu
pengetatan disengaja:

> **Gallery terisolasi per user.** Setiap user hanya melihat,
> membuka, mengubah, dan menghapus media miliknya sendiri.
> WordPress default-nya adalah library bersama untuk semua pemilik
> capability upload — di starterkit ini isolasi per-user adalah default,
> dan akses lintas-user hanya lewat permission eksplisit `media.manage_all`.
> Bukan fitur blog: gallery adalah Feature tersendiri (`media`) yang
> tersedia untuk semua modul; blog mengonsumsinya lewat host binding
> aplikasi (pola yang sama dengan host CSRF/settings yang ada).

## Baseline infra yang dipakai ulang (sudah ada, jangan duplikasi)

- `AssetStorage` bersama (`src/shared/storage/`): `put/get/delete`
  dengan key provider-neutral — gallery menyimpan di key
  `media/<ownerId>/<mediaId>/<variant>.webp`, bukan path filesystem.
- Pipeline upload settings (`src/features/settings/server/routes.ts`):
  validasi ukuran → magic bytes → decode & proses ulang `sharp` →
  verifikasi hasil → `storage.put`. Gallery mengikuti langkah yang sama.
- Route policy upload dengan `bodyMaxBytes` (pola avatar `.webp` hari ini).
- Tabel `assets` milik users (avatar) tetap terpisah — lifecycle-nya
  beda; gallery tidak menulis ke sana.
- UI: dialog/picker mengikuti pola komponen shared yang ada
  (`NaraSelect`, pola focus-trap dialog), ikon Lucide.

## Model data (`media_items`)

| Kolom | Arti |
|---|---|
| `id`, `owner_id` (FK users) | Pemilik — sumber isolasi semua query |
| `kind` | `image` (v1); `video`/`audio`/`file` di G5 |
| `title`, `alt_text`, `caption`, `description` | Metadata WordPress-style; alt wajib untuk yang dipakai publik |
| `mime_type`, `size_bytes` | Hasil sniffing server, bukan klaim klien |
| `width`, `height` | Dimensi asli (untuk aspect-ratio, anti-CLS) |
| `sizes_json` | Varian turunan: thumb 320w, medium 768w, large 1600w (hanya turun, tidak pernah upscale; GIF animasi menyimpan frame pertama sebagai thumb) |
| `focal_x`, `focal_y` | Titik fokus untuk crop tampilan cover (2026: nullable) |
| `created_at`, `updated_at`, `deleted_at` | Siklus hidup + soft-delete (trash) |

Usage (media dipakai di mana) **tidak** disimpan sebagai tabel di v1:
dihitung dari `posts.cover_media_id` + scan blok image di body post.
Cukup di skala starterkit; tabel usage materialized adalah optimasi nanti.

## Aturan isolasi & serving (inti plan ini)

| Akses | User pemilik | User lain | `media.manage_all` (admin) |
|---|---|---|---|
| List/search gallery | Milik sendiri saja | — | Semua |
| Detail metadata | Milik sendiri | **404** | Semua |
| Edit metadata / replace file | Milik sendiri | **404** | Semua |
| Hapus (trash/permanen) | Milik sendiri | **404** | Semua |
| File, media sudah menempel di post **published** | Publik (200) — pembaca blog membutuhkannya | Publik (200) | Publik (200) |
| File, belum menempel / hanya di draft | Milik sendiri (200) | **404** | Semua (200) |

Keputusan sadar di balik tabel ini:

- Penolakan memakai **404, bukan 403** — keberadaan media user lain
  tidak dibocorkan (anti-enumeration).
- Semua query repository wajib berpredikat owner
  (`WHERE owner_id = ?`) kecuali jalur `manage_all` yang eksplisit.
- File yang sudah terpasang di post published bersifat publik secara
  disengaja — itulah cara pembaca melihat gambar tanpa akun.
  Akun pemilik bisa memutuskan dengan mencabut dari post / trash.
- Gallery sendiri **tidak** di belakang gate modul blog (avatar dan
  modul lain juga memakainya); picker di dalam editor blog hilang
  bersama blog saat modul mati.

## Peningkatan dari WordPress (disengaja)

1. Isolasi per-user sebagai default (WordPress: library bersama).
2. EXIF dibuang saat proses (strip metadata lokasi perangkat) —
   WordPress mempertahankan file asli apa adanya.
3. Quota per user (`MEDIA_USER_QUOTA_MB`, default 512MB) dengan
   sisa kuota terlihat di header library; WordPress core tidak punya.
4. Hapus sadar-usage: media yang sedang dipakai post tidak bisa
   hilang diam-diam — responsnya daftar post pemakai.
5. Replace file mempertahankan `id` (perilaku WordPress 4.4+) —
   embed lama tidak putus saat gambar diganti.

---

## G1 — Fondasi: model, upload, serving terisolasi (±3–4 hari)

- Feature baru `media` (`make feature media`): contract, migrasi
  `media_items`, repository dengan predikat owner di setiap query.
- Upload `POST /api/media` (session wajib): multipart, multi-file
  diterima satu per satu; validasi ukuran (env, default 10MB untuk
  image), allowlist MIME + magic bytes, decode `sharp` (menolak
  file yang menyamar), auto-rotate dari EXIF lalu strip metadata,
  re-encode WebP; GIF animasi: simpan animasi asli, thumb dari
  frame pertama. Hasil: original diproses + 3 varian turunan.
- Serving `GET /api/media/:id/:variant` sesuai matriks di atas,
  dengan header cache sesuai sifat publik/privatnya.
- Permission `media.manage_all` dinyatakan ke Auth lewat binding
  (pola declarePermissions yang ada).

Acceptance: user B tidak bisa list/detail/file media user A
(404) selama belum menempel di post published; setelah menempel
di post published, file-nya 200 untuk siapa pun; file menyamar
(ekstensi gambar, isi bukan gambar) ditolak; ukuran hasil +
dimensi tiap varian tercatat benar.

## G2 — Library UI ala WordPress (±4–6 hari)

Route `/manage/media` di shell admin (nav label **Media**, ikon Lucide `Image`),
permission minimal sesi login (kepemilikan mengisolasi kontennya).

- Grid & list view; search (title/alt/nama file); filter kind;
  urut terbaru/terlama/judul/ukuran.
- Upload drag-and-drop multi-file dengan status per file
  (sukses/gagal + alasan), tanpa memblokir yang lain.
- Detail modal ala Attachment Details WordPress: preview + semua
  varian ukuran (klik untuk salin URL publik bila sudah menempel,
  atau info "belum terpakai"), edit title/alt/caption/description
  (autosave pola WordPress), focal point picker, **Replace file**,
  daftar pemakaian ("Used in: …" dengan tautan ke post), hapus.
- Bulk select + bulk delete; keyboard navigation dasar untuk grid.

Acceptance: upload 3 file sekaligus selesai dengan status
masing-masing; edit alt tersimpan tanpa reload; media milik user
lain tidak muncul dalam kondisi apa pun di UI.

## G3 — Integrasi blog (±2–3 hari, bergantung B1/B3 di blog-plan)

- Cover picker di editor blog: pilih dari library sendiri atau
  upload baru (host component dari binding aplikasi — blog tidak
  mengimpor web internal `media`).
- Image block memakai picker yang sama; alt wajib sebelum post
  bisa publish (validasi server saat update ke published).
- Validasi server saat simpan post: `cover_media_id` dan referensi
  blok image harus milik author post (atau `manage_all`) — tidak
  bisa menempelkan media orang lain lewat API langsung.
- Hapus media yang sedang dipakai post published: ditolak dengan
  daftar post pemakai (409), bukan hilang diam-diam.

Acceptance: picker hanya menampilkan media sendiri; post yang
mereferensikan media orang lain ditolak server; hapus media
terpakai mengembalikan daftar pemakai.

## G4 — Hardening & lifecycle (±2–3 hari)

- Quota per user terdaftar di respons library; upload melewati
  kuota ditolak `413` dengan pesan jelas (bukan gagal diam-diam).
- Trash: soft-delete 30 hari (pulihkan / hapus permanen);
  sweep permanen saat startup; file di storage ikut dibersihkan
  hanya pada hapus permanen.
- Filter **Unused** (belum menempel di mana pun) — turunan dari
  perhitungan usage di G3.
- Activity log: upload, replace, trash, hapus permanen tercatat
  di feed Activity via sink yang sama dengan auth/users.
- Rate-limit upload lewat route policy sensitive yang ada.

Acceptance: kuota penuh menolak upload baru tapi tidak
mengganggu yang lama; media ter-trash bisa pulih beserta
varian-variannya; media permanen benar-benar hilang dari storage.

## G5 — Opsional: video/audio & embed (±3–5 hari)

- Kind `video`/`audio`: simpan file asli (tanpa varian), poster
  frame dari file pertama bila tersedia tanpa ffmpeg eksternal
  tidak dijanjikan — tampil sebagai file biasa di library.
- Embed eksternal (YouTube/Vimeo/dst.) sebagai block type blog
  tersendiri tanpa upload — lebih aman dan lebih ringan daripada
  menyimpan video.

---

## Estimasi & urutan

Total G1–G4: **±11–16 hari** fokus. G5 opsional menyusul.
Urutan: **G1 → G2 → G3 → G4**; G3 bergantung B1 (cover) dan B3
(image block) di `task/blog-plan.md`, jadi gallery bisa jalan
penuh lebih dulu sebagai fitur mandiri sebelum blog memakainya.

## Di luar scope

- Editor crop/rotate/scale gambar ala WordPress (focal point +
  replace file cukup untuk starterkit).
- Sumber foto eksternal (stok/URL bebas) — upload saja.
- CDN: `AssetStorage` sudah provider-neutral; mengganti provider
  di binding aplikasi adalah pekerjaan konfigurasi, bukan fitur baru.
