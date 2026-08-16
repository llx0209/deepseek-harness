/**
 * The model-facing `image_ocr` tool: resolves a PNG/JPEG/WebP/GIF file and
 * returns its recognized text as plain text, so any model route — including
 * text-only DeepSeek — can read text out of images.
 * @module @deepseek-ai/dsh-tool-vision/ocr
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { GenericCallView } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-vision'
import { readImageSource } from './image-source.ts'

/** The canonical outcome declared by the `image_ocr` output schema. */
export interface ImageOcrValue {
  path: string
  lang?: string
  confidence?: number
  text: string
}

/**
 * Format the recognized text as the model-facing envelope.
 * @param value - the canonical image-ocr outcome.
 * @returns the text envelope; optional fields render only when present.
 */
export function formatImageOcrOutput(value: ImageOcrValue): string {
  return `<path>${value.path}</path>
${value.lang === undefined ? '' : `<lang>${value.lang}</lang>`}
${value.confidence === undefined ? '' : `<confidence>${value.confidence}</confidence>`}
<text>
${value.text}
</text>`.trimEnd()
}

/**
 * Register the `image_ocr` tool into the given context.
 * @param ctx - the registration scope; execution uses its `fs` and `vision` services.
 * @param readMaxBytes - inclusive byte cap on one read image.
 */
export function applyImageOcrTool(ctx: Context, readMaxBytes: number): void {
  ctx.tools.register(defineTool({
    name: 'image_ocr',
    description: 'Recognize text in a PNG/JPEG/WebP/GIF image file and return it as plain text with confidence. Works on any model route, including text-only models.',
    parameters: {
      file_path: { type: 'string', required: true, description: 'Path to the image file, resolved by the filesystem backend.' },
      lang: { type: 'string', description: 'Traineddata language code override (for example eng, chi_sim); defaults to the deployment-configured language.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          lang: { type: 'string' },
          confidence: { type: 'number' },
          text: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: formatImageOcrOutput(value) }],
    },
    // Read-only: concurrent recognitions of the same file cannot conflict.
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const { mediaType, bytes, displayPath } = await readImageSource(ctx, exec, args.file_path, readMaxBytes)
      const result = await ctx.vision.ocr({
        bytes,
        mediaType,
        ...args.lang === undefined ? {} : { lang: args.lang },
      }, exec.signal)
      return {
        path: displayPath,
        ...args.lang === undefined ? {} : { lang: args.lang },
        ...result.confidence === undefined ? {} : { confidence: result.confidence },
        text: result.text,
      }
    },
    // Pure display: a generic card in the read family with a follow-along
    // location on the image file.
    presentCall(args): GenericCallView {
      return {
        card: 'generic',
        title: `OCR image ${args.file_path}`,
        kind: 'read',
        locations: [{ path: args.file_path }],
      }
    },
  }))
}
