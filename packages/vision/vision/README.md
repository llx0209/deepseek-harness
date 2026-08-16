# @deepseek-ai/dsh-vision

English | [中文](README.zh.md)

Service Definition for the computer vision capability seam (`ctx.vision`): one provider registry plus per-operation selection for inspect, ocr, describe, and screenshot.

## Service API (`ctx.vision`)

`VisionRuntime` registers providers and selects one per operation at call time.

A provider offers an operation by implementing its method; selection never considers a provider for an operation it does not implement.

Selection semantics are resolved at execution time and never depend on registration order:

- A configured id that is registered, offers the operation, and reports usable → that provider.
- A configured id not registered → `VISION_PROVIDER_CONFIGURED_MISSING`.
- A configured id registered but unusable, or lacking the operation → `VISION_PROVIDER_CONFIGURED_UNAVAILABLE`.
- No id configured, exactly one usable provider offering the operation → that provider.
- No id configured, multiple usable providers → `VISION_PROVIDER_AMBIGUOUS`.
- No id configured, no usable provider → `VISION_PROVIDER_UNAVAILABLE`.

Duplicate ids are rejected with `VISION_DUPLICATE_PROVIDER`; a provider implementing none of the four operations is rejected with `VISION_PROVIDER_NO_OPERATION`.

## Operations

- `inspect(bytes, mediaType)` — structural facts: format, dimensions, byte length, animation, color, bit depth, frame count.
- `ocr(bytes, mediaType, lang?)` — recognized text plus per-block regions and confidence.
- `describe(bytes, mediaType, prompt?)` — a natural-language description through a vision-capable LLM route.
- `screenshot(url, fullPage?, width?, height?)` — a headless-browser capture as raw raster bytes.

Requests carry raw raster bytes and results carry text or raw raster bytes, never attachment references, so the seam stays free of persistence concerns.

The subsystem reference is [docs/subsystems/vision.md](../../../docs/subsystems/vision.md); the vision capability decision and the DeepSeek text-only pain point it addresses are recorded in the [vision capability Agent Note](../../../.agents/notes/implemented/feature/2026-08-13-vision-capability-family.md).

## Model Experience

Indirectly, through `dsh-tool-vision`, which renders the structural facts, recognized text, descriptions, and capture metadata the seam's providers return, while this registry contributes no prompt or schema itself.

#### KV Cache effect

No direct invalidation; the named consumer owns any request-prefix changes.

## Known Limitations and Deferred Work

- **No observation surface** — the seam publishes no registry or call event stream; consumers observe providers through their own channels.
- **Requests are raster-only** — inspect, ocr, and describe accept PNG, JPEG, WebP, and GIF bytes only; other raster or vector formats require a new request arm.
- **No result bounds at the seam** — OCR text length and screenshot byte caps are the responsibility of consumers (`dsh-tool-vision`) and providers.
