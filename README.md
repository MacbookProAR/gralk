# Gralk

A Hermes plugin that puts a Grok voice button in the desktop app. The button uses the app microphone. A relay on the same Mac opens Grok's realtime socket with the SuperGrok login (`hermes auth add xai-oauth`). The page never sees that login.

This is not the stock Talk button. That one only speaks WebRTC, and xAI does not offer that handshake.

## Install

```bash
hermes plugins install https://github.com/MacbookProAR/gralk --enable --yes-deps
```

Install it on the Mac where Hermes Desktop is open. The button talks to `127.0.0.1` on that machine.

Then reload desktop plugins from the command palette if the Gralk button does not appear beside the composer.

## Update

```bash
hermes plugins update gralk
```

That pulls the git source recorded at install. Reload desktop plugins after an update so the button copy refreshes.

## Sign in once

```bash
hermes auth add xai-oauth
```

No `XAI_API_KEY`. If both exist, Gralk still uses the login.

## Run

The plugin starts the relay when it loads. If the button says the relay is down:

```bash
hermes gralk
```

Ctrl+C stops that foreground relay. The composer button is the one you talk to.
