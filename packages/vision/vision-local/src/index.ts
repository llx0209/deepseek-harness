/**
 * `@deepseek-ai/dsh-vision-local`: registers a provider with `ctx.vision` that
 * inspects raster headers in-process (zero dependencies) and recognizes text
 * through the tesseract.js WASM engine. A function/namespace plugin (NOT a
 * default-export service): it registers INTO the seam's provider registry.
 * @module @deepseek-ai/dsh-vision-local
 */

import type { Context } from '@deepseek-ai/cordis'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import z from '@deepseek-ai/schemastery'
import type {
  VisionInspectRequest,
  VisionInspectResult,
  VisionOcrRequest,
  VisionOcrResult,
  VisionProvider,
} from '@deepseek-ai/dsh-vision'
import { VisionError } from '@deepseek-ai/dsh-vision'
import { parseImageInfo } from './image-info.ts'
import type { OcrEngine } from './ocr-engine.ts'
import { tesseractOcrEngine } from './ocr-engine.ts'

export { parseImageInfo } from './image-info.ts'
export type { ParsedImageInfo } from './image-info.ts'
export { tesseractOcrEngine } from './ocr-engine.ts'
export type { OcrEngine, OcrEngineBlock, OcrEngineOptions, OcrEngineResult } from './ocr-engine.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'vision-local'

/** The vision seam this provider registers into. */
export const inject = ['vision']

/** Plugin config: the OCR language and optional local traineddata directory. */
export interface Config {
  /** Default traineddata language code passed to the OCR engine. */
  ocrLang?: string
  /**
   * Local directory containing `<lang>.traineddata`. When unset the engine
   * fetches language data from its default remote source at first use; when
   * set, the provider is usable only while the data file exists.
   */
  ocrLangPath?: string
}

export const Config: z<Config> = z.object({
  ocrLang: z.string().default('eng'),
  ocrLangPath: z.string(),
})

/** Complete config after schemastery applies every field default. */
export type ResolvedVisionLocalConfig = {
  ocrLang: string
  ocrLangPath?: string
}

/** The default language code must be non-blank. */
function assertOcrLang(value: string): void {
  if (value.trim().length === 0) {
    throw new Error('vision-local: ocrLang must be a non-empty language code')
  }
}

/**
 * Create the local vision provider. Exported separately from the plugin so
 * tests can inject a scripted OCR engine.
 * @param config - resolved plugin config.
 * @param engine - the OCR backend; defaults to the real tesseract.js engine.
 * @returns the provider registered by `apply`.
 */
export function createVisionLocalProvider(
  config: ResolvedVisionLocalConfig,
  engine: OcrEngine = tesseractOcrEngine,
): VisionProvider {
  const trainedDataPath = config.ocrLangPath === undefined
    ? undefined
    : join(config.ocrLangPath, `${config.ocrLang}.traineddata`)
  return {
    id: 'local',
    // The cheap local check: inspect is always ready, and ocr is ready when no
    // local lang path is configured (remote fetch mode) or when the traineddata
    // file exists. Never performs network or heavy work.
    available() {
      return trainedDataPath === undefined || existsSync(trainedDataPath)
    },
    // oxlint-disable-next-line typescript/require-await -- the provider contract is async; inspection itself is synchronous header parsing
    async inspect(request: VisionInspectRequest, signal?: AbortSignal): Promise<VisionInspectResult> {
      signal?.throwIfAborted()
      const parsed = parseImageInfo(request.bytes)
      if (parsed.format !== request.mediaType) {
        throw new VisionError(
          `declared media type ${request.mediaType} does not match the image bytes (${parsed.format})`,
          'VISION_IMAGE_TYPE_MISMATCH',
        )
      }
      return {
        format: parsed.format,
        width: parsed.width,
        height: parsed.height,
        bytes: request.bytes.byteLength,
        animated: parsed.animated,
        /* v8 ignore next -- every shipped parser populates color; the optional field is contract-defensive */
        ...parsed.color === undefined ? {} : { color: parsed.color },
        ...parsed.bitDepth === undefined ? {} : { bitDepth: parsed.bitDepth },
        ...parsed.frames === undefined ? {} : { frames: parsed.frames },
      }
    },
    async ocr(request: VisionOcrRequest, signal?: AbortSignal): Promise<VisionOcrResult> {
      signal?.throwIfAborted()
      if (request.bytes.byteLength === 0) {
        throw new VisionError('image is empty', 'VISION_IMAGE_EMPTY')
      }
      const lang = request.lang ?? config.ocrLang
      if (lang.trim().length === 0) {
        throw new VisionError('OCR language must be a non-empty language code', 'VISION_OCR_LANG_INVALID')
      }
      if (trainedDataPath !== undefined && !existsSync(trainedDataPath)) {
        throw new VisionError(
          `OCR language data for "${lang}" is missing at ${trainedDataPath}; configure a valid ocrLangPath or remove it to use the remote source`,
          'VISION_OCR_DATA_UNAVAILABLE',
        )
      }
      const result = await engine.recognize(request.bytes, lang, {
        ...config.ocrLangPath === undefined ? {} : { langPath: config.ocrLangPath },
      })
      return {
        text: result.text,
        ...result.confidence === undefined ? {} : { confidence: result.confidence },
        blocks: result.blocks,
      }
    },
  }
}

/**
 * Register the local vision provider with the seam.
 * @param ctx - the plugin context; must carry the `vision` service.
 * @param config - plugin config; schemastery has filled every defaulted field.
 */
export function apply(ctx: Context, config: Config): void {
  assertOcrLang((config as ResolvedVisionLocalConfig).ocrLang)
  ctx.vision.registerProvider(createVisionLocalProvider(config as ResolvedVisionLocalConfig))
}

/** Local provider id, for consumers that pin the provider in seam config. */
export const LOCAL_VISION_PROVIDER_ID = 'local'
