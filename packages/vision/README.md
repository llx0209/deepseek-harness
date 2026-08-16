# vision/ — computer vision capability family

English | [中文](README.zh.md)

This family provides provider-neutral computer vision operations — image inspection, OCR, description, and page screenshots — plus the model-facing tools that consume them. The tools return text first, so text-only model routes (including the DeepSeek adapter, whose serializer rejects image blocks) can consume images.

| Package | Role | ctx key |
|---|---|---|
| [`vision/`](vision/README.md) | Defines vision provider registration, per-operation selection, and shared errors | `ctx.vision` |
| [`vision-local/`](vision-local/README.md) | Inspects raster headers in-process and recognizes text through tesseract.js | registers on `ctx.vision` |
| [`vision-llm/`](vision-llm/README.md) | Describes images through a vision-capable LLM route | registers on `ctx.vision` |
| [`vision-browser/`](vision-browser/README.md) | Captures rendered pages through headless Chromium | registers on `ctx.vision` |
| [`tool-vision/`](tool-vision/README.md) | Exposes image_info, image_ocr, image_describe, and screenshot to the model | registers on `ctx.tools` |

The subsystem reference — requests and results, per-operation provider selection, availability, and `VisionError` — is [docs/subsystems/vision.md](../../docs/subsystems/vision.md); the pain points this family addresses (the text-only DeepSeek route, the missing image-to-text bridge, the absent screenshot capability) are recorded in the [vision capability Agent Note](../../.agents/notes/implemented/feature/2026-08-13-vision-capability-family.md).
