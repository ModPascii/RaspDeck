"""Entry point:  python -m raspdeck [--host 0.0.0.0] [--port 8080]"""
from __future__ import annotations

import argparse
import logging
import os

from aiohttp import web

from . import DATA_DIR, __version__


def main():
    ap = argparse.ArgumentParser(prog="raspdeck", description="RaspDeck server")
    ap.add_argument("--host", default=os.environ.get("RASPDECK_HOST", "0.0.0.0"))
    ap.add_argument("--port", type=int, default=int(os.environ.get("RASPDECK_PORT", "8080")))
    ap.add_argument("--no-network", action="store_true",
                    help="no mDNS announcement and no update checks (development)")
    ap.add_argument("-v", "--verbose", action="store_true")
    args = ap.parse_args()
    os.environ["RASPDECK_PORT"] = str(args.port)

    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO,
                        format="%(asctime)s %(levelname)-7s %(name)s: %(message)s")
    logging.getLogger("aiohttp.access").setLevel(logging.WARNING)
    from .app import RaspDeck, create_app

    logging.getLogger("raspdeck").info("RaspDeck %s – data in %s", __version__, DATA_DIR)
    app = create_app(RaspDeck(enable_network=not args.no_network))
    web.run_app(app, host=args.host, port=args.port, print=None)


if __name__ == "__main__":
    main()
