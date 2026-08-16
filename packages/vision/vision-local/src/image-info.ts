/**
 * Zero-dependency raster header parsing for PNG, JPEG, WebP, and GIF. The
 * parser reads only structure — magic bytes, dimension headers, and chunk or
 * block walks — so every branch is exercised with small hand-crafted fixtures
 * and no image codec is required at runtime.
 * @module @deepseek-ai/dsh-vision-local/image-info
 */

import type { ImageMediaType } from '@deepseek-ai/dsh-attachment'
import { VisionError } from '@deepseek-ai/dsh-vision'

/** Structural facts read from a raster header. */
export interface ParsedImageInfo {
  /** Format detected from the magic bytes. */
  readonly format: ImageMediaType
  /** Encoded width in pixels. */
  readonly width: number
  /** Encoded height in pixels. */
  readonly height: number
  /** True when the format records animation. */
  readonly animated: boolean
  /** Format-specific color representation. */
  readonly color?: string
  /** Bits per channel or per pixel where the format records it. */
  readonly bitDepth?: number
  /** Frame count when the format stores animation. */
  readonly frames?: number
}

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const
const JPEG_MAGIC = [0xff, 0xd8] as const
const GIF_MAGIC_A = 'GIF87a'
const GIF_MAGIC_B = 'GIF89a'

/** PNG color type byte to a neutral color representation. */
const PNG_COLOR_TYPES: Readonly<Record<number, string>> = {
  0: 'grayscale',
  2: 'truecolor',
  3: 'indexed',
  4: 'grayscale-alpha',
  6: 'truecolor-alpha',
}

function empty(): never {
  throw new VisionError('image is empty', 'VISION_IMAGE_EMPTY')
}

function truncated(what: string): never {
  throw new VisionError(`image is truncated: missing ${what}`, 'VISION_IMAGE_TRUNCATED')
}

function malformed(what: string): never {
  throw new VisionError(`image is malformed: invalid ${what}`, 'VISION_IMAGE_MALFORMED')
}

function u8(bytes: Uint8Array, offset: number, what: string): number {
  if (offset >= bytes.byteLength) truncated(what)
  // oxlint-disable-next-line typescript/no-non-null-assertion -- bounded by the check above
  return bytes[offset]!
}

function u16be(bytes: Uint8Array, offset: number, what: string): number {
  return (u8(bytes, offset, what) << 8) | u8(bytes, offset + 1, what)
}

function u16le(bytes: Uint8Array, offset: number, what: string): number {
  return u8(bytes, offset, what) | (u8(bytes, offset + 1, what) << 8)
}

function u24le(bytes: Uint8Array, offset: number, what: string): number {
  return u8(bytes, offset, what) | (u8(bytes, offset + 1, what) << 8) | (u8(bytes, offset + 2, what) << 16)
}

function u32be(bytes: Uint8Array, offset: number, what: string): number {
  return ((u8(bytes, offset, what) << 24) >>> 0) | (u8(bytes, offset + 1, what) << 16)
    | (u8(bytes, offset + 2, what) << 8) | u8(bytes, offset + 3, what)
}

function u32le(bytes: Uint8Array, offset: number, what: string): number {
  return u8(bytes, offset, what) | (u8(bytes, offset + 1, what) << 8)
    | (u8(bytes, offset + 2, what) << 16) | (u8(bytes, offset + 3, what) << 24)
}

function ascii(bytes: Uint8Array, offset: number, length: number, what: string): string {
  let out = ''
  for (let index = 0; index < length; index += 1) {
    out += String.fromCharCode(u8(bytes, offset + index, what))
  }
  return out
}

function hasMagic(bytes: Uint8Array, magic: readonly number[]): boolean {
  return magic.every((value, index) => bytes[index] === value)
}

/** Skip GIF sub-blocks from the first size byte; returns the offset after the 0 terminator. */
function skipSubBlocks(bytes: Uint8Array, offset: number, what: string): number {
  let cursor = offset
  for (;;) {
    const size = u8(bytes, cursor, what)
    if (size === 0) return cursor + 1
    cursor += 1 + size
    if (cursor > bytes.byteLength) truncated(what)
  }
}

function parsePng(bytes: Uint8Array): ParsedImageInfo {
  if (ascii(bytes, 12, 4, 'PNG chunk type') !== 'IHDR') malformed('PNG IHDR chunk')
  const width = u32be(bytes, 16, 'PNG width')
  const height = u32be(bytes, 20, 'PNG height')
  const bitDepth = u8(bytes, 24, 'PNG bit depth')
  const color = PNG_COLOR_TYPES[u8(bytes, 25, 'PNG color type')]
  if (color === undefined) malformed('PNG color type')
  const { animated, frames } = scanPngChunks(bytes)
  return {
    format: 'image/png',
    width,
    height,
    animated,
    color,
    bitDepth,
    ...(frames !== undefined ? { frames } : {}),
  }
}

/** Walk PNG chunks after IHDR, counting APNG animation-control chunks. */
function scanPngChunks(bytes: Uint8Array): { animated: boolean; frames?: number } {
  let offset = 8
  let animationControl = false
  let frameControls = 0
  while (offset + 8 <= bytes.byteLength) {
    const length = u32be(bytes, offset, 'PNG chunk length')
    const type = ascii(bytes, offset + 4, 4, 'PNG chunk type')
    const dataStart = offset + 8
    if (dataStart + length > bytes.byteLength) truncated('PNG chunk data')
    if (type === 'acTL') animationControl = true
    if (type === 'fcTL') frameControls += 1
    // Each chunk is length(4) + type(4) + data + CRC(4); skip the CRC so the
    // next iteration lands on a real chunk header, not the previous CRC.
    offset = dataStart + length + 4
    if (type === 'IEND') break
  }
  return {
    animated: animationControl,
    ...(animationControl ? { frames: frameControls + 1 } : {}),
  }
}

function parseJpeg(bytes: Uint8Array): ParsedImageInfo {
  let offset = 2
  while (offset + 1 < bytes.byteLength) {
    if (u8(bytes, offset, 'JPEG marker') !== 0xff) malformed('JPEG marker')
    const code = u8(bytes, offset + 1, 'JPEG marker code')
    if (code === 0xd9 || code === 0xda) break
    if (code === 0x01 || (code >= 0xd0 && code <= 0xd7)) {
      offset += 2
      continue
    }
    const length = u16be(bytes, offset + 2, 'JPEG segment length')
    if (length < 2) malformed('JPEG segment length')
    if (code === 0xc0 || code === 0xc1 || code === 0xc2) {
      const bitDepth = u8(bytes, offset + 4, 'JPEG precision')
      const height = u16be(bytes, offset + 5, 'JPEG height')
      const width = u16be(bytes, offset + 7, 'JPEG width')
      const components = u8(bytes, offset + 9, 'JPEG components')
      return {
        format: 'image/jpeg',
        width,
        height,
        animated: false,
        color: `${components}-channel`,
        bitDepth,
      }
    }
    offset += 2 + length
  }
  malformed('JPEG SOF marker')
}

function parseWebp(bytes: Uint8Array): ParsedImageInfo {
  if (ascii(bytes, 8, 4, 'WEBP signature') !== 'WEBP') malformed('WEBP signature')
  let offset = 12
  let animated = false
  let frames: number | undefined
  let base: Omit<ParsedImageInfo, 'animated' | 'frames'> | undefined
  while (offset + 8 <= bytes.byteLength) {
    const fourcc = ascii(bytes, offset, 4, 'WebP chunk type')
    const size = u32le(bytes, offset + 4, 'WebP chunk size')
    const data = offset + 8
    if (data + size > bytes.byteLength) truncated('WebP chunk data')
    if (fourcc === 'VP8 ' && base === undefined) {
      base = {
        format: 'image/webp',
        width: u16le(bytes, data + 6, 'VP8 width') & 0x3fff,
        height: u16le(bytes, data + 8, 'VP8 height') & 0x3fff,
        color: 'lossy',
        bitDepth: 8,
      }
    } else if (fourcc === 'VP8L' && base === undefined) {
      if (u8(bytes, data, 'VP8L signature') !== 0x2f) malformed('VP8L signature')
      const bits = u32le(bytes, data + 1, 'VP8L dimensions')
      base = {
        format: 'image/webp',
        width: (bits & 0x3fff) + 1,
        height: ((bits >> 14) & 0x3fff) + 1,
        color: 'lossless',
        bitDepth: 8,
      }
    } else if (fourcc === 'VP8X' && base === undefined) {
      const flags = u8(bytes, data, 'VP8X flags')
      animated = (flags & 0x02) !== 0
      base = {
        format: 'image/webp',
        width: u24le(bytes, data + 4, 'VP8X width') + 1,
        height: u24le(bytes, data + 7, 'VP8X height') + 1,
        color: 'extended',
      }
    } else if (fourcc === 'ANMF') {
      frames = (frames ?? 0) + 1
    }
    offset = data + size + (size % 2)
  }
  if (base === undefined) malformed('WebP image data')
  return {
    ...base,
    animated,
    ...(frames !== undefined ? { frames } : {}),
  }
}

function parseGif(bytes: Uint8Array): ParsedImageInfo {
  const width = u16le(bytes, 6, 'GIF width')
  const height = u16le(bytes, 8, 'GIF height')
  const flags = u8(bytes, 10, 'GIF flags')
  const bitDepth = ((flags >> 4) & 0x07) + 1
  let offset = 13
  if ((flags & 0x80) !== 0) {
    const tableBytes = 3 * (1 << ((flags & 0x07) + 1))
    if (offset + tableBytes > bytes.byteLength) truncated('GIF global color table')
    offset += tableBytes
  }
  let frames = 0
  let animated = false
  for (;;) {
    if (offset >= bytes.byteLength) break
    const intro = u8(bytes, offset, 'GIF block')
    if (intro === 0x3b) break
    if (intro === 0x21) {
      const label = u8(bytes, offset + 1, 'GIF extension label')
      if (label === 0xff && isNetscapeExtension(bytes, offset + 2)) animated = true
      offset = skipSubBlocks(bytes, offset + 2, 'GIF extension data')
      continue
    }
    if (intro === 0x2c) {
      frames += 1
      const descriptorFlags = u8(bytes, offset + 9, 'GIF image descriptor')
      offset += 10
      if ((descriptorFlags & 0x80) !== 0) {
        const tableBytes = 3 * (1 << ((descriptorFlags & 0x07) + 1))
        if (offset + tableBytes > bytes.byteLength) truncated('GIF local color table')
        offset += tableBytes
      }
      offset += 1
      offset = skipSubBlocks(bytes, offset, 'GIF image data')
      continue
    }
    malformed('GIF block')
  }
  return {
    format: 'image/gif',
    width,
    height,
    animated,
    color: 'indexed',
    bitDepth,
    frames,
  }
}

/** True when the sub-block stream at `offset` opens with a NETSCAPE2.0 application extension. */
function isNetscapeExtension(bytes: Uint8Array, offset: number): boolean {
  if (offset + 12 > bytes.byteLength || u8(bytes, offset, 'GIF extension size') !== 0x0b) return false
  return ascii(bytes, offset + 1, 11, 'GIF extension data') === 'NETSCAPE2.0'
}

/**
 * Parse structural facts from raster bytes. Detects the format from magic
 * bytes and throws {@link VisionError} `VISION_UNSUPPORTED_IMAGE`,
 * `VISION_IMAGE_EMPTY`, `VISION_IMAGE_TRUNCATED`, or `VISION_IMAGE_MALFORMED`
 * for bytes that are not a supported raster, empty, cut short, or structurally
 * invalid.
 * @param bytes - the complete encoded raster.
 * @returns the structural facts.
 */
export function parseImageInfo(bytes: Uint8Array): ParsedImageInfo {
  if (bytes.byteLength === 0) empty()
  if (hasMagic(bytes, PNG_MAGIC)) return parsePng(bytes)
  if (hasMagic(bytes, JPEG_MAGIC)) return parseJpeg(bytes)
  if (asciiStartsWith(bytes, GIF_MAGIC_A) || asciiStartsWith(bytes, GIF_MAGIC_B)) return parseGif(bytes)
  if (asciiStartsWith(bytes, 'RIFF')) return parseWebp(bytes)
  throw new VisionError('unsupported image format: expected PNG, JPEG, WebP, or GIF', 'VISION_UNSUPPORTED_IMAGE')
}

function asciiStartsWith(bytes: Uint8Array, prefix: string): boolean {
  if (bytes.byteLength < prefix.length) return false
  for (let index = 0; index < prefix.length; index += 1) {
    if (bytes[index] !== prefix.charCodeAt(index)) return false
  }
  return true
}
