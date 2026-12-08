"""Client HTTP bridge -> WOORK (stdlib urllib, tanpa dependensi baru).

Semua panggilan memakai ``Authorization: Bearer <IG_BRIDGE_TOKEN>`` dan
``organizationId`` tenant. Token TIDAK PERNAH ditulis ke log.
Endpoint (lihat lib/ig-bridge.ts di repo WOORK):
- POST /api/channels/instagram-bridge/register — daftarkan/perbarui akun
- GET  /api/channels/instagram-bridge/register?organizationId&username — ambil sessionid tersimpan
- POST /api/channels/instagram-bridge/inbound — kirim DM masuk ke Inbox
- GET  /api/channels/instagram-bridge/outbox?organizationId&accountExternalId — ambil antrean balasan
- POST /api/channels/instagram-bridge/outbox — ack pengiriman balasan
"""
from __future__ import annotations

import json
import logging
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

log = logging.getLogger("ig_bridge.woork")


class WoorkError(Exception):
    pass


class WoorkClient:
    def __init__(self, woork_url: str, organization_id: str, bridge_token: str) -> None:
        self.base = woork_url.rstrip("/")
        self.organization_id = organization_id
        self.bridge_token = bridge_token

    def _request(
        self, method: str, path: str, payload: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        url = f"{self.base}{path}"
        body = json.dumps(payload).encode("utf-8") if payload is not None else None
        req = urllib.request.Request(url, data=body, method=method)
        req.add_header("Authorization", f"Bearer {self.bridge_token}")
        if body is not None:
            req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                return json.loads(resp.read().decode("utf-8") or "{}")
        except urllib.error.HTTPError as exc:
            detail = ""
            try:
                detail = json.loads(exc.read().decode("utf-8") or "{}").get("message", "")
            except Exception:  # noqa: BLE001
                pass
            raise WoorkError(f"{method} {path} -> HTTP {exc.code} {detail}".strip()) from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise WoorkError(f"{method} {path} gagal: {exc}") from exc

    def register(self, username: str, ig_user_id: str, sessionid: str) -> dict[str, Any]:
        """Daftarkan/perbarui akun bridge di WOORK (sekalian simpan sessionid)."""
        return self._request(
            "POST",
            "/api/channels/instagram-bridge/register",
            {
                "organizationId": self.organization_id,
                "username": username,
                "igUserId": ig_user_id,
                "sessionId": sessionid,
            },
        )

    def fetch_session(self, username: str) -> dict[str, Any] | None:
        """Ambil sessionid yang tersimpan di WOORK (untuk resume tanpa browser)."""
        qs = urllib.parse.urlencode(
            {"organizationId": self.organization_id, "username": username}
        )
        try:
            res = self._request("GET", f"/api/channels/instagram-bridge/register?{qs}")
        except WoorkError as exc:
            if "404" in str(exc):
                return None
            raise
        data = res.get("data") or {}
        return data if data.get("sessionId") else None

    def post_inbound(self, payload: dict[str, Any]) -> dict[str, Any]:
        return self._request("POST", "/api/channels/instagram-bridge/inbound", payload)

    def poll_outbox(self, account_external_id: str) -> list[dict[str, Any]]:
        qs = urllib.parse.urlencode(
            {
                "organizationId": self.organization_id,
                "accountExternalId": account_external_id,
            }
        )
        res = self._request("GET", f"/api/channels/instagram-bridge/outbox?{qs}")
        data = res.get("data") or {}
        items = data.get("items") or []
        return items if isinstance(items, list) else []

    def ack_outbox(self, message_id: str, ok: bool, error: str | None = None) -> None:
        self._request(
            "POST",
            "/api/channels/instagram-bridge/outbox",
            {
                "organizationId": self.organization_id,
                "messageId": message_id,
                "ok": ok,
                "error": error,
            },
        )
