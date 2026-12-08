"""Bridge Instagram (instagrapi) -> Inbox WOORK.

Diadaptasi dari https://github.com/ramaytx/ig (InPY) oleh user — dipakai
dengan izin pemilik repo. Yang dipertahankan: login via sessionid dengan
fallback login browser (Playwright), polling DM, dan kirim balasan.
Yang DIBUANG: auto-reply Groq, trigger/wake-word, dan tag-event.
Satu proses bridge = satu akun IG = satu tenant (multi-akun = jalankan
satu folder/proses per akun, masing-masing dengan data_dir sendiri).
"""
