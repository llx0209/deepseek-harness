/**
 * The model-facing `image_describe` tool: resolves a PNG/JPEG/WebP/GIF file
 * and returns a natural-language description as plain text, so any model
 * route can consume image understanding through a configured vision provider.
 * @module @deepseek-ai/dsh-tool-vision/describe
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { GenericCallView } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-vision'
import { readImageSource } from './image-source.ts'

/** The canonical outcome declared by the `image_describe` output schema. */
export interface ImageDescribeValue {
  path: string
  description: string
}

/**
 * Format the description as the model-facing envelope.
 * @param value - the canonical image-describe outcome.
 * @returns the text envelope.
 */
export function formatImageDescribeOutput(value: ImageDescribeValue): string {
  return `<path>${value.path}</path>
<description>
${value.description}
</description>`
}

/**
 * Register the `image_describe` tool into the given context.
 * @param ctx - the registration scope; execution uses its `fs` and `vision` services.
 * @param readMaxBytes - inclusive byte cap on one read image.
 */
export function applyImageDescribeTool(ctx: Context, readMaxBytes: number): void {
  ctx.tools.register(defineTool({
    name: 'image_describe',
    description: 'Describe a PNG/JPEG/WebP/GIF image file in natural language through the configured vision provider, and return the description as plain text.',
    parameters: {
      file_path: { type: 'string', required: true, description: 'Path to the image file, resolved by the filesystem backend.' },
      prompt: { type: 'string', description: 'Optional instruction steering what the description emphasizes.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          description: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: formatImageDescribeOutput(value) }],
    },
    // Read-only: concurrent descriptions of the same file cannot conflict.
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const { mediaType, bytes, displayPath } = await readImageSource(ctx, exec, args.file_path, readMaxBytes)
      const result = await ctx.vision.describe({
        bytes,
        mediaType,
        ...args.prompt === undefined ? {} : { prompt: args.prompt },
      }, exec.signal)
      return { path: displayPath, description: result.description }
    },
    // Pure display: a generic card in the read family with a follow-along
    // location on the image file.
    presentCall(args): GenericCallView {
      return {
        card: 'generic',
        title: `Describe image ${args.file_path}`,
        kind: 'read',
        locations: [{ path: args.file_path }],
      }
    },
  }))
}
