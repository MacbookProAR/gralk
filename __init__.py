"""Gralk Hermes plugin. Starts the local voice relay and registers `hermes gralk`."""

from __future__ import annotations

import argparse

from gralk_relay import ensure_started, main as serve_foreground


def _setup(parser: argparse.ArgumentParser) -> None:
    parser.add_argument(
        "--status",
        action="store_true",
        help="Print whether the local relay is up, then exit",
    )


def _handle(args: argparse.Namespace) -> None:
    if args.status:
        from gralk_relay import relay_is_up

        print("up" if relay_is_up() else "down")
        return
    serve_foreground()


def register(ctx) -> None:
    ctx.register_cli_command(
        "gralk",
        "Start the Gralk voice relay on this Mac",
        _setup,
        _handle,
        description="Local relay for the Gralk desktop button. Uses the SuperGrok login.",
    )
    ensure_started()
