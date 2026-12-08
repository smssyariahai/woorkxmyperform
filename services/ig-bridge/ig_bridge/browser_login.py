"""Login browser (Playwright) untuk mengambil cookie `sessionid` Instagram.

Diadaptasi dari hihi/browser_login.py di https://github.com/ramaytx/ig (InPY).
Perbedaan: semua path per-akun (profil browser + penyimpanan sessionid)
mengikuti ``data_dir`` yang diberikan pemanggil, bukan path global —
supaya satu mesin bisa menjalankan banyak akun tanpa saling menimpa.
TIDAK PERNAH meminta password IG diketik di WOORK/chat: login dilakukan
user sendiri di jendela Chrome yang terbuka, bridge hanya membaca cookie.
"""
from __future__ import annotations

import logging
import re
import time
from pathlib import Path
from urllib.parse import unquote

log = logging.getLogger("ig_bridge.browser_login")

IG_URL = "https://www.instagram.com"
SESSIONID_RE = re.compile(r"^\d+:")


def is_valid_sessionid(value: str) -> bool:
    return len(value) > 30 and bool(SESSIONID_RE.match(value))


def _launch(pw, browser_profile_path: Path):
    kwargs = dict(
        user_data_dir=str(browser_profile_path),
        headless=False,
        viewport={"width": 1100, "height": 800},
    )
    for channel in ("chrome", "msedge", None):
        try:
            if channel:
                return pw.chromium.launch_persistent_context(channel=channel, **kwargs)
            return pw.chromium.launch_persistent_context(**kwargs)
        except Exception as exc:  # noqa: BLE001
            log.debug("Browser channel %s unavailable: %s", channel or "chromium", exc)
    raise SystemExit(
        "Tidak ada browser yang bisa dibuka. Install Chrome, atau jalankan: "
        "python -m playwright install chromium"
    )


def _read_sessionid(context) -> str:
    for cookie in context.cookies(IG_URL):
        if cookie["name"] == "sessionid":
            value = unquote(cookie["value"])
            if is_valid_sessionid(value):
                return value
    return ""


def fetch_sessionid(
    browser_profile_path: Path,
    force_login: bool = False,
    timeout_minutes: int = 5,
) -> str:
    """Buka jendela browser, biarkan user login Instagram, kembalikan sessionid."""
    try:
        from playwright.sync_api import sync_playwright
    except ImportError as exc:
        raise SystemExit("Playwright belum terpasang. Jalankan: pip install playwright") from exc

    with sync_playwright() as pw:
        context = _launch(pw, browser_profile_path)
        try:
            if force_login:
                context.clear_cookies()
            page = context.pages[0] if context.pages else context.new_page()
            page.goto(IG_URL + "/", wait_until="domcontentloaded")

            sessionid = _read_sessionid(context)
            if not sessionid:
                page.goto(IG_URL + "/accounts/login/", wait_until="domcontentloaded")
                log.info(
                    "Silakan login Instagram di jendela browser yang terbuka (menunggu maks %d menit)...",
                    timeout_minutes,
                )
                deadline = time.monotonic() + timeout_minutes * 60
                while not sessionid and time.monotonic() < deadline:
                    page.wait_for_timeout(2000)
                    sessionid = _read_sessionid(context)
            if not sessionid:
                raise SystemExit("Waktu habis: login Instagram di browser tidak terdeteksi.")
            log.info("sessionid berhasil diambil dari browser")
            return sessionid
        finally:
            context.close()


def save_sessionid(sessionid: str, sessionid_path: Path) -> None:
    """Simpan sessionid ke file per-akun (BUKAN .env global).

    sessionid setara password — file ini hanya boleh dibaca pemilik akun.
    """
    sessionid_path.parent.mkdir(parents=True, exist_ok=True)
    sessionid_path.write_text(sessionid.strip() + "\n", encoding="utf-8")
    log.info("sessionid tersimpan di %s", sessionid_path.name)
