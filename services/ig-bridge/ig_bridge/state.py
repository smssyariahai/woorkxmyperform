"""Dedup pesan masuk — adaptasi StateStore dari hihi/bot.py (InPY).

Hanya menyimpan id pesan DM yang sudah diteruskan ke WOORK, supaya
restart bridge tidak mengirim ulang. WOORK juga mendedup di sisi server
(metadata igMessageId), jadi ini lapis kedua.
"""
from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

log = logging.getLogger("ig_bridge.state")


class StateStore:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.data: dict[str, Any] = {"handled_messages": []}
        self._load()

    def _load(self) -> None:
        if not self.path.exists():
            return
        try:
            loaded = json.loads(self.path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                self.data.update(loaded)
                self.data.setdefault("handled_messages", [])
        except (json.JSONDecodeError, OSError) as exc:
            log.warning("Could not read state file (%s); starting fresh", exc)

    def save(self) -> None:
        self.path.write_text(json.dumps(self.data, indent=2), encoding="utf-8")

    def seen_message(self, message_id: str) -> bool:
        return message_id in self.data.get("handled_messages", [])

    def mark_message(self, message_id: str) -> None:
        handled = list(self.data.get("handled_messages", []))
        if message_id not in handled:
            handled.append(message_id)
        self.data["handled_messages"] = handled[-2000:]
        self.save()
