# Changelog

## [0.1.0]

- Package PlugDebug for npm as TypeScript source. The plugin ID stays `anulman.debug`.
- Keep the existing `debug_mode` commands and contributor protocol. Contributors that pin PlugDebug through Git still require that exact Git source.
- Preserve the three-minute default recording window and the separate three-minute event retention limit.
- Accept a replacement contributor after an upgrade by checking its current registration. Reject stale registrations. Reload the page when adding a new contributor.
