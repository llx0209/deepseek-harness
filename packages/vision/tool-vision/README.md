# @deepseek-ai/dsh-tool-vision

English | [中文](README.zh.md)

Model-facing computer vision tools over the vision capability seam (`ctx.vision`): `image_info`, `image_ocr`, `image_describe`, and `screenshot`.

## Tools

| Tool | Route requirement | Output |
|---|---|---|
| `image_info(file_path)` | any | Structural facts: format, dimensions, bytes, animation, color, bit depth, frames. |
| `image_ocr(file_path, lang?)` | any | Recognized text plus confidence, as plain text. |
| `image_describe(file_path, prompt?)` | any | A natural-language description, as plain text. |
| `screenshot(url, full_page?, width?, height?, ocr?, describe?)` | any | Capture metadata plus — only on image-capable routes — the image itself; `ocr`/`describe` fold page understanding into the same call. |

The file-backed tools return plain text, so text-only model routes (including the DeepSeek adapter, whose serializer rejects image blocks) can consume images. `screenshot` is the graceful-degradation path: on a text-only route it still returns the capture metadata and saves the PNG durably through the attachment service, and `ocr: true` reads the page text in the same call.

## Configuration

| Key | Default | Meaning |
|---|---|---|
| `imageInfo` | `true` | Register `image_info`. |
| `imageOcr` | `true` | Register `image_ocr`. |
| `imageDescribe` | `true` | Register `image_describe`. |
| `screenshot` | `true` | Register `screenshot` (requires a mounted attachment store). |
| `readMaxBytes` | `20971520` | Cap on image bytes one file-backed call reads from disk. |

## Model Experience

### Tool schemas

#### What the model sees

The four tool schemas are registered with `ctx.tools` and appear in the [tool catalog](../../../docs/tool-catalog.md#deepseek-aidsh-tool-vision) like every other shipped tool; this package adds one fixed system-prompt guidance section (`tool:vision`) telling the model to prefer these tools over shell commands for image analysis.

#### Token effect

Each call contributes one bounded text envelope (plus one image block on image-capable routes for `screenshot`); OCR and description text are capped by the provider and `readMaxBytes`.

#### KV Cache effect

Append-only: new tool-result text extends the conversation prefix, so cache reuse depends on the unchanged prefix; image blocks on image-capable routes are part of the request and invalidate cache matches on byte identity.

## Known Limitations and Deferred Work

- **File addressing only** — `image_info`/`image_ocr`/`image_describe` take a `file_path`, mirroring `read_image`; screenshots are consumable through the `ocr`/`describe` flags rather than a reusable handle.
- **Screenshot needs the attachment store** — without a mounted store the tool is not registered, because capture bytes must commit durably before any reference exists.
- **No cross-frame analysis** — each call analyzes one image; multi-image comparisons are caller-side work.
