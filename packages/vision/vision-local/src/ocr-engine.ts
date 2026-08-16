/**
 * OCR engine seam for `@deepseek-ai/dsh-vision-local`. The provider composes
 * against this interface so tests inject a scripted engine and never touch
 * tesseract.js; the shipped engine wraps the real Tesseract WASM worker.
 * @module @deepseek-ai/dsh-vision-local/ocr-engine
 */

import { createWorker } from 'tesseract.js'
import type { WorkerOptions } from 'tesseract.js'

/** One recognized text region. */
export interface OcrEngineBlock {
  readonly text: string
  readonly confidence?: number
  readonly boundingBox?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
}

/** Normalized OCR output independent of the backend's data shape. */
export interface OcrEngineResult {
  readonly text: string
  readonly confidence?: number
  readonly blocks: readonly OcrEngineBlock[]
}

/** Engine options: an optional local traineddata directory. */
export interface OcrEngineOptions {
  readonly langPath?: string
}

/** The recognition backend the provider delegates to. */
export interface OcrEngine {
  /**
   * Recognize text in one raster.
   * @param image - encoded raster bytes (PNG, JPEG, WebP, or GIF).
   * @param lang - the traineddata language code.
   * @param options - engine options such as the local lang path.
   * @returns the normalized transcript.
   */
  recognize(image: Uint8Array, lang: string, options: OcrEngineOptions): Promise<OcrEngineResult>
}

interface TesseractBlock {
  readonly text?: string
  readonly confidence?: number
  readonly bbox?: { readonly x0?: number; readonly y0?: number; readonly x1?: number; readonly y1?: number }
}

/* v8 ignore start -- the real Tesseract worker needs traineddata and a worker runtime; unit coverage injects a scripted engine */

/** Map tesseract.js region blocks to the engine's normalized shape. */
function normalizeBlocks(blocks: readonly TesseractBlock[] | undefined): OcrEngineBlock[] {
  if (blocks === undefined) return []
  return blocks
    .filter((block): block is TesseractBlock & { text: string } => block.text !== undefined && block.text !== '')
    .map((block) => {
      const boundingBox = block.bbox === undefined ? undefined : {
        x: block.bbox.x0 ?? 0,
        y: block.bbox.y0 ?? 0,
        width: Math.max(0, (block.bbox.x1 ?? 0) - (block.bbox.x0 ?? 0)),
        height: Math.max(0, (block.bbox.y1 ?? 0) - (block.bbox.y0 ?? 0)),
      }
      return {
        text: block.text,
        ...block.confidence === undefined ? {} : { confidence: block.confidence },
        ...boundingBox === undefined ? {} : { boundingBox },
      }
    })
}

/**
 * The shipped OCR engine: one Tesseract LSTM worker per call, created with the
 * requested language and optional local lang path, then terminated. Per-call
 * worker creation costs a few seconds of warmup but keeps provider lifecycle
 * free of worker-pool state.
 */
export const tesseractOcrEngine: OcrEngine = {
  async recognize(image, lang, { langPath }) {
    // Tesseract ignores no-op loggers when none is given and still emits
    // progress events; a no-op logger keeps the runtime quiet.
    const options: Partial<WorkerOptions> = { logger: () => {} }
    if (langPath !== undefined) options.langPath = langPath
    const worker = await createWorker(lang, 1, options)
    try {
      const { data } = await worker.recognize(Buffer.from(image))
      return {
        text: data.text,
        confidence: data.confidence,
        blocks: normalizeBlocks(data.blocks ?? undefined),
      }
    } finally {
      await worker.terminate()
    }
  },
}
/* v8 ignore stop */
/* v8 ignore stop */
