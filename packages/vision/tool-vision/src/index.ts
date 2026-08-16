/**
 * Model-facing image_info, image_ocr, image_describe, and screenshot tools
 * over `ctx.vision`. This package owns schemas, validation, prompt guidance,
 * limits, and presentation, never concrete providers. The file-backed tools
 * resolve images through `ctx.fs`; screenshot additionally requires a mounted
 * attachment store and emits an image block only when the calling route
 * declares image input, so text-only routes keep working.
 * @module @deepseek-ai/dsh-tool-vision
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-vision'
import { applyImageInfoTool } from './info.ts'
import { applyImageOcrTool } from './ocr.ts'
import { applyImageDescribeTool } from './describe.ts'
import { applyScreenshotTool } from './screenshot.ts'

export { formatImageDescribeOutput, applyImageDescribeTool } from './describe.ts'
export type { ImageDescribeValue } from './describe.ts'
export { formatImageInfoOutput, applyImageInfoTool } from './info.ts'
export type { ImageInfoValue } from './info.ts'
export { imageMediaTypeForPath, readImageSource } from './image-source.ts'
export type { ImageSource } from './image-source.ts'
export { isImageCapableRoute } from './image-route.ts'
export { formatImageOcrOutput, applyImageOcrTool } from './ocr.ts'
export type { ImageOcrValue } from './ocr.ts'
export { formatScreenshotOutput, screenshotRefFromValue, applyScreenshotTool } from './screenshot.ts'
export type { ScreenshotImageValue, ScreenshotValue } from './screenshot.ts'

/** Default cap on image bytes read from disk by the file-backed tools. */
export const DEFAULT_IMAGE_READ_MAX_BYTES = 20 * 1024 * 1024

/** Cordis plugin name used by loader diagnostics. */
export const name = 'tool-vision'

/** Services required by the vision tool suite. */
export const inject = ['tools', 'vision', 'fs', 'systemPrompt']

/** Plugin config: which vision tools to register and the read byte cap. */
export interface Config {
  /** Register `image_info`. Defaults to true. */
  imageInfo?: boolean
  /** Register `image_ocr`. Defaults to true. */
  imageOcr?: boolean
  /** Register `image_describe`. Defaults to true. */
  imageDescribe?: boolean
  /** Register `screenshot` (requires a mounted attachment store). Defaults to true. */
  screenshot?: boolean
  /** Cap on image bytes one file-backed call reads from disk. Defaults to 20 MiB. */
  readMaxBytes?: number
}

export const Config: z<Config> = z.object({
  imageInfo: z.boolean().default(true),
  imageOcr: z.boolean().default(true),
  imageDescribe: z.boolean().default(true),
  screenshot: z.boolean().default(true),
  readMaxBytes: z.number().default(DEFAULT_IMAGE_READ_MAX_BYTES),
})

/** Complete config after schemastery applies every field default. */
type ResolvedConfig = Required<Config>

/** The read byte cap must be a positive integer. */
function assertPositiveInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`tool-vision: ${name} must be a positive integer`)
  }
}

/**
 * Register the enabled vision tools plus the vision tool guidance section.
 * The `screenshot` tool registers only while an attachment store is mounted;
 * the image tools always register because their outputs are plain text.
 * @param ctx - the plugin context; must carry the `tools`, `vision`, `fs`, and
 *   `systemPrompt` services.
 * @param config - plugin config; schemastery has filled every defaulted field.
 */
export function apply(ctx: Context, config: Config): void {
  // schemastery (Config) has already filled every defaulted field.
  const resolved = config as ResolvedConfig
  assertPositiveInteger('readMaxBytes', resolved.readMaxBytes)
  ctx.systemPrompt.section({
    name: 'tool:vision',
    order: 200,
    text: 'Use image_info, image_ocr, and image_describe — not shell commands — to analyze image files; they return plain text and work on any model route. Use screenshot to inspect a rendered web page; on text-only model routes pass ocr: true to read the page text in the same call.',
  })
  if (resolved.imageInfo) applyImageInfoTool(ctx, resolved.readMaxBytes)
  if (resolved.imageOcr) applyImageOcrTool(ctx, resolved.readMaxBytes)
  if (resolved.imageDescribe) applyImageDescribeTool(ctx, resolved.readMaxBytes)
  // screenshot is composition-conditional: without a mounted attachment store
  // the deployment cannot durably commit capture bytes, so the tool never
  // registers; the execute body keeps a defensive re-check for direct callers.
  if (resolved.screenshot) {
    ctx.inject(['attachments'], (imageCtx) => {
      applyScreenshotTool(imageCtx)
    })
  }
}
