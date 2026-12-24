# Interaction, accessibility and localization

## Cross-device review

Check widths 320, 390, 768, 1024 and 1440 px, rotation, safe areas, touch, physical keyboard and large text. Use one-column booking on small screens, split schedule and visit drawer on tablet, and an expanded agenda with filters on desktop. Contain horizontal scrolling inside a calendar or large table. Keep an accessible list alternative. Preserve the focused control through filter refresh.

Tab order follows the reading order. Alerts describe recovery. Return focus after closing a dialog. Announce selected time, price changes and lost reservations without repeatedly reading a countdown. Never rely on drag, color, sound or hover alone. Respect reduced motion. Test [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/) with automated checks plus keyboard, VoiceOver, TalkBack and screen-reader review. Check contrast for text as well as boundaries and focus indicators.

## Words clients see

| Key | Bahasa Indonesia | English |
|---|---|---|
| booking.choose | Pilih layanan | Choose a service |
| booking.expired | Waktu pemesanan habis. Pilih jadwal baru. | Your hold expired. Choose another time. |
| payment.pending | Pembayaran sedang diperiksa. | Your payment is being verified. |
| appointment.moved | Jadwal kunjungan berhasil diubah. | Your appointment has been rescheduled. |
| outage.pending | Koneksi terputus. Jadwal belum dikonfirmasi. | Connection lost. Your appointment is unconfirmed. |

Keep locale separate from timezone. Use Intl with id-ID or en-ID, IDR and the outlet’s IANA time zone. Keep translated catalog names versioned. Check long copy, missing keys, plural messages, text zoom and future right-to-left layout. Do not reset form values when switching language.

## Native readiness

Install from the web where supported. For browsers without installation support, preserve ordinary checkout. Include a static manifest and versioned service worker in the final build, prompt safely before updates and handle stale app shells. Ask for notification permission only after opt-in. Keep events visible in-app if Web Push is unavailable. Keep native distribution as a separate decision with real device and signing checks.
