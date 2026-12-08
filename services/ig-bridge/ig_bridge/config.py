"""Konfigurasi bridge IG — satu proses = satu akun IG = satu tenant.

Diadaptasi dari hihi/config.py di https://github.com/ramaytx/ig (InPY).
Perbedaan: tidak ada Groq / trigger / wake-word; semua state per-akun
(sessionid, session.json, state.json, profil browser) tinggal di satu
``data_dir`` supaya banyak akun bisa jalan berdampingan tanpa satu .env
global. ``IG_SESSIONID`` di .env hanya benih awal — setelah login
browser, sessionid disimpan ke ``data_dir/sessionid.txt`` dan dilaporkan
ke WOORK (lihat woork.py).
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import unquote

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class BridgeConfig:
    woork_url: str
    organization_id: str
    bridge_token: str
    ig_username: str
    ig_sessionid: str
    data_dir: Path
    poll_interval_seconds: int

    @property
    def session_path(self) -> Path:
        return self.data_dir / "session.json"

    @property
    def sessionid_path(self) -> Path:
        return self.data_dir / "sessionid.txt"

    @property
    def state_path(self) -> Path:
        return self.data_dir / "state.json"

    @property
    def browser_profile_path(self) -> Path:
        return self.data_dir / ".ig_browser"


def load_config(env_path: Path | None = None) -> BridgeConfig:
    """Baca .env (default: <root>/.env) + variabel environment."""
    load_dotenv(env_path or (ROOT / ".env"))

    woork_url = os.getenv("WOORK_URL", "").strip().rstrip("/")
    organization_id = os.getenv("WOORK_ORG_ID", "").strip()
    bridge_token = os.getenv("IG_BRIDGE_TOKEN", "").strip()
    ig_username = os.getenv("IG_USERNAME", "").strip().lstrip("@")
    ig_sessionid = unquote(os.getenv("IG_SESSIONID", "").strip().strip('"'))
    data_dir_raw = os.getenv("IG_BRIDGE_DATA_DIR", "").strip()
    data_dir = Path(data_dir_raw).expanduser() if data_dir_raw else (ROOT / "data")
    poll_raw = os.getenv("POLL_INTERVAL_SECONDS", "12").strip()

    missing = [
        name
        for name, value in [
            ("WOORK_URL", woork_url),
            ("WOORK_ORG_ID", organization_id),
            ("IG_BRIDGE_TOKEN", bridge_token),
            ("IG_USERNAME", ig_username),
        ]
        if not value
    ]
    if missing:
        raise SystemExit(
            f"Variabel wajib belum diisi: {', '.join(missing)}. "
            "Salin .env.example ke .env dan isi — lihat README.md."
        )

    try:
        poll_interval = max(10, int(poll_raw))
    except ValueError as exc:
        raise SystemExit("POLL_INTERVAL_SECONDS harus bilangan bulat (detik)") from exc

    return BridgeConfig(
        woork_url=woork_url,
        organization_id=organization_id,
        bridge_token=bridge_token,
        ig_username=ig_username,
        ig_sessionid=ig_sessionid,
        data_dir=data_dir,
        poll_interval_seconds=poll_interval,
    )
