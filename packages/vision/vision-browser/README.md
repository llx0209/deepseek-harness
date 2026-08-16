# @deepseek-ai/dsh-vision-browser

English | [中文](README.zh.md)

Screenshot provider for the vision capability seam (`ctx.vision`): rendered-page capture through a headless Playwright Chromium.

## Provider (`browser`)

Registers provider id `browser` with `ctx.vision`, offering `screenshot`.

`screenshot` opens a headless Chromium page at the requested URL, waits for the `load` event within the configured timeout, captures the viewport or the full scrollable page, and returns PNG bytes plus the viewport dimensions the capture used. One browser instance is launched lazily, cached across captures, and closed with the registering fiber.

The provider reports itself available only while the browser executable exists — Playwright's managed build by default, or a configured `executablePath` — so a deployment without browsers fails the seam's selection rather than hanging a capture.

## Configuration

| Key | Default | Meaning |
|---|---|---|
| `timeoutMs` | `30000` | Cooperative timeout budget for one navigation and capture. |
| `executablePath` | Playwright build | Explicit Chromium executable path. |

## Model Experience

Indirectly, through `dsh-tool-vision`, which renders the capture metadata this provider produces, while this provider contributes no prompt or schema itself.

#### KV Cache effect

No direct invalidation; capture bytes enter the request through the consumer's attachment and image-block path.

## Known Limitations and Deferred Work

- **Load-wait only** — capture waits for `load`, not `networkidle`; late-rendering pages may capture partial paint.
- **No scripted sessions** — login, cookies, and JavaScript-driven state require caller-side setup; authenticated pages capture their public state.
- **Page-per-capture** — each capture opens and closes a page on the cached browser; multi-page workflows are deferred.
