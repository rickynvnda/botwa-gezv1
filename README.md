```markdown
# WA NAT Bot (Baileys)

Bot WhatsApp sederhana yang dirancang agar bisa dijalankan di VPS (termasuk NAT) menggunakan library Baileys (WhatsApp Web).

Fitur utama:
- .antisharelink on/off  -> cegah pembagian link (akan memberi peringatan atau mengeluarkan jika bot admin)
- .antilongtext on/off [threshold] -> cegah pesan terlalu panjang (default threshold 1000)
- .share -> kirim link invite grup (jika tersedia)
- .kick -> keluarkan member (reply ke pesan member atau sebut @)
- .tag all / .tagall -> mention semua member

Persyaratan:
- Node.js 16+
- Koneksi keluar (WhatsApp Web menggunakan koneksi keluar WebSocket — NAT biasanya OK)
- Pastikan Anda melihat QR scan pada saat pertama kali (jalankan di terminal, scan QR dari ponsel)
- Jika bot perlu melakukan kick atau mendapatkan link grup, bot harus diangkat menjadi admin grup

Cara pakai:
1. Install dependensi
   - npm install

2. Jalankan bot
   - node index.js
   - Pada run pertama, QR akan muncul di terminal. Scan untuk login.

3. Menjalankan pada VPS (NAT)
   - Baileys menggunakan koneksi keluar sehingga NAT umumnya tidak bermasalah.
   - Jalankan dengan pm2/screen/tmux:
     - pm2 start index.js --name wa-bot
   - Pastikan port yang digunakan untuk koneksi keluar tidak diblokir.

Pengaturan per-grup disimpan di db.json otomatis.

Contoh perintah:
- .antisharelink on
- .antisharelink off
- .antilongtext on 800
- .antilongtext off
- .share
- (reply to user) .kick
- .kick @6281xxxxxxx
- .tag all

Catatan penting:
- Mengeluarkan member hanya bisa dilakukan jika bot adalah admin grup.
- Perilaku antisharelink/antilongtext saat bot bukan admin: bot hanya akan mengirim peringatan (tidak bisa menghapus/kick).
- Ini adalah implementasi dasar — silakan modifikasi sesuai kebutuhan (logging, database yang lebih kuat, modul command, dll).

Keamanan & etika:
- Jangan gunakan bot untuk tindakan spam atau melanggar kebijakan WhatsApp. Gunakan dengan tanggung jawab.

```