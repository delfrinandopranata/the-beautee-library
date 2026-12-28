# Panduan latihan tim · Staff training guide

For the person who trains the team: each part takes 20 to 40 minutes and is written in Indonesian, with the English button in brackets. Train on the test site or on a computer with its own database, never in the salon's real installation. Use the pretend clients and the reference LATIHAN from the [rehearsal](../how-to/REHEARSAL.md), and run that rehearsal once everyone has passed their part here. `packages/i18n/test/guide.test.ts` checks that the button names on this page are the ones in the app.

## Untuk semua orang · Everyone

1. Buka ruang kerja, isi email dan kata sandi, lalu kode enam angka dari aplikasi autentikator. Tekan **Masuk ke ruang kerja** (Sign in to the workspace).
2. Pakai akun sendiri. Jangan meminjamkan kata sandi atau kode. Setiap perubahan tercatat atas nama Anda.
3. Tekan **Kunci layar** (Lock screen) setiap kali meninggalkan perangkat.
4. Di **Jam kerja saya** (My hours), tekan **Masuk kerja** (Clock in) saat datang dan **Pulang** (Clock out) saat selesai. Salah tekan? Pakai **Minta perbaikan** (Ask for the correction), jangan menunggu akhir bulan.
5. Bila muncul pesan bahwa sambungan terputus, jangan mengetik ulang. Tekan tombol yang sama sekali lagi. Aplikasi tidak akan menyimpannya dua kali.
6. Bila ada pesan kesalahan dengan nomor rujukan, catat nomornya dan berikan ke manajer.

**Lulus bila:** bisa masuk, mencatat jam datang, mengunci layar, dan menjelaskan mengapa akun tidak boleh dipakai bersama.

## Resepsionis · Reception

1. **Kalender** (Calendar): tekan **Kunjungan baru** (New visit). Pilih layanan dan jam, isi nama dan telepon, bacakan harga dan ketentuan, lalu **Simpan kunjungan** (Book the visit).
2. Jam yang ditolak berarti sudah terisi. Tawarkan jam lain atau masukkan klien ke **Daftar tunggu** (Waiting list).
3. **Kedatangan** (Arrivals): tekan **Tandai datang** (Check in) setelah memastikan nama klien. Tamu tanpa janji mendapat nomor lewat **Beri nomor** (Give a number).
4. **Deposit** (Deposits): foto bukti transfer bukan bukti pembayaran. Cek dulu di aplikasi bank atau QRIS, baru tekan **Catat deposit** (Record deposit).
5. **Kasir** (Till): periksa layanan dan total bersama klien, lalu **Terbitkan tagihan** (Issue the bill). Tunai: isi **Uang diterima** (Cash received). QRIS dan transfer: tekan **Uang sudah masuk** (Money received) hanya setelah uangnya terlihat di aplikasi bank atau QRIS.
6. Diskon dan pengembalian dana selalu menunggu orang lain. Tekan **Ajukan diskon** (Request discount) dan panggil manajer.
7. Klien batal: buka kunjungannya, tekan **Batalkan kunjungan** (Cancel visit), dan bacakan biaya yang tampil sebelum menyimpan.
8. **Pesan** (Messages): kirim pesan yang menunggu dari ponsel salon, lalu tekan **Sudah disampaikan** (Mark as passed on).

**Lulus bila:** tanpa bantuan bisa membuat satu kunjungan, menandai kedatangan, menerima pembayaran tunai dengan kembalian yang benar, dan menolak bukti transfer berupa foto.

## Praktisi · Practitioners

1. **Hari saya** (My day) menampilkan kunjungan Anda hari ini.
2. Sebelum mulai, tekan **Tinjau jawaban** (Review answers) dan baca semuanya. Alergi atau luka? Bicarakan dulu dengan klien. Tekan **Sudah saya tinjau** (I have reviewed this) hanya bila benar sudah dibaca.
3. Tekan **Mulai perawatan** (Start the treatment), lalu tutup setiap langkah saat benar-benar selesai. Jam terus berjalan walaupun layar ditutup.
4. Ingin menambah layanan? **Tawarkan tambahan** (Offer an extra). Kerjakan hanya setelah klien menyetujui harga dan waktunya.
5. Diganti rekan? **Serahkan ke rekan** (Hand over) dan tulis catatan singkat. Setelah itu kunjungan pindah ke ponsel rekan Anda.
6. Tekan **Selesaikan kunjungan** (Finish the visit). Kursi masih menunggu di **Kebersihan** (Clean-up) sampai semua langkahnya dicentang.
7. Catatan perawatan bersifat pribadi. Tulis fakta tentang perawatan, bukan pendapat tentang orangnya. Foto hanya dengan izin klien.

**Lulus bila:** bisa menjalankan satu kunjungan dari jawaban formulir sampai kursi bersih, dan satu penyerahan ke rekan.

## Manajer · Managers

1. Pagi: **Buka & tutup** (Open & close). Selesaikan yang masih terbuka, lalu **Tandatangani pembukaan** (Sign the opening).
2. **Laci kas** (Cash drawer): isi **Uang awal** (Starting cash) sesuai hitungan, lalu **Buka laci kas** (Open the drawer).
3. Cetak **Lembar hari ini** (Day sheet). Ini pegangan bila internet mati. Lihat [cara bekerja tanpa aplikasi](../how-to/WITHOUT-THE-APP.md).
4. Praktisi sakit: setujui cutinya di **Jam kerja tim** (Team hours), lalu pindahkan tamunya di **Alihkan kunjungan** (Visits to reassign). Hubungi klien sebelum mengganti orangnya.
5. Setujui diskon dan pengembalian dana hanya bila alasannya jelas. Anda tidak bisa menyetujui permintaan sendiri.
6. **Keluhan** (Complaints): tekan **Catat keluhan** (Record a complaint) pada hari yang sama dan tentukan siapa yang mengurusnya.
7. Malam: **Hitung dan tutup** (Count and close) tanpa melihat angka yang diharapkan. Jelaskan setiap selisih. Tulis **Pesan untuk giliran berikutnya** (Message for the next shift), lalu **Tandatangani penutupan** (Sign the closing).

**Lulus bila:** bisa membuka dan menutup satu hari dengan satu selisih kas yang dijelaskan, dan memindahkan tamu dari praktisi yang sakit.

## Pemilik · Owner

1. **Cabang** (Outlet) menampilkan langkah yang belum selesai sebelum klien bisa memesan. Dua langkah dikonfirmasi orang, bukan aplikasi: teks formulir dan privasi, serta kontak saat ada gangguan.
2. **Layanan dan harga** (Services and prices): perubahan harga berlaku untuk pesanan baru. Kunjungan yang sudah disepakati tetap memakai harga lama.
3. Orang berhenti bekerja: cabut aksesnya pada hari terakhir.
4. **Riwayat perubahan** (Change history) menjawab siapa mengubah apa dan kapan.
5. **Sistem** (System): baca petunjuk di samping setiap peringatan. Catat latihan pemulihan paling lambat setiap 90 hari, lihat [RECOVERY.md](../how-to/RECOVERY.md).

**Lulus bila:** bisa mencabut akses seseorang, menemukan satu perubahan di riwayat, dan menyebutkan siapa yang dihubungi bila aplikasi bermasalah.

## Catatan latihan · Training record

Isi satu baris per orang. Cukup nama depan dan peran.

| Nama | Peran | Tanggal | Bagian yang lulus | Perlu diulang | Pelatih |
|---|---|---|---|---|---|
| | | | | | |

Setelah semua orang lulus, jalankan [gladi bersih](../how-to/REHEARSAL.md) setengah hari.
