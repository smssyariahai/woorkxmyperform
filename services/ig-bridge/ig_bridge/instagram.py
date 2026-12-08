"""Sesi Instagram via instagrapi (private API, TIDAK resmi).

Diadaptasi dari hihi/instagram.py di https://github.com/ramaytx/ig (InPY).
Yang dipertahankan: login via sessionid + fallback login browser,
``fetch_dms`` (DM masuk), ``export_threads``, ``fetch_thread_history``,
``reply_dm``. Yang DIBUANG: trigger user, tag/mention event, dan
``start_dm`` (bridge WOORK hanya membalas thread yang sudah ada).
Semua state (session.json) tinggal di ``data_dir`` per-akun.
"""
from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import unquote

from instagrapi import Client

from ig_bridge.browser_login import (
    fetch_sessionid,
    is_valid_sessionid,
    save_sessionid,
)

log = logging.getLogger("ig_bridge.instagram")


class SessionLoginError(Exception):
    pass


@dataclass(frozen=True)
class IncomingDM:
    thread_id: str
    message_id: str
    user_id: str
    text: str
    username: str = ""


@dataclass(frozen=True)
class ThreadMessage:
    message_id: str
    user_id: str
    text: str
    is_from_me: bool


class InstagramSession:
    def __init__(self, username: str, sessionid: str, data_dir: Path) -> None:
        self.username = username.lstrip("@").lower()
        self.sessionid = unquote(sessionid.strip().strip('"'))
        self.data_dir = Path(data_dir)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.session_path = self.data_dir / "session.json"
        self.sessionid_path = self.data_dir / "sessionid.txt"
        self.browser_profile_path = self.data_dir / ".ig_browser"
        self.client = Client()
        self.client.delay_range = [0.5, 1.2]
        self.my_user_id: str | None = None

    def login(self) -> None:
        if not is_valid_sessionid(self.sessionid):
            log.info("sessionid kosong/tidak valid, mengambil otomatis dari browser")
            self._refresh_sessionid()

        log.info("Login dengan sessionid")
        try:
            self._sessionid_login(self.sessionid)
        except SessionLoginError as err:
            log.warning("Login sessionid gagal (%s); login ulang lewat browser", err)
            self._refresh_sessionid(force_login=True)
            try:
                self._sessionid_login(self.sessionid)
            except SessionLoginError as err2:
                raise SystemExit(f"sessionid login failed: {err2}") from err2

        self.client.dump_settings(self.session_path)
        self.my_user_id = str(self.client.user_id)
        try:
            me = self.client.account_info()
            actual = str(getattr(me, "username", "") or "").lower()
            if actual and actual != self.username:
                log.warning(
                    "Sesi ini login sebagai @%s (bukan @%s di config) — memakai akun sesi",
                    actual,
                    self.username,
                )
                self.username = actual
        except Exception as exc:  # noqa: BLE001
            log.debug("account_info skipped: %s", exc)
        log.info("Siap - akun=@%s (%s)", self.username, self.my_user_id)

    def _save_device(self) -> None:
        try:
            self.client.dump_settings(self.session_path)
            log.info("Device settings tersimpan di %s", self.session_path.name)
        except OSError as exc:
            log.warning("Could not save session settings: %s", exc)

    def _sessionid_login(self, sessionid: str) -> None:
        try:
            if self.session_path.exists():
                try:
                    self.client.load_settings(self.session_path)
                except Exception as exc:  # noqa: BLE001
                    log.debug("load_settings before sessionid skipped: %s", exc)
            self.client.login_by_sessionid(sessionid)
            # Timeline sering 403 tepat setelah login sessionid; verifikasi
            # dengan account_info, bukan timeline.
            try:
                me = self.client.account_info()
                log.info(
                    "Login via sessionid sebagai @%s",
                    getattr(me, "username", self.client.username),
                )
            except Exception:
                try:
                    self.client.get_timeline_feed()
                    log.info("Login via sessionid sebagai @%s", self.client.username)
                except Exception as err:  # noqa: BLE001
                    if self.client.user_id:
                        log.warning(
                            "Timeline/account check gagal (%s); lanjut dengan user_id=%s",
                            err,
                            self.client.user_id,
                        )
                    else:
                        raise
            self._save_device()
        except SystemExit:
            raise
        except Exception as err:  # noqa: BLE001
            raise SessionLoginError(str(err)) from err

    def _refresh_sessionid(self, force_login: bool = False) -> None:
        self.sessionid = fetch_sessionid(
            self.browser_profile_path, force_login=force_login
        )
        save_sessionid(self.sessionid, self.sessionid_path)

    def _direct_threads(self, amount: int) -> list[Any]:
        try:
            return list(self.client.direct_threads(amount=amount))
        except Exception as exc:  # noqa: BLE001
            log.warning("direct_threads failed: %s", exc)
            return []

    def fetch_dms(self, amount: int = 20) -> list[IncomingDM]:
        """DM teks masuk (terbaru dulu), dari semua pengirim."""
        assert self.my_user_id is not None
        out: list[IncomingDM] = []
        for thread in self._direct_threads(amount):
            usernames = {
                str(getattr(u, "pk", "")): str(getattr(u, "username", "") or "")
                for u in getattr(thread, "users", None) or []
            }
            thread_id = str(thread.id)
            for msg in getattr(thread, "messages", None) or []:
                user_id = str(getattr(msg, "user_id", "") or "")
                if not user_id or user_id == self.my_user_id:
                    continue
                text = (getattr(msg, "text", None) or "").strip()
                if not text:
                    continue
                msg_id = str(getattr(msg, "id", "") or getattr(msg, "pk", "") or "")
                if not msg_id:
                    continue
                out.append(
                    IncomingDM(
                        thread_id=thread_id,
                        message_id=msg_id,
                        user_id=user_id,
                        text=text,
                        username=usernames.get(user_id) or user_id,
                    )
                )
        return out

    def export_threads(self, path: Path, amount: int = 20) -> int:
        """Simpan thread inbox + pesan terakhirnya (tertua -> terbaru) sebagai JSON."""
        assert self.my_user_id is not None
        data: list[dict[str, Any]] = []
        for thread in self._direct_threads(amount):
            users = [
                {"user_id": str(getattr(u, "pk", "")), "username": getattr(u, "username", "")}
                for u in getattr(thread, "users", None) or []
            ]
            names = {u["user_id"]: u["username"] for u in users}
            names[self.my_user_id] = self.username
            messages = []
            for msg in reversed(list(getattr(thread, "messages", None) or [])):
                user_id = str(getattr(msg, "user_id", "") or "")
                ts = getattr(msg, "timestamp", None)
                messages.append(
                    {
                        "message_id": str(getattr(msg, "id", "") or ""),
                        "from": names.get(user_id, user_id),
                        "is_from_me": user_id == self.my_user_id,
                        "type": getattr(msg, "item_type", None),
                        "text": getattr(msg, "text", None) or "",
                        "timestamp": ts.isoformat() if ts else None,
                    }
                )
            data.append(
                {
                    "thread_id": str(thread.id),
                    "title": getattr(thread, "thread_title", "") or "",
                    "users": users,
                    "messages": messages,
                }
            )
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        return len(data)

    def fetch_thread_history(self, thread_id: str, amount: int = 30) -> list[ThreadMessage]:
        """Pesan sebuah thread, tertua -> terbaru (hanya teks)."""
        assert self.my_user_id is not None
        out: list[ThreadMessage] = []
        try:
            thread = self.client.direct_thread(int(thread_id), amount=amount)
        except Exception as exc:  # noqa: BLE001
            log.warning("direct_thread(%s) failed: %s", thread_id, exc)
            return out

        messages = list(getattr(thread, "messages", None) or [])
        messages.reverse()  # Instagram biasanya mengembalikan terbaru dulu
        for msg in messages:
            text = (getattr(msg, "text", None) or "").strip()
            if not text:
                continue
            user_id = str(getattr(msg, "user_id", "") or "")
            msg_id = str(getattr(msg, "id", "") or getattr(msg, "pk", "") or "")
            if not msg_id:
                continue
            out.append(
                ThreadMessage(
                    message_id=msg_id,
                    user_id=user_id,
                    text=text,
                    is_from_me=user_id == self.my_user_id,
                )
            )
        return out

    def reply_dm(self, thread_id: str, text: str) -> None:
        self.client.direct_send(text, thread_ids=[int(thread_id)])
        log.debug("Balasan terkirim di thread %s", thread_id)
