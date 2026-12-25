import { define } from '../define.ts';

export const notices = define({
  id: {
    'notice.new': 'Baru',
    'notice.someone': 'Seorang klien',
    'notice.other': 'Ada kabar baru untuk Anda.',
    'alerts.title': 'Pemberitahuan di perangkat ini',
    'alerts.hint': 'Perangkat ini bisa memberi tahu saat ada kabar baru selama aplikasi tetap terbuka di latar belakang. Nama dan jadwal tidak ditampilkan.',
    'alerts.active': 'Pemberitahuan menyala di perangkat ini selama aplikasi tetap terbuka di latar belakang.',
    'alerts.denied': 'Browser ini memblokir pemberitahuan. Semua kabar tetap ada di sini. Izinnya bisa diubah di pengaturan browser.',
    'alerts.unavailable': 'Browser ini tidak bisa menampilkan pemberitahuan. Semua kabar tetap ada di sini.',
    'alerts.on': 'Nyalakan pemberitahuan',
    'alerts.off': 'Matikan pemberitahuan',
    'notice.visit_confirmed': '{service} pada {when} di {branch} sudah dikonfirmasi.',
    'notice.visit_awaiting_deposit': '{service} pada {when} menunggu deposit {amount}.',
    'notice.visit_moved': '{service} dipindahkan ke {when} di {branch}.',
    'notice.visit_cancelled': '{service} pada {when} di {branch} dibatalkan.',
    'notice.reminder_day': 'Pengingat: {service} pada {when} di {branch}.',
    'notice.reminder_soon': 'Sebentar lagi: {service} pada {when} di {branch}.',
    'notice.waitlist_offer': 'Ada jam kosong pada {when} di {branch}. Jawab sebelum {expires}.',
    'notice.visit_feedback': 'Bagaimana {service} Anda pada {when} di {branch}? Tulis ulasan, untuk salon saja atau untuk semua orang.',
    'notice.account_reset_code': 'Resepsionis membuat kode untuk mengganti kata sandi Anda. Jika bukan Anda yang meminta, segera hubungi salon.',
    'notice.team_visit_new': '{client} memesan {service} dengan Anda pada {when}.',
    'notice.team_visit_moved': 'Kunjungan {client} untuk {service} dipindahkan ke {when}.',
    'notice.team_visit_cancelled': 'Kunjungan {client} untuk {service} pada {when} dibatalkan.',
    'notice.team_visit_arrived': '{client} sudah datang untuk {service}.',
    'message.visit_confirmed':
      'Halo {client}, kunjungan Anda di The Beautee Library {branch} sudah kami catat: {service}, {when}. Kode pemesanan {code}. Lihat atau ganti jadwal lewat tautan pribadi ini:',
    'message.visit_moved':
      'Halo {client}, kunjungan Anda di The Beautee Library {branch} dipindahkan ke {when} untuk {service}. Kode pemesanan {code}. Lihat atau ganti jadwal lewat tautan pribadi ini:',
    'message.visit_cancelled':
      'Halo {client}, kami mohon maaf. Kunjungan Anda di The Beautee Library {branch} untuk {service} pada {when} terpaksa kami batalkan. Anda tidak dikenai biaya. Balas pesan ini jika ingin mencari jadwal baru.',
    'message.reminder_day':
      'Halo {client}, kami menunggu Anda di The Beautee Library {branch}: {service}, {when}. Kode pemesanan {code}. Jika perlu mengganti jadwal, pakai tautan pribadi ini:',
    'message.waitlist_offer':
      'Halo {client}, ada jam kosong di The Beautee Library {branch}: {when}. Jam ini belum dipesan sampai Anda mengambilnya. Jawab sebelum {expires} lewat tautan pribadi ini:',
    'message.visit_feedback':
      'Halo {client}, terima kasih sudah datang ke The Beautee Library {branch} untuk {service} pada {when}. Bagaimana kunjungan Anda? Ceritakan lewat tautan pribadi ini. Anda memilih sendiri apakah hanya salon yang membacanya:',
    'handoff.visit_confirmed': 'Konfirmasi {service}, {when}',
    'handoff.visit_moved': 'Jadwal baru untuk {service}, {when}',
    'handoff.visit_cancelled': 'Pembatalan {service}, {when}',
    'handoff.reminder_day': 'Pengingat {service}, {when}',
    'handoff.visit_feedback': 'Minta ulasan {service}, {when}',
    'handoff.waitlist_offer': 'Tawaran jam kosong {when}, dijawab sebelum {expires}',
  },
  en: {
    'notice.new': 'New',
    'notice.someone': 'A client',
    'notice.other': 'There is something new for you.',
    'alerts.title': 'Alerts on this device',
    'alerts.hint': 'This device can alert you to news while the app stays open in the background. Names and times are not shown.',
    'alerts.active': 'Alerts are on for this device while the app stays open in the background.',
    'alerts.denied': 'This browser blocks alerts. All your news stays here. You can change the permission in the browser settings.',
    'alerts.unavailable': 'This browser cannot show alerts. All your news stays here.',
    'alerts.on': 'Turn on alerts',
    'alerts.off': 'Turn off alerts',
    'notice.visit_confirmed': 'Your {service} on {when} at {branch} is confirmed.',
    'notice.visit_awaiting_deposit': 'Your {service} on {when} is waiting for a deposit of {amount}.',
    'notice.visit_moved': 'Your {service} was moved to {when} at {branch}.',
    'notice.visit_cancelled': 'Your {service} on {when} at {branch} was cancelled.',
    'notice.reminder_day': 'Reminder: {service} on {when} at {branch}.',
    'notice.reminder_soon': 'Coming up soon: {service} on {when} at {branch}.',
    'notice.waitlist_offer': 'A time is free on {when} at {branch}. Answer before {expires}.',
    'notice.visit_feedback': 'How was your {service} on {when} at {branch}? Write a review, for the salon only or for everyone.',
    'notice.account_reset_code': 'Reception made a code to change your password. If you did not ask for it, contact the salon right away.',
    'notice.team_visit_new': '{client} is booked with you for {service} on {when}.',
    'notice.team_visit_moved': '{client}’s {service} was moved to {when}.',
    'notice.team_visit_cancelled': '{client}’s {service} on {when} was cancelled.',
    'notice.team_visit_arrived': '{client} has arrived for {service}.',
    'message.visit_confirmed':
      'Hello {client}, your visit to The Beautee Library {branch} is booked: {service}, {when}. Booking code {code}. See or change it with this private link:',
    'message.visit_moved':
      'Hello {client}, your visit to The Beautee Library {branch} was moved to {when} for {service}. Booking code {code}. See or change it with this private link:',
    'message.visit_cancelled':
      'Hello {client}, we are sorry. We had to cancel your visit to The Beautee Library {branch} for {service} on {when}. You pay nothing. Reply to this message if you would like another time.',
    'message.reminder_day':
      'Hello {client}, we look forward to seeing you at The Beautee Library {branch}: {service}, {when}. Booking code {code}. If you need to change the time, use this private link:',
    'message.waitlist_offer':
      'Hello {client}, a time is free at The Beautee Library {branch}: {when}. It is not booked until you take it. Answer before {expires} with this private link:',
    'message.visit_feedback':
      'Hello {client}, thank you for coming to The Beautee Library {branch} for {service} on {when}. How was your visit? Tell us with this private link. You choose whether only the salon reads it:',
    'handoff.visit_confirmed': 'Confirmation of {service}, {when}',
    'handoff.visit_moved': 'New time for {service}, {when}',
    'handoff.visit_cancelled': 'Cancellation of {service}, {when}',
    'handoff.reminder_day': 'Reminder of {service}, {when}',
    'handoff.visit_feedback': 'Ask how {service} was, {when}',
    'handoff.waitlist_offer': 'Offer of a free time, {when}, to answer before {expires}',
  },
});
