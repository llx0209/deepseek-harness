# Agent Note: Vision capability family

Status: implemented

English | [中文](2026-08-13-vision-capability-family.zh.md)

## Problem

The harness could not consume images on its flagship route: `dsh-llm-deepseek` rejects image content blocks (`UNSUPPORTED_CONTENT`), `read_image` refuses to run unless the exact routed model declares image input, and no shipped tool could turn an image into text. A screenshot, scanned document, or UI mockup was a dead end unless the user switched to a vision-capable model. There was no OCR, no local image analysis, and no way to capture a rendered page.

## Decision

A new `vision` capability family ships under `packages/vision/` with the standard seam split. `dsh-vision` is the Service Definition: one provider registry plus per-operation selection for inspect, ocr, describe, and screenshot, mirroring the web seam's configured-or-single-usable selection and open `VisionError` codes. `dsh-vision-local` parses PNG/JPEG/WebP/GIF headers in-process with zero runtime dependencies and runs tesseract.js for OCR, with the language data (remote-fetch mode or a configured `ocrLangPath`) as its availability gate. `dsh-vision-llm` saves the image through the attachment service, frames a user message with a steering prompt and an image block, streams the configured vision route, and returns the assembled text. `dsh-vision-browser` captures pages through a cached headless Playwright Chromium and reports itself unavailable while the browser executable is missing.

`dsh-tool-vision` is the Consumer. `image_info`, `image_ocr`, and `image_describe` return plain text and run on any model route, so the text-only DeepSeek adapter can consume images. `screenshot` is the graceful-degradation path: it always returns capture metadata and commits the PNG through the attachment service, emits the image block only when the calling route declares image input, and accepts `ocr`/`describe` flags so a text-only route reads the page text in the same call.

## Alternatives considered

Extending `read_image` with OCR/caption flags instead of a new family would have kept one tool, but image analysis is a multi-provider capability with its own selection and error vocabulary, and the text-only route still needed tools that never emit image blocks. Attaching raw bytes to `ImageBlock` instead of a durable reference would have let `describe` skip the attachment service, but the model-visible vocabulary is reference-based and the durable commit is what keeps the session log reconstructable. A screenshot handle addressable by `attachment_id` from the other tools was rejected because the attachment seam has no by-id lookup; the `ocr`/`describe` flags fold the same workflow into one call instead.

## Consequences

The seam stays persistence-free: requests carry raw raster bytes and results carry text or raster bytes, never attachment references; the tool layer and the LLM describe provider own the attachment commit. The text-first tools remove the hard failure `read_image` poses on text-only routes and give any model a path from an image file to analyzable text. OCR language data and browser binaries remain deployment-owned, so a bare composition loads with OCR in remote-fetch mode and screenshot unavailable until a browser exists. The generated catalogs (cordis surface, tool catalog, module graph, capability seams, config catalog) and the bilingual pairs cover the new family, and the keyless tests exercise the seam, providers, tools, and Loader composition without real OCR data, a browser, or a model key.
