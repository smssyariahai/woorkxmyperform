# Bridge Instagram → WOORK (skrip InPY)

Bridge ini meneruskan DM Instagram ke Inbox WOORK dan mengirim balasan
dari Inbox kembali ke Instagram — memakai skrip Python milik user
([ramaytx/ig — InPY](https://github.com/ramaytx/ig), instagrapi).
**Tidak ada auto-reply**: semua balasan diketik manusia di Inbox WOORK.

> **Batasan yang jujur — baca dulu.**
> - Ini memakai **private API Instagram yang TIDAK resmi**. Instagram bisa
>   meminta challenge (verifikasi), membatasi (rate-limit), atau memblokir
>   sementara akun yang polling terlalu agresif. Jaga jeda polling ≥ 12 detik,
>   jangan jalankan dua bridge untuk akun yang sama, dan jangan pakai akun
>   utama bila risikonya tidak bisa diterima.
> - Pesan masuk **bukan push instan**: bridge mengecek DM tiap ~12 detik.
> - `sessionid` **setara password akun**. Jangan dibagikan ke siapa pun,
>   jangan ditempel di chat, jangan di-commit. Bila bocor, logout semua sesi
>   dari Instagram (Settings → Accounts Centre → Password and security →
>   Where you're logged in) lalu login ulang lewat bridge.
> - Bridge hanya membalas thread yang sudah ada (tidak bisa memulai DM ke
>   orang yang belum pernah chat).
> - Balasan dari Inbox masuk antrean dan dikirim bridge pada polling
>   berikutnya (maks ~12 detik + waktu kirim).

## Cara kerja singkat

1. **Login pertama**: bridge membuka jendela Chrome (Playwright). User
   login Instagram di jendela itu seperti biasa — bridge hanya membaca
   cookie `sessionid`, lalu menyimpannya ke `data/sessionid.txt` **dan**
   melaporkannya ke WOORK (Channel Instagram, sumber `ig-bridge`).
   Password IG tidak pernah diketik di WOORK/chat.
2. **Restart berikutnya**: bridge memakai session tersimpan (file lokal,
   atau diambil dari WOORK bila file hilang) — auto-connect tanpa browser.
3. **Sesi kedaluwarsa**: bridge membuka browser lagi dan minta login ulang.
4. **Multi-akun / multi-tenant**: satu proses = satu akun IG. Untuk akun
   kedua, salin folder bridge ini ke folder lain (mis.
   `E:\BOT\ig-bridge-2\`), isi `.env`-nya dengan akun + `WOORK_ORG_ID`
   tenant yang berbeda, jalankan proses kedua.

## Persiapan (sekali, di PC — cmd)

> Semua perintah di bawah memakai **cmd** (bukan PowerShell), satu per satu.

```cmd
cd E:\BOT\woork\woork v.1
```

### 1. Token bridge di server WOORK

Buka file `.env` server WOORK (folder yang sama), tambahkan satu baris
bila belum ada (isi dengan string acak panjang — jangan pakai contoh ini):

```
IG_BRIDGE_TOKEN=ganti-dengan-string-acak-panjang
```

Buat string acak di PowerShell (sekali saja, lalu kembali ke cmd):

```powershell
[Convert]::ToBase64String((1..32 | ForEach-Object { Get-Random -Maximum 256 }))
```

Lalu restart server WOORK (`Ctrl+C`, kemudian `set PORT=6753 && npm start`).

### 2. Folder bridge + Python

Salin folder `services/ig-bridge` dari repo ke PC, mis. ke
`E:\BOT\ig-bridge\`. Lalu di cmd:

```cmd
cd E:\BOT\ig-bridge
python --version
```

Butuh **Python 3.10+**. Bila belum ada, instal dari python.org (centang
"Add python.exe to PATH" saat instalasi).

```cmd
pip install -r requirements.txt
python -m playwright install chromium
```

(`playwright install chromium` mengunduh browser sekali, ~150 MB.
Bila Chrome sudah terpasang, langkah ini tetap disarankan sebagai cadangan.)

### 3. Isi `.env` bridge

```cmd
copy .env.example .env
notepad .env
```

Isi:

| Variabel | Isi |
|---|---|
| `WOORK_URL` | `https://woork.id` (atau URL staging bila menguji) |
| `WOORK_ORG_ID` | ID organisasi tenant (Master bisa melihatnya di `/admin/tenants` → detail tenant; nilainya sama dengan Organization id tenant) |
| `IG_BRIDGE_TOKEN` | Sama persis dengan yang di `.env` server WOORK |
| `IG_USERNAME` | Username IG tanpa `@` |
| `IG_SESSIONID` | Kosongkan (login lewat browser saat pertama jalan) |
| `IG_BRIDGE_DATA_DIR` | Kosongkan (pakai `./data` di folder ini) |
| `POLL_INTERVAL_SECONDS` | `12` (minimal 10) |

## Menjalankan

```cmd
cd E:\BOT\ig-bridge
python main.py
```

Jalan pertama: jendela Chrome terbuka → login Instagram di sana →
tunggu sampai log menampilkan `Akun @... terdaftar di WOORK` dan
`Memantau DM ...`. Biarkan jendela cmd ini tetap berjalan (minimize saja).
Hentikan dengan `Ctrl+C`.

**Menjalankan otomatis saat PC menyala** (opsional, bila sudah stabil):
buat Task Scheduler → Trigger "At log on" → Action
`pythonw.exe E:\BOT\ig-bridge\main.py` dengan "Start in"
`E:\BOT\ig-bridge`. Atau jalankan lewat `start /min` di cmd.

## Cara menambah akun / tenant lain

1. Salin folder bridge ke folder baru, mis. `E:\BOT\ig-bridge-nusapulsa\`.
2. Isi `.env` di folder baru: `IG_USERNAME` akun kedua +
   `WOORK_ORG_ID` tenant kedua (token bridge boleh sama).
3. Jalankan `python main.py` dari folder baru (proses terpisah).
4. Di WOORK `/channels`, kartu Instagram akan menampilkan akun bridge
   yang terhubung (nama `@akun` + "terakhir terlihat").

## Memeriksa di WOORK

- `/channels` → kartu Instagram → tombol **"Login via skrip IG"** →
  menampilkan akun bridge yang terhubung + kapan bridge terakhir
  terlihat (diperbarui tiap polling outbox, ~12 detik).
- `/inbox` → DM Instagram masuk sebagai percakapan channel Instagram
  (pelanggan `meta:<id IG>`), balasan dari Inbox dikirim bridge dalam
  ~12 detik. Bila balasan gagal (mis. sesi mati), metadata pesan
  mencatat `instagram_failed` beserta alasannya.

## File data (jangan dibagikan)

| File | Isi |
|---|---|
| `data/sessionid.txt` | Cookie sesi IG (setara password) |
| `data/session.json` | Device/session instagrapi |
| `data/state.json` | ID pesan yang sudah diteruskan (dedup) |
| `data/.ig_browser/` | Profil Chrome Playwright (login sekali) |
| `.env` | Token bridge + kredensial (jangan di-commit) |

## Kalau bermasalah

| Gejala | Kemungkinan penyebab / langkah |
|---|---|
| `IG_BRIDGE_TOKEN` ditolak (401) | Token di `.env` bridge ≠ token di `.env` server WOORK, atau server belum restart setelah menambah token |
| Browser terbuka tapi tidak login | Login di jendela itu sampai beranda IG terlihat; bridge menunggu maks 5 menit |
| `sessionid login failed` berulang | Sesi dicabut Instagram (ganti password / logout semua sesi) → hapus `data/sessionid.txt` + `data/session.json`, jalankan ulang |
| DM tidak masuk Inbox | Cek bridge masih jalan; cek `WOORK_ORG_ID` benar; cek di `/channels` kapan bridge terakhir terlihat |
| Balasan dari Inbox tidak terkirim | Cek log bridge (baris `Kirim balasan ... gagal`); sesi mungkin mati → restart bridge |
| Instagram minta challenge/kode | Selesaikan challenge di aplikasi IG / browser, lalu restart bridge |
