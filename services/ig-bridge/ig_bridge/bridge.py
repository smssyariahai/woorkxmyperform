"""Runner bridge: login IG -> daftar ke WOORK -> polling DM -> kirim balasan.

Alur:
1. Ambil sessionid: .env -> data_dir/sessionid.txt -> WOORK (resume) ->
   browser login (jendela Chrome, user login sendiri di instagram.com).
2. Setelah login, laporkan sessionid ke WOORK (POST register) supaya
   session selalu tersimpan di server dan bisa di-resume dari mana saja.
3. Polling tiap N detik: DM baru diteruskan ke WOORK (POST inbound);
   antrean balasan dari Inbox diambil (GET outbox), dikirim via
   ``reply_dm``, lalu di-ack ke WOORK. Sesi kedaluwarsa -> login ulang
   (browser lagi bila perlu). TIDAK ADA auto-reply di sini — semua balasan
   berasal dari manusia di Inbox WOORK.
"""
from __future__ import annotations

import json
import logging
import time
from collections import defaultdict
from pathlib import Path
from typing import Any

from ig_bridge.browser_login import is_valid_sessionid, save_sessionid
from ig_bridge.config import BridgeConfig
from ig_bridge.instagram import IncomingDM, InstagramSession
from ig_bridge.state import StateStore
from ig_bridge.woork import WoorkClient, WoorkError

log = logging.getLogger("ig_bridge.bridge")


def build_inbound_payload(
    organization_id: str,
    account_external_id: str,
    dm: IncomingDM,
) -> dict[str, Any]:
    """Payload POST /inbound — fungsi murni (gampang diuji dengan fixture)."""
    return {
        "organizationId": organization_id,
        "accountExternalId": account_external_id,
        "threadId": dm.thread_id,
        "messageId": dm.message_id,
        "senderIgId": dm.user_id,
        "senderUsername": dm.username,
        "text": dm.text,
    }


class Bridge:
    def __init__(self, config: BridgeConfig) -> None:
        self.config = config
        self.woork = WoorkClient(config.woork_url, config.organization_id, config.bridge_token)
        self.state = StateStore(config.state_path)
        self.ig = InstagramSession(
            username=config.ig_username,
            sessionid=self._resolve_sessionid(),
            data_dir=config.data_dir,
        )
        self.account_external_id: str | None = None

    def _resolve_sessionid(self) -> str:
        """Urutan: IG_SESSIONID (.env) -> sessionid.txt -> WOORK -> '' (browser)."""
        if is_valid_sessionid(self.config.ig_sessionid):
            return self.config.ig_sessionid
        sid_path = self.config.sessionid_path
        if sid_path.exists():
            saved = sid_path.read_text(encoding="utf-8").strip()
            if is_valid_sessionid(saved):
                log.info("Memakai sessionid tersimpan di %s", sid_path.name)
                return saved
        try:
            fetched = self.woork.fetch_session(self.config.ig_username)
        except WoorkError as exc:
            log.warning("Gagal mengambil session dari WOORK: %s", exc)
            fetched = None
        if fetched and is_valid_sessionid(str(fetched.get("sessionId") or "")):
            log.info("Memakai sessionid dari WOORK (resume)")
            return str(fetched["sessionId"])
        return ""

    def start(self) -> None:
        self.ig.login()
        self.account_external_id = str(self.ig.my_user_id)
        # Simpan + laporkan session (yang dipakai login saat ini) ke WOORK.
        save_sessionid(self.ig.sessionid, self.config.sessionid_path)
        try:
            self.woork.register(self.ig.username, self.account_external_id, self.ig.sessionid)
            log.info("Akun @%s terdaftar di WOORK", self.ig.username)
        except WoorkError as exc:
            log.warning("Register ke WOORK gagal (tetap jalan, coba lagi nanti): %s", exc)
        self._bootstrap()
        log.info(
            "Memantau DM @%s (poll tiap %ss) — hentikan dengan Ctrl+C",
            self.ig.username,
            self.config.poll_interval_seconds,
        )
        while True:
            started = time.monotonic()
            try:
                self.tick()
            except KeyboardInterrupt:
                log.info("Dihentikan user")
                raise
            except Exception as exc:  # noqa: BLE001
                log.exception("Tick gagal: %s", exc)
            elapsed = time.monotonic() - started
            time.sleep(max(0.0, self.config.poll_interval_seconds - elapsed))

    def _bootstrap(self) -> None:
        """Jalan pertama (belum ada state.json): impor maks 5 pesan terbaru
        per thread supaya Inbox tidak kosong. Restart berikutnya hanya
        meneruskan pesan yang benar-benar baru."""
        first_run = not self.config.state_path.exists()
        try:
            dms = self.ig.fetch_dms()
        except Exception as exc:  # noqa: BLE001
            log.warning("Bootstrap fetch_dms gagal: %s", exc)
            return
        if first_run:
            by_thread: dict[str, list[IncomingDM]] = defaultdict(list)
            for dm in dms:
                by_thread[dm.thread_id].append(dm)
            imported = 0
            for thread_id, items in by_thread.items():
                # fetch_dms mengembalikan terbaru dulu -> ambil 5 terakhir, kirim tertua dulu
                for dm in reversed(items[-5:]):
                    if self._forward_dm(dm):
                        imported += 1
            log.info("Bootstrap: %s pesan lama diimpor ke WOORK", imported)
        for dm in dms:
            self.state.mark_message(dm.message_id)

    def _forward_dm(self, dm: IncomingDM) -> bool:
        """Teruskan satu DM ke WOORK. True bila WOORK menerima (atau duplikat)."""
        assert self.account_external_id is not None
        payload = build_inbound_payload(
            self.config.organization_id, self.account_external_id, dm
        )
        try:
            res = self.woork.post_inbound(payload)
        except WoorkError as exc:
            log.warning("Inbound gagal untuk %s: %s", dm.message_id, exc)
            return False
        data = res.get("data") or {}
        if data.get("duplicate"):
            log.debug("DM %s sudah ada di WOORK (duplikat)", dm.message_id)
        else:
            log.info("DM masuk @%s: %s", dm.username, dm.text[:200])
        self.state.mark_message(dm.message_id)
        return True

    def _drain_outbox(self) -> None:
        """Ambil antrean balasan dari WOORK, kirim via IG, lalu ack."""
        assert self.account_external_id is not None
        try:
            items = self.woork.poll_outbox(self.account_external_id)
        except WoorkError as exc:
            log.warning("Poll outbox gagal: %s", exc)
            return
        for item in items:
            message_id = str(item.get("id") or "")
            thread_id = str(item.get("igThreadId") or "")
            text = str(item.get("text") or "")
            if not message_id or not thread_id or not text:
                log.warning("Item outbox tidak lengkap, dilewati: %s", message_id)
                continue
            try:
                self.ig.reply_dm(thread_id, text)
            except Exception as exc:  # noqa: BLE001
                log.warning("Kirim balasan %s gagal: %s", message_id, exc)
                try:
                    self.woork.ack_outbox(message_id, ok=False, error=str(exc)[:300])
                except WoorkError:
                    pass
                continue
            try:
                self.woork.ack_outbox(message_id, ok=True)
                log.info("Balasan terkirim (thread %s)", thread_id)
            except WoorkError as exc:
                log.warning("Ack outbox %s gagal: %s", message_id, exc)

    def tick(self) -> None:
        try:
            dms = self.ig.fetch_dms()
        except Exception as exc:  # noqa: BLE001
            # Sesi kemungkinan kedaluwarsa -> coba login ulang sekali.
            if "login" in str(exc).lower() or "challenge" in str(exc).lower():
                log.warning("fetch_dms gagal (%s); login ulang...", exc)
                self.ig.login()
                save_sessionid(self.ig.sessionid, self.config.sessionid_path)
                try:
                    self.woork.register(
                        self.ig.username, str(self.ig.my_user_id), self.ig.sessionid
                    )
                except WoorkError:
                    pass
                dms = self.ig.fetch_dms()
            else:
                raise
        for dm in reversed(dms):  # tertua dulu supaya urutan Inbox benar
            if self.state.seen_message(dm.message_id):
                continue
            self._forward_dm(dm)
        self._drain_outbox()
