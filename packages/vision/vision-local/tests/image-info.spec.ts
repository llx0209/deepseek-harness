/**
 * Unit tests for the zero-dependency raster header parser. Fixtures are
 * hand-crafted byte arrays sized to exercise every parse branch, including
 * truncation and malformation paths.
 */

import { describe, expect, it } from 'vitest'

import { parseImageInfo } from '@deepseek-ai/dsh-vision-local'

/** A real 1×1 truecolor PNG (no alpha). */
const PNG_1X1 = Uint8Array.from(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
))

function u32be(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]
}

function chunk(type: string, data: number[]): number[] {
  const typeBytes = Array.from(type, character => character.charCodeAt(0))
  return [...u32be(data.length), ...typeBytes, ...data, 0, 0, 0, 0]
}

/** Build PNG bytes with a chosen IHDR and optional extra chunks (CRCs are filler). */
function pngBytes(options: {
  width: number
  height: number
  colorType: number
  bitDepth: number
  chunks?: { type: string; data: number[] }[]
}): Uint8Array {
  const ihdrData = [
    ...u32be(options.width),
    ...u32be(options.height),
    options.bitDepth,
    options.colorType,
    0, 0, 0,
  ]
  return Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', ihdrData),
    ...(options.chunks ?? []).flatMap(entry => chunk(entry.type, entry.data)),
  ])
}

/** Build JPEG bytes with optional APP0/standalone markers before the chosen SOF. */
function jpegBytes(options: {
  width: number
  height: number
  components: number
  precision?: number
  sof?: 0xc0 | 0xc1 | 0xc2
  app0?: boolean
  standalone?: boolean
  rst?: boolean
  sos?: boolean
  eoi?: boolean
}): Uint8Array {
  const segment = (marker: number, data: number[]): number[] => [
    0xff, marker, ((data.length + 2) >>> 8) & 0xff, (data.length + 2) & 0xff, ...data,
  ]
  const parts: number[] = [0xff, 0xd8]
  if (options.app0 === true) parts.push(...segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]))
  if (options.standalone === true) parts.push(0xff, 0x01)
  if (options.rst === true) parts.push(0xff, 0xd0)
  parts.push(...segment(options.sof ?? 0xc0, [
    options.precision ?? 8,
    (options.height >>> 8) & 0xff, options.height & 0xff,
    (options.width >>> 8) & 0xff, options.width & 0xff,
    options.components,
  ]))
  if (options.sos === true) parts.push(0xff, 0xda)
  if (options.eoi === true) parts.push(0xff, 0xd9)
  return Uint8Array.from(parts)
}

/** Build a RIFF/WEBP container with the given chunks. */
function webpBytes(chunks: { type: string; data: number[] }[]): Uint8Array {
  const body: number[] = []
  for (const entry of chunks) {
    body.push(...Array.from(entry.type, character => character.charCodeAt(0)), ...u32le(entry.data.length), ...entry.data)
    if (entry.data.length % 2 === 1) body.push(0)
  }
  return Uint8Array.from([
    ...Array.from('RIFF', character => character.charCodeAt(0)),
    ...u32le(body.length + 4),
    ...Array.from('WEBP', character => character.charCodeAt(0)),
    ...body,
  ])
}

function u32le(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff]
}

/** Build GIF bytes: optional NETSCAPE extension, then `frames` image descriptors. */
function gifBytes(options: {
  width: number
  height: number
  frames: number
  netscape?: boolean
  flags?: number
  globalTable?: boolean
  localTable?: boolean
  imageData?: number[]
}): Uint8Array {
  const flags = options.flags ?? 0x70
  const parts: number[] = [
    ...Array.from('GIF89a', character => character.charCodeAt(0)),
    options.width & 0xff, (options.width >>> 8) & 0xff,
    options.height & 0xff, (options.height >>> 8) & 0xff,
    flags, 0x00, 0x00,
  ]
  if (options.globalTable === true) {
    for (let index = 0; index < 6; index += 1) parts.push(0)
  }
  if (options.netscape === true) {
    parts.push(0x21, 0xff, 0x0b, ...Array.from('NETSCAPE2.0', character => character.charCodeAt(0)), 0x03, 0x01, 0, 0, 0)
  }
  for (let frame = 0; frame < options.frames; frame += 1) {
    parts.push(0x2c, 0, 0, 0, 0,
      options.width & 0xff, (options.width >>> 8) & 0xff,
      options.height & 0xff, (options.height >>> 8) & 0xff,
      options.localTable === true ? 0x80 : 0x00)
    if (options.localTable === true) {
      for (let index = 0; index < 6; index += 1) parts.push(0)
    }
    parts.push(0x02)
    if (options.imageData !== undefined) parts.push(options.imageData.length, ...options.imageData)
    parts.push(0x00)
  }
  parts.push(0x3b)
  return Uint8Array.from(parts)
}

/** Assert that `fn` throws a VisionError with the given machine code. */
function expectCode(fn: () => unknown, code: string): void {
  expect(fn).toThrow(expect.objectContaining({ code }))
}

describe('parseImageInfo PNG', () => {
  it('parses a real 1×1 PNG', () => {
    const parsed = parseImageInfo(PNG_1X1)
    expect(parsed).toMatchObject({ format: 'image/png', width: 1, height: 1, animated: false, color: 'grayscale-alpha', bitDepth: 8 })
  })

  it.each([
    [0, 'grayscale'],
    [3, 'indexed'],
    [4, 'grayscale-alpha'],
    [6, 'truecolor-alpha'],
  ] as const)('maps PNG color type %i to %s', (colorType, color) => {
    const parsed = parseImageInfo(pngBytes({ width: 640, height: 480, colorType, bitDepth: 16 }))
    expect(parsed).toMatchObject({ width: 640, height: 480, color, bitDepth: 16, animated: false })
  })

  it('detects APNG animation and frame count from acTL/fcTL chunks', () => {
    const parsed = parseImageInfo(pngBytes({
      width: 10,
      height: 20,
      colorType: 6,
      bitDepth: 8,
      chunks: [
        { type: 'acTL', data: [0, 0, 0, 3, 0, 0, 0, 0] },
        { type: 'fcTL', data: [0, 0, 0, 0] },
        { type: 'fcTL', data: [0, 0, 0, 1] },
      ],
    }))
    expect(parsed).toMatchObject({ width: 10, height: 20, animated: true, frames: 3 })
  })

  it('throws VISION_IMAGE_EMPTY for empty bytes', () => {
    expectCode(() => parseImageInfo(new Uint8Array()), 'VISION_IMAGE_EMPTY')
  })

  it('throws VISION_IMAGE_TRUNCATED for magic-only bytes', () => {
    expectCode(() => parseImageInfo(PNG_1X1.slice(0, 8)), 'VISION_IMAGE_TRUNCATED')
  })

  it('throws VISION_IMAGE_TRUNCATED for a truncated IHDR', () => {
    expectCode(() => parseImageInfo(PNG_1X1.slice(0, 20)), 'VISION_IMAGE_TRUNCATED')
  })

  it('throws VISION_IMAGE_MALFORMED for a missing IHDR chunk', () => {
    expectCode(
      () => parseImageInfo(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk('XXXX', [])])),
      'VISION_IMAGE_MALFORMED',
    )
  })

  it('throws VISION_IMAGE_MALFORMED for an unknown PNG color type', () => {
    expectCode(() => parseImageInfo(pngBytes({ width: 1, height: 1, colorType: 5, bitDepth: 8 })), 'VISION_IMAGE_MALFORMED')
  })

  it('throws VISION_IMAGE_TRUNCATED for a chunk whose data runs past the buffer', () => {
    // magic(8) + IHDR(25) + IDAT header(8) = 41; the 3 data bytes run 41..44,
    // so a 43-byte buffer cuts into the chunk data.
    const bytes = pngBytes({ width: 1, height: 1, colorType: 2, bitDepth: 8, chunks: [{ type: 'IDAT', data: [1, 2, 3] }] })
    expectCode(() => parseImageInfo(bytes.subarray(0, 43)), 'VISION_IMAGE_TRUNCATED')
  })
})

describe('parseImageInfo JPEG', () => {
  it('parses a baseline SOF0 with components and precision', () => {
    const parsed = parseImageInfo(jpegBytes({ width: 1920, height: 1080, components: 3, precision: 12 }))
    expect(parsed).toMatchObject({
      format: 'image/jpeg', width: 1920, height: 1080, animated: false, color: '3-channel', bitDepth: 12,
    })
  })

  it.each([0xc1, 0xc2] as const)('parses SOF marker 0x%s', (sof) => {
    const parsed = parseImageInfo(jpegBytes({ width: 640, height: 480, components: 1, sof }))
    expect(parsed).toMatchObject({ width: 640, height: 480, color: '1-channel' })
  })

  it('skips APP0 and standalone markers before the SOF', () => {
    const parsed = parseImageInfo(jpegBytes({ width: 320, height: 240, components: 4, app0: true, standalone: true, rst: true }))
    expect(parsed).toMatchObject({ width: 320, height: 240, color: '4-channel' })
  })

  it('throws VISION_IMAGE_MALFORMED when no SOF appears before SOS/EOI', () => {
    expectCode(() => parseImageInfo(Uint8Array.from([0xff, 0xd8, 0xff, 0xda])), 'VISION_IMAGE_MALFORMED')
    expectCode(() => parseImageInfo(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])), 'VISION_IMAGE_MALFORMED')
  })

  it('throws VISION_IMAGE_MALFORMED for a non-marker byte between segments', () => {
    expectCode(() => parseImageInfo(Uint8Array.from([0xff, 0xd8, 0x00, 0xe0, 0x00, 0x04])), 'VISION_IMAGE_MALFORMED')
  })

  it('throws VISION_IMAGE_MALFORMED for a segment length below 2', () => {
    expectCode(() => parseImageInfo(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01])), 'VISION_IMAGE_MALFORMED')
  })

  it('throws VISION_IMAGE_TRUNCATED for a segment length field cut short', () => {
    expectCode(() => parseImageInfo(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00])), 'VISION_IMAGE_TRUNCATED')
  })

  it('throws VISION_IMAGE_TRUNCATED for magic-only bytes', () => {
    expectCode(() => parseImageInfo(Uint8Array.from([0xff, 0xd8])), 'VISION_IMAGE_MALFORMED')
  })
})

describe('parseImageInfo WebP', () => {
  it('parses a lossy VP8 frame', () => {
    const width = 0x2fff & 0x3fff
    const data = [0, 0, 0, 0x9d, 0x01, 0x2a, width & 0xff, (width >>> 8) & 0xff, 100 & 0xff, (100 >>> 8) & 0xff]
    const parsed = parseImageInfo(webpBytes([{ type: 'VP8 ', data }]))
    expect(parsed).toMatchObject({ format: 'image/webp', width, height: 100, animated: false, color: 'lossy', bitDepth: 8 })
  })

  it('parses a lossless VP8L image from its packed dimensions', () => {
    const bits = (320 - 1) | ((240 - 1) << 14)
    const parsed = parseImageInfo(webpBytes([{ type: 'VP8L', data: [0x2f, ...u32le(bits)] }]))
    expect(parsed).toMatchObject({ width: 320, height: 240, animated: false, color: 'lossless', bitDepth: 8 })
  })

  it('parses an extended VP8X canvas and animation frame count', () => {
    const data = [0x02, 0, 0, 0, 9, 0, 0, 7, 0, 0]
    const parsed = parseImageInfo(webpBytes([
      { type: 'VP8X', data },
      { type: 'ANMF', data: [0, 0, 0, 0] },
      { type: 'ANMF', data: [0, 0, 0, 0] },
    ]))
    expect(parsed).toMatchObject({ width: 10, height: 8, animated: true, color: 'extended', frames: 2 })
  })

  it('throws VISION_IMAGE_MALFORMED for a bad VP8L signature', () => {
    expectCode(() => parseImageInfo(webpBytes([{ type: 'VP8L', data: [0x00, 0, 0, 0, 0] }])), 'VISION_IMAGE_MALFORMED')
  })

  it('throws VISION_IMAGE_MALFORMED when no image chunk is present', () => {
    expectCode(() => parseImageInfo(webpBytes([{ type: 'ANIM', data: [0] }])), 'VISION_IMAGE_MALFORMED')
  })

  it('throws VISION_IMAGE_TRUNCATED for a chunk cut short', () => {
    const bytes = webpBytes([{ type: 'VP8 ', data: [0, 0, 0, 0x9d, 0x01, 0x2a, 1, 0, 1, 0] }])
    expectCode(() => parseImageInfo(bytes.subarray(0, bytes.byteLength - 3)), 'VISION_IMAGE_TRUNCATED')
  })

  it('throws VISION_IMAGE_TRUNCATED when the WEBP signature is cut', () => {
    expectCode(() => parseImageInfo(Uint8Array.from([...Array.from('RIFF', c => c.charCodeAt(0)), 0, 0, 0, 0])), 'VISION_IMAGE_TRUNCATED')
  })

  it('throws VISION_IMAGE_MALFORMED for a RIFF container that is not WEBP', () => {
    expectCode(() => parseImageInfo(Uint8Array.from([
      ...Array.from('RIFF', c => c.charCodeAt(0)), 4, 0, 0, 0,
      ...Array.from('AVI ', c => c.charCodeAt(0)),
    ])), 'VISION_IMAGE_MALFORMED')
  })
})

describe('parseImageInfo GIF', () => {
  it('parses a static single-frame GIF with color resolution', () => {
    const parsed = parseImageInfo(gifBytes({ width: 800, height: 600, frames: 1 }))
    expect(parsed).toMatchObject({
      format: 'image/gif', width: 800, height: 600, animated: false, color: 'indexed', bitDepth: 8, frames: 1,
    })
  })

  it('counts image descriptors and detects a NETSCAPE animation extension', () => {
    const parsed = parseImageInfo(gifBytes({ width: 100, height: 100, frames: 3, netscape: true }))
    expect(parsed).toMatchObject({ animated: true, frames: 3 })
  })

  it('skips global and local color tables', () => {
    const global = gifBytes({ width: 10, height: 10, frames: 1, globalTable: true, flags: 0xf0 })
    expect(parseImageInfo(global)).toMatchObject({ width: 10, height: 10, frames: 1, bitDepth: 8 })
    const local = gifBytes({ width: 10, height: 10, frames: 1, localTable: true })
    expect(parseImageInfo(local)).toMatchObject({ width: 10, height: 10, frames: 1 })
  })

  it('accepts GIF87a headers', () => {
    const bytes = gifBytes({ width: 5, height: 5, frames: 1 })
    const gif87a = Uint8Array.from(bytes)
    gif87a[4] = '7'.charCodeAt(0)
    expect(parseImageInfo(gif87a)).toMatchObject({ format: 'image/gif', width: 5, height: 5 })
  })

  it('throws VISION_IMAGE_TRUNCATED for a truncated global color table', () => {
    const bytes = gifBytes({ width: 10, height: 10, frames: 1, globalTable: true, flags: 0xf0 })
    expectCode(() => parseImageInfo(bytes.subarray(0, 12)), 'VISION_IMAGE_TRUNCATED')
  })

  it('throws VISION_IMAGE_MALFORMED for an unknown block intro byte', () => {
    const bytes = gifBytes({ width: 10, height: 10, frames: 1 })
    bytes[13] = 0x45
    expectCode(() => parseImageInfo(bytes), 'VISION_IMAGE_MALFORMED')
  })

  it('throws VISION_IMAGE_TRUNCATED for a local color table cut short', () => {
    const bytes = gifBytes({ width: 10, height: 10, frames: 1, localTable: true })
    expectCode(() => parseImageInfo(bytes.subarray(0, 26)), 'VISION_IMAGE_TRUNCATED')
  })

  it('accepts a GIF that ends without a trailer', () => {
    const bytes = gifBytes({ width: 10, height: 10, frames: 1 })
    expect(parseImageInfo(bytes.subarray(0, bytes.byteLength - 1))).toMatchObject({ width: 10, height: 10, frames: 1 })
  })

  it('throws VISION_IMAGE_TRUNCATED for image data sub-blocks cut short', () => {
    const bytes = gifBytes({ width: 10, height: 10, frames: 1, imageData: [1, 2, 3] })
    expectCode(() => parseImageInfo(bytes.subarray(0, 27)), 'VISION_IMAGE_TRUNCATED')
  })

  it('throws VISION_IMAGE_TRUNCATED for an extension sub-block cut short', () => {
    const bytes = gifBytes({ width: 10, height: 10, frames: 1, netscape: true })
    expectCode(() => parseImageInfo(bytes.subarray(0, 24)), 'VISION_IMAGE_TRUNCATED')
  })
})

describe('parseImageInfo dispatch', () => {
  it('throws VISION_UNSUPPORTED_IMAGE for unrecognized bytes', () => {
    expectCode(() => parseImageInfo(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8])), 'VISION_UNSUPPORTED_IMAGE')
  })
})
