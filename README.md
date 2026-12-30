# Pi Roam PlugDebug

Collect a short timeline of events from compatible plugins in your personal Pi Roam chat. The main assistant uses `debug_mode` to control collection. No collection until explicit activation. Read exports recent static event codes, ages and coverage to the chat, which can retain them after local Off. Do not use for content or secrets.

## Install

PlugDebug is a Pi Roam plugin, not a command-line tool. It requires Pi Roam 1.12 or a compatible 1.x release. Installation grants access to your Pi. Wait until calls are idle because plugin changes can disconnect open pages.

Choose one source in **Plugins → Add plugin**:

- **npm**: `npm:pi-roam-plug-debug@0.1.0`. Use this for a standalone install or with contributors that explicitly trust this npm version.
- **Pinned Git**: `https://github.com/anulman/pi-roam-plug-debug@FULL_COMMIT_SHA`. Replace the placeholder with the exact commit your contributors require.

Both sources provide `anulman.debug`. Do not install both. Contributors that verify a Git source require the exact repository URL and commit. Neither npm nor a different Git URL at the same commit meets that requirement.

**Existing Audio, Voice, and Music installations:** If your versions pin the pre-rename source `https://github.com/anulman/pi-roam-plugdebug@49a9924f6a4e414c17d8ce65f199993329347e64`, keep that installation unchanged until you upgrade those contributors.

Reload your chat after a plugin upgrade. Ask which plugins support debugging before you start. An empty list means no contributors are registered. `unavailable` means the page cannot use that contributor. A global timer can run without any feeds. Check the source pins and reload the page before requesting a new recording.

## Use

Ask in your own chat, by voice or text:

- “Turn on debug mode” — globally, for three minutes, including later verified contributors.
- “Enable Voice and Audio debugging for five minutes” — scope and duration can differ per source. Integer minutes or “indefinite” are supported.
- “Which plugins support debugging?” or “Is debug mode on?” — no event contents.
- “Read the debug events” — returns the latest 96 entries in arrival order. `ms` is age at read time, not elapsed time since the preceding event.
- “Stop debugging Voice” — discard its records and exclude it from the current global window on each connected page in this conversation. A previously verified source now disconnected is reported as excluded, not remotely stopped. “Turn off debug mode” erases local buffers on all connected pages in this conversation. Specify a page to stop only that one.

## More than one page

With one connected page, commands work without a target. With several, ask “Show debug pages.” Match the temporary label under the composer (for example, **Page 7A2F**) and ask “Turn on debug mode for ten minutes on Page 7A2F.” You can record on another page separately. Opening or closing a second browser does not stop the first one.

Roam identifies the sender, not which browser sent the message. With multiple pages, an untargeted start, status, contributor list or read returns page choices instead of running the command. Nothing runs automatically when you choose. The assistant must use the matching temporary target from this conversation, not guess based on order. A label identifies a receiver, not hardware. Targets expire on disconnect and never redirect to a different page. A reload needs a fresh selection. No browser or device names are collected.

An untargeted stop is the one exception. It asks every connected page here to erase the selected records and reports results separately. If a page cannot acknowledge, its stop is unconfirmed. Disconnected pages are not reachable. An untargeted stop also cancels recovery on disconnected pages, even if no page can acknowledge it. A scoped stop while a page is disconnected cancels that page’s entire recovery rather than risk resuming an excluded source.

## After a connection drop

A drop stops recording. Recent timed events stay sealed in page memory: no reads or collection during the gap. If the same composer reconnects in under three minutes, confirmed timed diagnostics can continue for the rest of the original window. Only events from timed sources that successfully rebind with the same declaration can return. Their original ages, sequence numbers and three-minute retention limit still apply. A server-side guard must still match the person, session, conversation and page. It watches for authority changes even while disconnected. Unverified history is discarded. An indefinite recording never resumes.

Check `page` and `recovery` on successful replies. `fresh` indicates a new page or explicit start. `resumed` means a timed window continued with a new target. On read, an event’s `gaps` counts the connection drops since it was recorded (omitted for zero). A change in this count marks a break in coverage, not evidence of what happened offline. `reset` means the previous window did not continue. Ask to turn debug mode on again if needed. Never reuse an old target.

## Limits

A ten-minute recording still keeps only the latest three minutes. Each receiver stores its buffer in page memory (up to 512 events total, rolling three minutes). Timed stop permits reading recent events; explicit Off clears them immediately. Leaving the chat, losing authority or reloading clears that receiver. Indefinite never persists through these. Voice is scoped by engine and conversation; shared page-level sources are unavailable when multiple composers make ownership ambiguous. No library or microphone permission is needed for PlugDebug itself.

Contributors declare static, namespaced event codes and optional per-conversation scope. PlugDebug admits pinned, current, unshadowed HTTPS Git sources in the `anulman/pi-roam-<name>` namespace; each adapter must independently verify its expected PlugDebug source and revision. A contributor name alone is not a credential. This is a cooperative interface among trusted plugins, not a sandbox for malicious scripts. Human-author metadata is checked by the worker; compliance with the explicit-request instruction remains model policy. A timeout is unconfirmed: ask for status rather than silently retrying.

## Check a source checkout

Use Node.js 26.15.1 or later. The model tests also require Bun on `PATH`.

```sh
npm install --ignore-scripts
npm run check
npm test
npm run test:tear
npm pack --dry-run
```

The package contains the TypeScript source, plugin manifest, contract, documentation, and license. Pi Roam supplies the runtime. No build step or postinstall script runs.
