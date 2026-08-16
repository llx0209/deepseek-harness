/**
 * Image source resolution for the vision tools: a model-supplied path becomes
 * validated raster bytes through the filesystem service, mirroring the
 * `read_image` tool's addressing contract.
 * @module @deepseek-ai/dsh-tool-vision/image-source
 */

import { extname } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { FsError } from '@deepseek-ai/dsh-fs'
import type { ImageMediaType } from '@deepseek-ai/dsh-attachment'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'

/** Extensions the vision tools accept; magic-byte validation stays with the parsing provider. */
const IMAGE_EXTENSIONS: Readonly<Record<string, ImageMediaType>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}

/**
 * Map a model-supplied path to its declared image media type by extension.
 * @param filePath - the raw `file_path` argument (not yet resolved).
 * @returns the declared media type, or undefined when the path does not claim an image.
 */
export function imageMediaTypeForPath(filePath: string): ImageMediaType | undefined {
  return IMAGE_EXTENSIONS[extname(filePath).toLowerCase()]
}

/**
 * The resolved image source for one tool call.
 */
export interface ImageSource {
  /** The declared media type derived from the path extension. */
  readonly mediaType: ImageMediaType
  /** The full encoded raster bytes, at most `maxBytes`. */
  readonly bytes: Uint8Array
  /** The backend-resolved display path. */
  readonly displayPath: string
}

/**
 * Resolve a model-supplied path to validated raster bytes. Every failure
 * mirrors the filesystem read contract: absent targets and non-regular files
 * raise {@link FsError}, and the byte cap is enforced by the filesystem seam.
 * @param ctx - the plugin context carrying the `fs` service.
 * @param exec - the current tool execution, including session cwd and cancellation.
 * @param filePath - the raw path supplied to the tool.
 * @param maxBytes - inclusive byte cap on the complete image.
 * @returns the resolved bytes and metadata.
 */
export async function readImageSource(
  ctx: Context,
  exec: ToolExecution,
  filePath: string,
  maxBytes: number,
): Promise<ImageSource> {
  if (filePath.trim().length === 0) throw new Error('file_path must be a non-empty string')
  const mediaType = imageMediaTypeForPath(filePath)
  if (mediaType === undefined) {
    throw new Error(`cannot read "${filePath}": only PNG/JPEG/WebP/GIF paths are supported`)
  }
  const cwd = exec.agent?.session.header.cwd
  const target = await ctx.fs.resolve(filePath, {
    ...cwd === undefined ? {} : { cwd },
    signal: exec.signal,
  })
  const info = await ctx.fs.stat(target, exec.signal)
  if (info === undefined) {
    ctx.emit('fs/observed', target, { kind: 'absent' }, exec)
    throw new FsError(`cannot read "${target.displayPath}": not found`, 'FS_NOT_FOUND')
  }
  if (info.type !== 'file') {
    throw new FsError(`cannot read "${target.displayPath}": not a regular file`, 'FS_NOT_REGULAR_FILE')
  }
  const bytes = await ctx.fs.readBytes(target, exec.signal, maxBytes)
  return { mediaType, bytes, displayPath: target.displayPath }
}
