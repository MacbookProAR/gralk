"""Local relay for Gralk. The desktop button talks to 127.0.0.1 only.

The SuperGrok bearer stays in this process. Nothing in this module prints it.
"""

from __future__ import annotations

import asyncio
import sys
import threading
import urllib.error
import urllib.request
from pathlib import Path

HOST = "127.0.0.1"
PORT = 8787
MODEL = "grok-voice-latest"
VOICE = "ara"
XAI_WS = "wss://api.x.ai/v1/realtime"

SESSION_UPDATE = {
    "type": "session.update",
    "session": {
        "type": "realtime",
        "instructions": (
            "You are Gralk, a voice on this Mac. Speak English, briefly, "
            "and answer the person you hear."
        ),
        "output_modalities": ["audio"],
        "audio": {
            "input": {
                "format": {"type": "audio/pcm", "rate": 24000},
                "turn_detection": {
                    "type": "server_vad",
                    "create_response": True,
                    "interrupt_response": True,
                },
                "transcription": {"model": "grok-transcribe"},
            },
            "output": {
                "format": {"type": "audio/pcm", "rate": 24000},
                "voice": VOICE,
            },
        },
    },
}


def health_url() -> str:
    return f"http://{HOST}:{PORT}/health"


def relay_is_up() -> bool:
    try:
        with urllib.request.urlopen(health_url(), timeout=0.4) as response:
            return response.status == 200
    except (urllib.error.URLError, TimeoutError, OSError):
        return False


def load_oauth_token() -> str:
    sys.path.insert(0, str(Path.home() / ".hermes/hermes-agent"))
    from hermes_cli.auth import resolve_xai_oauth_runtime_credentials

    creds = resolve_xai_oauth_runtime_credentials()
    if isinstance(creds, dict):
        token = str(creds.get("access_token") or creds.get("api_key") or "")
    else:
        token = str(getattr(creds, "access_token", "") or getattr(creds, "api_key", "") or "")
    token = token.strip()
    if not token:
        raise RuntimeError("xai-oauth login has no access token")
    return token


async def _bridge(browser, token: str) -> None:
    import aiohttp
    from aiohttp import web

    timeout = aiohttp.ClientTimeout(total=None, sock_connect=20)
    async with aiohttp.ClientSession(timeout=timeout) as http:
        async with http.ws_connect(
            f"{XAI_WS}?model={MODEL}",
            headers={"Authorization": f"Bearer {token}"},
            heartbeat=20.0,
        ) as upstream:
            await upstream.send_json(SESSION_UPDATE)
            if not browser.closed:
                await browser.send_json({"type": "relay.ready", "model": MODEL, "voice": VOICE, "name": "Gralk"})

            async def browser_to_xai() -> None:
                async for msg in browser:
                    if msg.type == web.WSMsgType.TEXT:
                        await upstream.send_str(msg.data)
                    elif msg.type in (web.WSMsgType.CLOSE, web.WSMsgType.ERROR):
                        break

            async def xai_to_browser() -> None:
                async for msg in upstream:
                    if browser.closed:
                        break
                    if msg.type == aiohttp.WSMsgType.TEXT:
                        await browser.send_str(msg.data)
                    elif msg.type in (
                        aiohttp.WSMsgType.CLOSE,
                        aiohttp.WSMsgType.CLOSED,
                        aiohttp.WSMsgType.ERROR,
                    ):
                        break

            done, pending = await asyncio.wait(
                {asyncio.create_task(browser_to_xai()), asyncio.create_task(xai_to_browser())},
                return_when=asyncio.FIRST_COMPLETED,
            )
            for task in pending:
                task.cancel()
            await asyncio.gather(*pending, return_exceptions=True)


async def _ws_handler(request):
    from aiohttp import web

    socket = web.WebSocketResponse(heartbeat=20.0)
    await socket.prepare(request)
    try:
        token = load_oauth_token()
    except Exception as exc:
        await socket.send_json({"type": "relay.error", "detail": type(exc).__name__})
        await socket.close()
        print(f"gralk auth failed: {type(exc).__name__}", flush=True)
        return socket
    print("gralk browser connected", flush=True)
    try:
        await _bridge(socket, token)
    except Exception as exc:
        print(f"gralk bridge ended: {type(exc).__name__}", flush=True)
        if not socket.closed:
            await socket.send_json({"type": "relay.error", "detail": type(exc).__name__})
    finally:
        if not socket.closed:
            await socket.close()
    return socket


async def _health(_request):
    from aiohttp import web

    return web.json_response({"ok": True, "name": "Gralk", "model": MODEL, "voice": VOICE})


def serve() -> None:
    from aiohttp import web

    async def _serve() -> None:
        app = web.Application()
        app.router.add_get("/health", _health)
        app.router.add_get("/ws", _ws_handler)
        runner = web.AppRunner(app)
        await runner.setup()
        site = web.TCPSite(runner, HOST, PORT)
        await site.start()
        print(f"Gralk relay on {HOST}:{PORT}", flush=True)
        try:
            await asyncio.Event().wait()
        finally:
            await runner.cleanup()

    # AppRunner, not web.run_app: the plugin starts this from a background
    # thread, and run_app refuses to install signal handlers off the main thread.
    asyncio.run(_serve())


def ensure_started() -> bool:
    """Start the relay in the background if this Mac is not already serving it."""
    if relay_is_up():
        return True

    def _run() -> None:
        try:
            serve()
        except Exception as exc:
            print(f"gralk relay stopped: {type(exc).__name__}", flush=True)

    threading.Thread(target=_run, name="gralk-relay", daemon=True).start()
    return False


def main() -> None:
    if relay_is_up():
        print(f"Gralk is already listening on {HOST}:{PORT}", flush=True)
        return
    serve()
