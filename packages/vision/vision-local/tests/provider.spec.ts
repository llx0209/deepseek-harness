/**
 * Unit tests for the local vision provider: registration, availability,
 * inspect/ocr behavior with a scripted OCR engine, and error taxonomy.
 */

import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { VisionInspectResult, VisionOcrResult, VisionProvider } from '@deepseek-ai/dsh-vision'
import { VisionRuntime } from '@deepseek-ai/dsh-vision'
import { createVisionLocalProvider } from '@deepseek-ai/dsh-vision-local'
import * as VisionLocal from '@deepseek-ai/dsh-vision-local'
import type { OcrEngine, OcrEngineResult } from '@deepseek-ai/dsh-vision-local'
import { describe, expect, it, vi } from 'vitest'

/** A real 1×1 truecolor PNG. */
const PNG_1X1 = Uint8Array.from(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
))

const OCR_RESULT: OcrEngineResult = {
  text: 'recognized text',
  confidence: 0.9,
  blocks: [{ text: 'recognized text', confidence: 0.9, boundingBox: { x: 0, y: 0, width: 10, height: 5 } }],
}

function fakeEngine(): OcrEngine & { recognize: ReturnType<typeof vi.fn> } {
  return { recognize: vi.fn(async () => OCR_RESULT) }
}

async function mount(config: ConstructorParameters<typeof VisionRuntime>[1] = {}): Promise<{ ctx: Context; vision: VisionRuntime }> {
  const ctx = new Context()
  await ctx.plugin(VisionRuntime, config)
  return { ctx, vision: ctx.vision }
}

describe('createVisionLocalProvider inspect', () => {
  it('returns structural facts for a real PNG', async () => {
    const { vision } = await mount()
    vision.registerProvider(createVisionLocalProvider({ ocrLang: 'eng' }, fakeEngine()))
    const result = await vision.inspect({ bytes: PNG_1X1, mediaType: 'image/png' })
    expect(result).toMatchObject<Partial<VisionInspectResult>>({
      format: 'image/png', width: 1, height: 1, bytes: PNG_1X1.byteLength, animated: false, color: 'grayscale-alpha', bitDepth: 8,
    })
  })

  it('omits facts the format does not record', async () => {
    const { vision } = await mount()
    vision.registerProvider(createVisionLocalProvider({ ocrLang: 'eng' }, fakeEngine()))
    // A VP8X (extended) WebP canvas records no bit depth, so the field stays absent.
    const webp = Uint8Array.from([
      ...Array.from('RIFF', character => character.charCodeAt(0)),
      14, 0, 0, 0,
      ...Array.from('WEBP', character => character.charCodeAt(0)),
      ...Array.from('VP8X', character => character.charCodeAt(0)),
      10, 0, 0, 0,
      0, 0, 0, 0, 9, 0, 0, 7, 0, 0,
    ])
    const result = await vision.inspect({ bytes: webp, mediaType: 'image/webp' })
    expect(result).toMatchObject<Partial<VisionInspectResult>>({
      format: 'image/webp', width: 10, height: 8, animated: false, color: 'extended',
    })
    expect(result.bitDepth).toBeUndefined()
    expect(result.frames).toBeUndefined()
  })

  it('rejects a declared media type that does not match the bytes', async () => {
    const { vision } = await mount()
    vision.registerProvider(createVisionLocalProvider({ ocrLang: 'eng' }, fakeEngine()))
    await expect(vision.inspect({ bytes: PNG_1X1, mediaType: 'image/jpeg' })).rejects
      .toThrow(expect.objectContaining({ code: 'VISION_IMAGE_TYPE_MISMATCH' }))
  })

  it('honors the abort signal before parsing', async () => {
    const { vision } = await mount()
    vision.registerProvider(createVisionLocalProvider({ ocrLang: 'eng' }, fakeEngine()))
    const controller = new AbortController()
    controller.abort()
    await expect(vision.inspect({ bytes: PNG_1X1, mediaType: 'image/png' }, controller.signal)).rejects
      .toThrow(/aborted/)
  })

  it('propagates parser errors for unsupported bytes', async () => {
    const { vision } = await mount()
    vision.registerProvider(createVisionLocalProvider({ ocrLang: 'eng' }, fakeEngine()))
    await expect(vision.inspect({ bytes: Uint8Array.from([1, 2, 3]), mediaType: 'image/png' })).rejects
      .toThrow(expect.objectContaining({ code: 'VISION_UNSUPPORTED_IMAGE' }))
  })
})

describe('createVisionLocalProvider ocr', () => {
  it('recognizes text through the engine with the configured default language', async () => {
    const { vision } = await mount()
    const engine = fakeEngine()
    vision.registerProvider(createVisionLocalProvider({ ocrLang: 'eng' }, engine))
    const result = await vision.ocr({ bytes: PNG_1X1, mediaType: 'image/png' })
    expect(result).toEqual<VisionOcrResult>(OCR_RESULT)
    expect(engine.recognize).toHaveBeenCalledWith(PNG_1X1, 'eng', {})
  })

  it('omits confidence when the engine reports none', async () => {
    const { vision } = await mount()
    const engine = fakeEngine()
    engine.recognize.mockResolvedValueOnce({ text: 'plain', blocks: [] })
    vision.registerProvider(createVisionLocalProvider({ ocrLang: 'eng' }, engine))
    const result = await vision.ocr({ bytes: PNG_1X1, mediaType: 'image/png' })
    expect(result).toEqual<VisionOcrResult>({ text: 'plain', blocks: [] })
    expect(result.confidence).toBeUndefined()
  })

  it('passes the request language override and a configured lang path', async () => {
    const { vision } = await mount()
    const root = await mkdtemp(join(tmpdir(), 'dsh-vision-local-'))
    try {
      await mkdir(join(root, 'data'))
      await writeFile(join(root, 'data', 'eng.traineddata'), 'fixture')
      const engine = fakeEngine()
      vision.registerProvider(createVisionLocalProvider({ ocrLang: 'eng', ocrLangPath: join(root, 'data') }, engine))
      await vision.ocr({ bytes: PNG_1X1, mediaType: 'image/png', lang: 'chi_sim' })
      expect(engine.recognize).toHaveBeenCalledWith(PNG_1X1, 'chi_sim', { langPath: join(root, 'data') })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rejects empty bytes', async () => {
    const { vision } = await mount()
    vision.registerProvider(createVisionLocalProvider({ ocrLang: 'eng' }, fakeEngine()))
    await expect(vision.ocr({ bytes: new Uint8Array(), mediaType: 'image/png' })).rejects
      .toThrow(expect.objectContaining({ code: 'VISION_IMAGE_EMPTY' }))
  })

  it('rejects a blank language override', async () => {
    const { vision } = await mount()
    vision.registerProvider(createVisionLocalProvider({ ocrLang: 'eng' }, fakeEngine()))
    await expect(vision.ocr({ bytes: PNG_1X1, mediaType: 'image/png', lang: '  ' })).rejects
      .toThrow(expect.objectContaining({ code: 'VISION_OCR_LANG_INVALID' }))
  })

  it('rejects a missing traineddata file and reports itself unavailable', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-vision-local-'))
    try {
      const provider = createVisionLocalProvider({ ocrLang: 'eng', ocrLangPath: root }, fakeEngine())
      expect(provider.available()).toBe(false)
      // The seam never selects an unavailable provider; the provider-level code
      // is exercised through the direct contract for bypassing callers.
      await expect(provider.ocr!({ bytes: PNG_1X1, mediaType: 'image/png' })).rejects
        .toThrow(expect.objectContaining({ code: 'VISION_OCR_DATA_UNAVAILABLE' }))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('reports itself available when the traineddata file exists', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-vision-local-'))
    try {
      await mkdir(join(root, 'data'))
      await writeFile(join(root, 'data', 'eng.traineddata'), 'fixture')
      const provider = createVisionLocalProvider({ ocrLang: 'eng', ocrLangPath: join(root, 'data') }, fakeEngine())
      expect(provider.available()).toBe(true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('reports itself available in remote-fetch mode without a lang path', () => {
    const provider = createVisionLocalProvider({ ocrLang: 'eng' }, fakeEngine())
    expect(provider.available()).toBe(true)
  })

  it('propagates engine failures', async () => {
    const { vision } = await mount()
    const engine = fakeEngine()
    engine.recognize.mockRejectedValueOnce(new Error('engine exploded'))
    vision.registerProvider(createVisionLocalProvider({ ocrLang: 'eng' }, engine))
    await expect(vision.ocr({ bytes: PNG_1X1, mediaType: 'image/png' })).rejects.toThrow('engine exploded')
  })

  it('honors the abort signal before recognition', async () => {
    const { vision } = await mount()
    vision.registerProvider(createVisionLocalProvider({ ocrLang: 'eng' }, fakeEngine()))
    const controller = new AbortController()
    controller.abort()
    await expect(vision.ocr({ bytes: PNG_1X1, mediaType: 'image/png' }, controller.signal)).rejects
      .toThrow(/aborted/)
  })
})

describe('vision-local plugin', () => {
  it('registers the local provider with the seam and withdraws it on disposal', async () => {
    const ctx = new Context()
    await ctx.plugin(VisionRuntime)
    const fiber = await ctx.plugin(VisionLocal)
    await expect(ctx.vision.inspect({ bytes: PNG_1X1, mediaType: 'image/png' })).resolves.toMatchObject({ width: 1 })
    await fiber.dispose()
    await expect(ctx.vision.inspect({ bytes: PNG_1X1, mediaType: 'image/png' })).rejects
      .toThrow(expect.objectContaining({ code: 'VISION_PROVIDER_UNAVAILABLE' }))
  })

  it('rejects a blank default language at load', async () => {
    const ctx = new Context()
    await ctx.plugin(VisionRuntime)
    await expect(ctx.plugin(VisionLocal, { ocrLang: '  ' })).rejects.toThrow(/ocrLang must be a non-empty language code/)
  })

  it('accepts the provider id constant for seam config pinning', () => {
    const provider: VisionProvider = createVisionLocalProvider({ ocrLang: 'eng' }, fakeEngine())
    expect(provider.id).toBe(VisionLocal.LOCAL_VISION_PROVIDER_ID)
  })
})
