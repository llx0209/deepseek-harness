/**
 * The model-facing `screenshot` tool: captures a rendered web page through the
 * vision seam, durably commits the PNG through the attachment service, and
 * returns a text envelope plus — only on image-capable routes — the image
 * itself. Text-only routes get the same capture with text metadata and can
 * request `ocr` or `describe` in the same call, so a DeepSeek route can read
 * a page without ever receiving an image block.
 * @module @deepseek-ai/dsh-tool-vision/screenshot
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ImageAttachmentRef, ImageMediaType } from '@deepseek-ai/dsh-attachment'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { GenericCallView } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-vision'
import { isImageCapableRoute } from './image-route.ts'

/** The schema-declared image metadata carried beside the capture envelope. */
export interface ScreenshotImageValue {
  attachmentId: string
  mediaType: ImageMediaType
  bytes: number
  width: number
  height: number
  name?: string
}

/** The canonical outcome declared by the `screenshot` output schema. */
export interface ScreenshotValue {
  url: string
  width?: number
  height?: number
  bytes: number
  mediaType: ImageMediaType
  attachmentId: string
  ocrText?: string
  description?: string
  /** Present only when the calling route declares image input. */
  image?: ScreenshotImageValue
}

/**
 * Re-brand a schema-declared image value into the durable attachment
 * reference an image block carries.
 * @param image - the schema-declared image metadata, when present.
 * @returns the branded attachment reference, or undefined.
 */
export function screenshotRefFromValue(image: ScreenshotImageValue | undefined): ImageAttachmentRef | undefined {
  if (image === undefined) return undefined
  return {
    attachmentId: AttachmentId(image.attachmentId),
    mediaType: image.mediaType,
    bytes: image.bytes,
    width: image.width,
    height: image.height,
    ...image.name === undefined ? {} : { name: image.name },
  }
}

/**
 * Format the capture as the model-facing envelope.
 * @param value - the canonical screenshot outcome.
 * @returns the text envelope; optional fields render only when present.
 */
export function formatScreenshotOutput(value: ScreenshotValue): string {
  return `<url>${value.url}</url>
${value.width === undefined || value.height === undefined ? '' : `<size>${value.width}x${value.height} px</size>`}
<bytes>${value.bytes}</bytes>
<attachment>${value.attachmentId}</attachment>
${value.ocrText === undefined ? '' : `<ocr-text>
${value.ocrText}
</ocr-text>`}
${value.description === undefined ? '' : `<description>
${value.description}
</description>`}`.trimEnd()
}

/**
 * Register the `screenshot` tool into the given context. The composing plugin
 * owns the attachments gate: `src/index.ts` calls this inside
 * `ctx.inject(['attachments'], …)` so the tool exists only while a durable
 * store is mounted.
 * @param ctx - the registration scope; execution uses its `vision` service and
 *   the optional `attachments`/`llm` services.
 */
export function applyScreenshotTool(ctx: Context): void {
  ctx.tools.register(defineTool({
    name: 'screenshot',
    description: 'Capture a rendered web page as a PNG image and return its metadata. On image-capable model routes the image itself is included; on text-only routes pass ocr: true to also read the page text in the same call.',
    parameters: {
      url: { type: 'string', required: true, description: 'http, https, or file URL of the page to capture.' },
      full_page: { type: 'boolean', description: 'Capture the whole scrollable page instead of the viewport.' },
      width: { type: 'integer', description: 'Viewport width in pixels; defaults to 1280.' },
      height: { type: 'integer', description: 'Viewport height in pixels; defaults to 800.' },
      ocr: { type: 'boolean', description: 'Also recognize the page text and include it in the result.' },
      describe: { type: 'boolean', description: 'Also describe the page through the vision provider and include the description.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          url: { type: 'string', required: true },
          width: { type: 'integer' },
          height: { type: 'integer' },
          bytes: { type: 'integer', required: true },
          mediaType: { type: 'string', enum: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'], required: true },
          attachmentId: { type: 'string', required: true },
          ocrText: { type: 'string' },
          description: { type: 'string' },
          image: {
            type: 'object',
            additionalProperties: false,
            properties: {
              attachmentId: { type: 'string', required: true },
              mediaType: { type: 'string', enum: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'], required: true },
              bytes: { type: 'integer', required: true },
              width: { type: 'integer', required: true },
              height: { type: 'integer', required: true },
              name: { type: 'string' },
            },
          },
        },
      },
      render: (_args, value): ContentBlock[] => {
        const blocks: ContentBlock[] = [{ type: 'text', text: formatScreenshotOutput(value) }]
        const image = screenshotRefFromValue(value.image)
        if (image !== undefined) blocks.push({ type: 'image', attachment: image })
        return blocks
      },
    },
    // Each capture opens its own page on the cached browser; concurrent
    // captures are isolated per page.
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      if (args.url.trim().length === 0) throw new Error('url must be a non-empty string')
      const captured = await ctx.vision.screenshot({
        url: args.url,
        ...args.full_page === undefined ? {} : { fullPage: args.full_page },
        ...args.width === undefined ? {} : { width: args.width },
        ...args.height === undefined ? {} : { height: args.height },
      }, exec.signal)
      let ocrText: string | undefined
      let description: string | undefined
      if (args.ocr === true) {
        const ocr = await ctx.vision.ocr({ bytes: captured.bytes, mediaType: captured.contentType }, exec.signal)
        ocrText = ocr.text
      }
      if (args.describe === true) {
        const describe = await ctx.vision.describe({ bytes: captured.bytes, mediaType: captured.contentType }, exec.signal)
        description = describe.description
      }
      const attachments = ctx.get('attachments')
      /* v8 ignore next -- the tool registers only while a store is mounted; the check guards direct dispatchers */
      if (attachments === undefined) {
        throw new Error('screenshot requires the attachment service to be mounted')
      }
      // Persist before returning: the image block must reference a durably
      // committed object by the time the tool/result event is appended.
      const ref = await attachments.saveImage({
        data: captured.bytes,
        mediaType: captured.contentType,
        name: 'screenshot.png',
      })
      const imageCapable = await isImageCapableRoute(ctx, exec)
      return {
        url: args.url,
        ...captured.width === undefined ? {} : { width: captured.width },
        ...captured.height === undefined ? {} : { height: captured.height },
        bytes: ref.bytes,
        mediaType: ref.mediaType,
        attachmentId: ref.attachmentId,
        ...ocrText === undefined ? {} : { ocrText },
        ...description === undefined ? {} : { description },
        ...imageCapable ? { image: ref } : {},
      }
    },
    // Pure display: a generic card showing the captured URL.
    presentCall(args): GenericCallView {
      return {
        card: 'generic',
        title: `Screenshot ${args.url}`,
        kind: 'read',
      }
    },
  }))
}
