# Pi Roam PlugDebug

Collect a short timeline of events from compatible plugins in your personal Pi Roam chat. The main assistant uses `debug_mode` to control collection. No collection until explicit activation. Read exports recent static event codes, ages and coverage to the chat, which can retain them after local Off. Do not use for content or secrets.

## Install

In Pi Roam 1.12, open **Plugins → Add plugin** and enter `https://github.com/anulman/pi-roam-plugdebug@FULL_COMMIT_SHA`. Replace the placeholder with the exact PlugDebug commit listed by the plugins you want to inspect. Use their pinned HTTPS GitHub sources too. Branches, tags and local folders do not satisfy the source checks. Installing a plugin grants it access to your Pi. Wait until calls are idle because plugin changes can disconnect open pages.

## Use

Ask in your own chat, by voice or text:

- “Turn on debug mode” — globally, for three minutes, including later verified contributors.
- “Enable Voice and Audio debugging for five minutes” — scope and duration can differ per source. Integer minutes or “indefinite” are supported.
- “Which plugins support debugging?” or “Is debug mode on?” — no event contents.
- “Read the debug events” — returns the latest 96 entries in arrival order. `ms` is age at read time, not elapsed time since the preceding event.
- “Stop debugging Voice” — on this page, discard its records and exclude it from the current global window. A previously verified source now disconnected is reported as excluded, not remotely stopped. “Turn off debug mode” erases all local buffers.

The only buffer is in page memory (up to 512 events total, rolling three minutes). Timed stop permits reading recent events; explicit Off clears them immediately. Leaving the chat, losing authority, a page reload, or conflicting browsers cancel the session. Indefinite never persists through these. Voice is scoped by engine and conversation; shared page-level sources are unavailable when multiple composers make ownership ambiguous. No library or microphone permission is needed for PlugDebug itself.

Contributors declare static, namespaced event codes and optional per-conversation scope. PlugDebug admits pinned, current, unshadowed HTTPS Git sources in the `anulman/pi-roam-<name>` namespace; adapters verify this exact PlugDebug build. A contributor name alone is not a credential. This is a cooperative interface among trusted plugins, not a sandbox for malicious scripts. Human-author metadata is checked by the worker; compliance with the explicit-request instruction remains model policy. A timeout is unconfirmed: ask for status rather than silently retrying.
