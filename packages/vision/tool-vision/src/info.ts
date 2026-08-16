/**
 * The model-facing `image_info` tool: resolves a PNG/JPEG/WebP/GIF file and
 * returns its structural facts as plain text, so any model route — including
 * text-only DeepSeek — can consume image metadata.
 * @module @deepseek-ai/dsh-tool-vision/info
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ImageMediaType } from '@deepseek-ai/dsh-attachment'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { GenericCallView } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-vision'
import { readImageSource } from './image-source.ts'

/** The canonical outcome declared by the `image_info` output schema. */
export interface ImageInfoValue {
  path: string
  format: ImageMediaType
  width: number
  height: number
  bytes: number
  animated: boolean
  color?: string
  bitDepth?: number
  frames?: number
}

/**
 * Format the structural facts as the model-facing envelope.
 * @param value - the canonical image-info outcome.
 * @returns the text envelope; optional fields render only when present.
 */
export function formatImageInfoOutput(value: ImageInfoValue): string {
  return `<path>${value.path}</path>
<format>${value.format}</format>
<size>${value.width}x${value.height} px</size>
<bytes>${value.bytes}</bytes>
<animated>${value.animated}</animated>
${value.color === undefined ? '' : `<color>${value.color}</color>`}
${value.bitDepth === undefined ? '' : `<bit-depth>${value.bitDepth}</bit-depth>`}
${value.frames === undefined ? '' : `<frames>${value.frames}</frames>`}`.trimEnd()
}

/**
 * Register the `image_info` tool into the given context.
 * @param ctx - the registration scope; execution uses its `fs` and `vision` services.
 * @param readMaxBytes - inclusive byte cap on one read image.
 */
export function applyImageInfoTool(ctx: Context, readMaxBytes: number): void {
  ctx.tools.register(defineTool({
    name: 'image_info',
    description: 'Analyze a PNG/JPEG/WebP/GIF image file and return its structural facts: format, dimensions, byte size, animation, color, bit depth, and frame count.',
    parameters: {
      file_path: { type: 'string', required: true, description: 'Path to the image file, resolved by the filesystem backend.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          format: { type: 'string', enum: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'], required: true },
          width: { type: 'integer', required: true },
          height: { type: 'integer', required: true },
          bytes: { type: 'integer', required: true },
          animated: { type: 'boolean', required: true },
          color: { type: 'string' },
          bitDepth: { type: 'integer' },
          frames: { type: 'integer' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: formatImageInfoOutput(value) }],
    },
    // Read-only: concurrent inspections of the same file cannot conflict.
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const { mediaType, bytes, displayPath } = await readImageSource(ctx, exec, args.file_path, readMaxBytes)
      const result = await ctx.vision.inspect({ bytes, mediaType }, exec.signal)
      return {
        path: displayPath,
        format: result.format,
        width: result.width,
        height: result.height,
        bytes: result.bytes,
        animated: result.animated,
        ...result.color === undefined ? {} : { color: result.color },
        ...result.bitDepth === undefined ? {} : { bitDepth: result.bitDepth },
        ...result.frames === undefined ? {} : { frames: result.frames },
      }
    },
    // Pure display: a generic card in the read family with a follow-along
    // location on the image file.
    presentCall(args): GenericCallView {
      return {
        card: 'generic',
        title: `Analyze image ${args.file_path}`,
        kind: 'read',
        locations: [{ path: args.file_path }],
      }
    },
  }))
}
