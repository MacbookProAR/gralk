"""Gralk Hermes plugin. Starts the local voice relay and registers `hermes gralk`."""

from __future__ import annotations

import argparse
import importlib.util
from pathlib import Path

def _load_relay():
    import importlib.util
    path = Path(__file__).resolve().with_name("gralk_relay.py")
    spec = importlib.util.spec_from_file_location("gralk_relay", path)
    if spec is None or spec.loader is None:
        raise ImportError(f"cannot load {path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _setup(parser: argparse.ArgumentParser) -> None:
    parser.add_argument(
        "--status",
        action="store_true",
        help="Print whether the local relay is up, then exit",
    )


def _handle(args: argparse.Namespace) -> None:
    relay = _load_relay()
    if args.status:
        print("up" if relay.relay_is_up() else "down")
        return
    relay.main()


def register(ctx) -> None:
    ctx.register_cli_command(
        "gralk",
        "Start the Gralk voice relay on this Mac",
        _setup,
        _handle,
        description="Local relay for the Gralk desktop button. Uses the SuperGrok login.",
    )
    _load_relay().ensure_started()
