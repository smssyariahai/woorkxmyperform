"""Entry point bridge Instagram -> WOORK. Jalankan: python main.py"""
from __future__ import annotations

import logging
import sys

from ig_bridge.bridge import Bridge
from ig_bridge.config import load_config


def main() -> int:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(message)s",
        datefmt="%H:%M:%S",
    )
    for noisy in ("instagrapi", "private_request", "public_request", "httpx", "httpcore"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
    config = load_config()
    bridge = Bridge(config)
    try:
        bridge.start()
    except KeyboardInterrupt:
        print("\nbye")
        return 0
    return 0


if __name__ == "__main__":
    sys.exit(main())
