# @deepseek-ai/dsh-vision-local

English | [中文](README.zh.md)

Local provider for the vision capability seam (`ctx.vision`): in-process raster header inspection with zero runtime dependencies, plus text recognition through the tesseract.js WASM engine.

## Provider (`local`)

Registers provider id `local` with `ctx.vision`, offering `inspect` and `ocr`.

`inspect` parses PNG, JPEG, WebP, and GIF structure directly — format, dimensions, byte length, animation, color representation, bit depth, and frame count — with no image codec dependency.

`ocr` runs tesseract.js in LSTM mode, one worker per call. The engine ships no language data: with no `ocrLangPath` configured it fetches `<lang>.traineddata` from tesseract.js's remote source on first use; with a configured `ocrLangPath` it requires a local `<lang>.traineddata` file and reports itself unavailable while the file is absent.

## Configuration

| Key | Default | Meaning |
|---|---|---|
| `ocrLang` | `eng` | Default traineddata language code. |
| `ocrLangPath` | unset | Local directory holding `<lang>.traineddata`; unset selects remote-fetch mode. |

## Model Experience

Indirectly, through `dsh-tool-vision`, which renders the structural facts and recognized text this provider computes, while this provider contributes no prompt or schema itself.

#### KV Cache effect

No direct invalidation; the recognized text and facts enter the request as ordinary tool-result text.

## Known Limitations and Deferred Work

- **Per-call worker creation** — every `ocr` call creates and terminates a Tesseract worker, costing seconds of warmup; a pooled worker is deferred until call volume justifies the lifecycle complexity.
- **Remote-fetch mode needs network** — with no `ocrLangPath`, the first recognition downloads language data; offline deployments must configure a local path.
- **Header-only inspection** — `inspect` reads structure, not pixels; dominant colors and histogram analysis are deferred.
