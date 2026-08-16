/**
 * The vision tools over the REAL local filesystem, attachment store, and
 * vision seam: file resolution, seam dispatch, screenshot durability and
 * route-gated image emission, OCR/describe composition, and error taxonomy.
 * OCR and capture engines are scripted (nondeterministic external inputs).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { CallId, LlmAdapter, LlmRuntime } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmModelInfo, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import * as FsPolicy from '@deepseek-ai/dsh-fs-observation-policy'
import LocalAttachmentStore from '@deepseek-ai/dsh-attachment-local'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { VisionProvider } from '@deepseek-ai/dsh-vision'
import { VisionError, VisionRuntime } from '@deepseek-ai/dsh-vision'
import { createVisionLocalProvider } from '@deepseek-ai/dsh-vision-local'
import type { OcrEngine, OcrEngineResult } from '@deepseek-ai/dsh-vision-local'
import * as ToolVision from '@deepseek-ai/dsh-tool-vision'

/** A real 1×1 grayscale-alpha PNG (valid signature, IHDR, IDAT). */
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')

/** Build an animated PNG header (acTL plus two fcTL chunks) over a 1×1 IHDR. */
function animatedPngBytes(): Buffer {
  const chunk = (type: string, data: number[]): Buffer => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    return Buffer.concat([length, Buffer.from(type, 'ascii'), Buffer.from(data), Buffer.alloc(4)])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(1, 0)
  ihdr.writeUInt32BE(1, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', [...ihdr]),
    chunk('acTL', [0, 0, 0, 2, 0, 0, 0, 0]),
    chunk('fcTL', [0, 0, 0, 0]),
    chunk('fcTL', [0, 0, 0, 1]),
  ])
}

const testToolSignal = new AbortController().signal

/** Exact-route fake adapter; `stream` is unreachable in these tests. */
class CatalogAdapter extends LlmAdapter {
  constructor(private readonly models: LlmModelInfo[]) {
    super()
  }

  override listModels(_provider: string): Promise<readonly LlmModelInfo[]> {
    return Promise.resolve(this.models)
  }

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    const resolved = this.models.find(candidate => candidate.id === model)
    return Promise.resolve({
      provider,
      id: model,
      name: resolved?.name ?? model,
      ...resolved?.inputModalities === undefined ? {} : { inputModalities: [...resolved.inputModalities] },
    })
  }

  override stream(_options: GenerateOptions): AsyncIterable<StreamChunk> {
    throw new Error('vision tool tests never stream')
  }
}

function fakeOcrEngine(): OcrEngine & { recognize: ReturnType<typeof vi.fn> } {
  return {
    recognize: vi.fn(async (): Promise<OcrEngineResult> => ({
      text: 'OCR TEXT',
      confidence: 0.9,
      blocks: [{ text: 'OCR TEXT', confidence: 0.9 }],
    })),
  }
}

function scriptedScreenshotProvider(): VisionProvider {
  return {
    id: 'scripted-shot',
    available: () => true,
    async screenshot(request) {
      if (request.url.trim().length === 0 || !/^(https?|file):\/\//.test(request.url)) {
        throw new VisionError('screenshot url must be an http, https, or file URL', 'VISION_SCREENSHOT_INVALID_URL')
      }
      return {
        bytes: new Uint8Array(PNG_1X1),
        contentType: 'image/png',
        width: request.width ?? 1280,
        height: request.height ?? 800,
      }
    },
  }
}

function scriptedDescribeProvider(): VisionProvider {
  return {
    id: 'scripted-desc',
    available: () => true,
    async describe(request) {
      return { description: `DESCRIPTION of ${request.prompt ?? 'image'}` }
    },
  }
}

let dir: string
let home: string
let engine: OcrEngine & { recognize: ReturnType<typeof vi.fn> }

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'dsh-tool-vision-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-tool-vision-home-'))
  engine = fakeOcrEngine()
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

interface SetupOptions {
  attachments?: boolean
  llm?: boolean
  describeProvider?: boolean
  storeConfig?: { maxImageBytes?: number }
  config?: Parameters<typeof ToolVision.apply>[1]
}

async function setup(options: SetupOptions = {}) {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: dir })
  await ctx.plugin(FsPolicy)
  if (options.attachments !== false) {
    await ctx.plugin(LocalAttachmentStore, { dshHome: home, ...options.storeConfig })
  }
  if (options.llm !== false) {
    await ctx.plugin(LlmRuntime)
    ctx.llm.registerAdapter(['visual'], new CatalogAdapter([
      { provider: 'visual', id: 'vision-model', name: 'Vision', inputModalities: ['text', 'image'] },
      { provider: 'visual', id: 'text-model', name: 'Text', inputModalities: ['text'] },
      { provider: 'visual', id: 'legacy-model', name: 'Legacy' },
    ]))
  }
  await ctx.plugin(VisionRuntime)
  ctx.vision.registerProvider(createVisionLocalProvider({ ocrLang: 'eng' }, engine))
  ctx.vision.registerProvider(scriptedScreenshotProvider())
  if (options.describeProvider !== false) ctx.vision.registerProvider(scriptedDescribeProvider())
  await ctx.plugin(ToolVision, options.config ?? {})
  return ctx
}

/** A fake calling agent pinned to one routed provider/model. */
function agentOn(model: string | undefined, provider = 'visual'): object {
  return {
    options: {},
    session: {
      header: { cwd: dir },
      requestHeader: () => (model === undefined ? undefined : { config: { provider, model } }),
      append: () => undefined,
    },
  }
}

let callCounter = 0
function call(ctx: Context, name: string, args: unknown, agent?: object) {
  return ctx.tools.execute({
    signal: testToolSignal,
    callId: CallId(`vision-call-${++callCounter}`),
    name,
    arguments: args,
    ...agent ? { agent: agent as never } : {},
  })
}

function text(result: { content: { type: string; text?: string }[] }): string {
  return result.content.filter(block => block.type === 'text').map(block => block.text).join('')
}

describe('tool registration', () => {
  it('registers all four tools when the attachment store is mounted', async () => {
    const ctx = await setup()
    const names = ctx.tools.schemas().map(schema => schema.name)
    expect(names).toEqual(expect.arrayContaining(['image_info', 'image_ocr', 'image_describe', 'screenshot']))
  })

  it('withdraws screenshot without a mounted attachment store', async () => {
    const ctx = await setup({ attachments: false })
    const names = ctx.tools.schemas().map(schema => schema.name)
    expect(names).toContain('image_info')
    expect(names).not.toContain('screenshot')
  })

  it('honors per-tool enable config', async () => {
    const ctx = await setup({ config: { imageInfo: false, imageOcr: false, imageDescribe: false, screenshot: false } })
    expect(ctx.tools.schemas().map(schema => schema.name)).toEqual([])
  })

  it('rejects a non-positive readMaxBytes at load', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(LocalFileSystem, { cwd: dir })
    await ctx.plugin(FsPolicy)
    await ctx.plugin(VisionRuntime)
    let caught: unknown
    try {
      await ctx.plugin(ToolVision, { readMaxBytes: 0 })
    } catch (error) {
      caught = error
    }
    expect(String(caught instanceof Error ? caught.message : caught)).toContain('readMaxBytes must be a positive integer')
  })

  it('withdraws every tool when the plugin fiber disposes', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(LocalFileSystem, { cwd: dir })
    await ctx.plugin(FsPolicy)
    await ctx.plugin(LocalAttachmentStore, { dshHome: home })
    await ctx.plugin(VisionRuntime)
    ctx.vision.registerProvider(createVisionLocalProvider({ ocrLang: 'eng' }, engine))
    const fiber = await ctx.plugin(ToolVision)
    expect(ctx.tools.schemas().map(schema => schema.name)).toEqual(
      expect.arrayContaining(['image_info', 'image_ocr', 'image_describe', 'screenshot']),
    )
    await fiber.dispose()
    expect(ctx.tools.schemas().map(schema => schema.name)).toEqual([])
  })

  it('declares every tool concurrency-safe and presents read-family cards', async () => {
    const ctx = await setup()
    const info = ctx.tools.get('image_info')
    expect(info?.isConcurrencySafe?.({ file_path: 'a.png' })).toBe(true)
    expect(info?.presentCall?.({ file_path: 'a.png' })).toEqual({
      card: 'generic', title: 'Analyze image a.png', kind: 'read', locations: [{ path: 'a.png' }],
    })
    const ocr = ctx.tools.get('image_ocr')
    expect(ocr?.isConcurrencySafe?.({ file_path: 'a.png' })).toBe(true)
    expect(ocr?.presentCall?.({ file_path: 'a.png' })).toEqual({
      card: 'generic', title: 'OCR image a.png', kind: 'read', locations: [{ path: 'a.png' }],
    })
    const describe = ctx.tools.get('image_describe')
    expect(describe?.isConcurrencySafe?.({ file_path: 'a.png' })).toBe(true)
    expect(describe?.presentCall?.({ file_path: 'a.png' })).toEqual({
      card: 'generic', title: 'Describe image a.png', kind: 'read', locations: [{ path: 'a.png' }],
    })
    const screenshot = ctx.tools.get('screenshot')
    expect(screenshot?.isConcurrencySafe?.({ url: 'https://example.test' })).toBe(true)
    expect(screenshot?.presentCall?.({ url: 'https://example.test' })).toEqual({
      card: 'generic', title: 'Screenshot https://example.test', kind: 'read',
    })
  })
})

describe('image_info tool', () => {
  it('returns the structural facts of a real PNG', async () => {
    await writeFile(join(dir, 'red.png'), PNG_1X1)
    const ctx = await setup()
    const result = await call(ctx, 'image_info', { file_path: 'red.png' })
    expect(result.isError).toBe(false)
    const envelope = text(result)
    expect(envelope).toContain('<format>image/png</format>')
    expect(envelope).toContain('<size>1x1 px</size>')
    expect(envelope).toContain('<animated>false</animated>')
    expect(envelope).toContain(`<path>${join(dir, 'red.png')}</path>`)
  })

  it('rejects a non-image path extension', async () => {
    const ctx = await setup()
    const result = await call(ctx, 'image_info', { file_path: 'note.txt' })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('only PNG/JPEG/WebP/GIF paths')
  })

  it('rejects a blank path and a directory path', async () => {
    const ctx = await setup()
    const blank = await call(ctx, 'image_info', { file_path: '  ' })
    expect(blank.isError).toBe(true)
    await mkdir(join(dir, 'imgs.png'))
    const directory = await call(ctx, 'image_info', { file_path: 'imgs.png' })
    expect(directory.isError).toBe(true)
    expect(directory.error).toMatchObject({ info: { code: 'FS_NOT_REGULAR_FILE' } })
  })

  it('renders absent structural facts without optional fields', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(LocalFileSystem, { cwd: dir })
    await ctx.plugin(FsPolicy)
    await ctx.plugin(VisionRuntime)
    ctx.vision.registerProvider({
      id: 'minimal-inspect',
      available: () => true,
      async inspect() {
        return { format: 'image/png', width: 1, height: 1, bytes: 68, animated: false }
      },
    })
    await ctx.plugin(ToolVision)
    await writeFile(join(dir, 'min.png'), PNG_1X1)
    const result = await call(ctx, 'image_info', { file_path: 'min.png' })
    expect(result.isError).toBe(false)
    const envelope = text(result)
    expect(envelope).not.toContain('<color>')
    expect(envelope).not.toContain('<bit-depth>')
    expect(envelope).not.toContain('<frames>')
  })

  it('reports a missing file with the filesystem code', async () => {
    const ctx = await setup()
    const result = await call(ctx, 'image_info', { file_path: 'missing.png' })
    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { code: 'FS_NOT_FOUND' } })
  })

  it('reports frames for an animated PNG', async () => {
    await writeFile(join(dir, 'anim.png'), animatedPngBytes())
    const ctx = await setup()
    const result = await call(ctx, 'image_info', { file_path: 'anim.png' })
    expect(result.isError).toBe(false)
    expect(text(result)).toContain('<animated>true</animated>')
    expect(text(result)).toContain('<frames>3</frames>')
  })
})

describe('image_ocr tool', () => {
  it('returns the recognized text through the configured OCR provider', async () => {
    await writeFile(join(dir, 'scan.png'), PNG_1X1)
    const ctx = await setup()
    const result = await call(ctx, 'image_ocr', { file_path: 'scan.png' })
    expect(result.isError).toBe(false)
    expect(text(result)).toContain('OCR TEXT')
    expect(text(result)).toContain('<confidence>0.9</confidence>')
    expect(engine.recognize).toHaveBeenCalledWith(PNG_1X1, 'eng', {})
  })

  it('forwards a language override to the OCR provider', async () => {
    await writeFile(join(dir, 'scan.png'), PNG_1X1)
    const ctx = await setup()
    const result = await call(ctx, 'image_ocr', { file_path: 'scan.png', lang: 'chi_sim' })
    expect(result.isError).toBe(false)
    expect(text(result)).toContain('<lang>chi_sim</lang>')
    expect(engine.recognize).toHaveBeenCalledWith(PNG_1X1, 'chi_sim', {})
  })

  it('omits the confidence line when the provider reports none', async () => {
    await writeFile(join(dir, 'scan.png'), PNG_1X1)
    const ctx = await setup()
    engine.recognize.mockResolvedValueOnce({ text: 'plain', blocks: [] })
    const result = await call(ctx, 'image_ocr', { file_path: 'scan.png' })
    expect(result.isError).toBe(false)
    expect(text(result)).not.toContain('<confidence>')
  })
})

describe('image_describe tool', () => {
  it('returns the description through the configured describe provider', async () => {
    await writeFile(join(dir, 'photo.png'), PNG_1X1)
    const ctx = await setup()
    const result = await call(ctx, 'image_describe', { file_path: 'photo.png' })
    expect(result.isError).toBe(false)
    expect(text(result)).toContain('DESCRIPTION of image')
  })

  it('forwards a steering prompt', async () => {
    await writeFile(join(dir, 'photo.png'), PNG_1X1)
    const ctx = await setup()
    const result = await call(ctx, 'image_describe', { file_path: 'photo.png', prompt: 'colors only' })
    expect(text(result)).toContain('DESCRIPTION of colors only')
  })

  it('surfaces the seam error when no describe provider is registered', async () => {
    await writeFile(join(dir, 'photo.png'), PNG_1X1)
    const ctx = await setup({ describeProvider: false })
    const result = await call(ctx, 'image_describe', { file_path: 'photo.png' })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('no usable vision provider offers describe')
  })
})

describe('screenshot tool', () => {
  it('saves the capture durably and emits an image block on an image-capable route', async () => {
    const ctx = await setup()
    const result = await call(ctx, 'screenshot', { url: 'https://example.test/page' }, agentOn('vision-model'))
    expect(result.isError).toBe(false)
    expect(result.content).toHaveLength(2)
    const image = result.content[1] as { type: string; attachment: ImageAttachmentRef }
    expect(image.type).toBe('image')
    expect(image.attachment.mediaType).toBe('image/png')
    expect(image.attachment.name).toBe('screenshot.png')
    const envelope = text(result)
    expect(envelope).toContain('<url>https://example.test/page</url>')
    expect(envelope).toContain('<size>1280x800 px</size>')
    expect(envelope).toContain(`<attachment>${image.attachment.attachmentId}</attachment>`)
    const attachments = ctx.get('attachments')
    if (attachments === undefined) throw new Error('expected the attachment service')
    const stored = await attachments.readImage(image.attachment)
    expect(Buffer.from(stored.data)).toEqual(PNG_1X1)
  })

  it('emits text only on a text-only route and on an unresolvable route', async () => {
    const textOnly = await setup()
    const textResult = await call(textOnly, 'screenshot', { url: 'https://example.test/page' }, agentOn('text-model'))
    expect(textResult.isError).toBe(false)
    expect(textResult.content).toHaveLength(1)
    expect(text(textResult)).toContain('<url>https://example.test/page</url>')

    const ghost = await setup()
    const ghostResult = await call(ghost, 'screenshot', { url: 'https://example.test/page' }, agentOn('legacy-model', 'ghost'))
    expect(ghostResult.isError).toBe(false)
    expect(ghostResult.content).toHaveLength(1)

    const legacy = await setup()
    const legacyResult = await call(legacy, 'screenshot', { url: 'https://example.test/page' }, agentOn('legacy-model'))
    expect(legacyResult.isError).toBe(false)
    expect(legacyResult.content).toHaveLength(1)
  })

  it('falls back to text-only output when no agent route is pinned', async () => {
    const ctx = await setup()
    const result = await call(ctx, 'screenshot', { url: 'https://example.test/page' })
    expect(result.isError).toBe(false)
    expect(result.content).toHaveLength(1)
  })

  it('composes OCR and describe into the same call', async () => {
    const ctx = await setup()
    const result = await call(ctx, 'screenshot', {
      url: 'https://example.test/page', ocr: true, describe: true,
    }, agentOn('text-model'))
    expect(result.isError).toBe(false)
    const envelope = text(result)
    expect(envelope).toContain('<ocr-text>')
    expect(envelope).toContain('OCR TEXT')
    expect(envelope).toContain('<description>')
    expect(envelope).toContain('DESCRIPTION of image')
  })

  it('surfaces the seam error for an invalid URL', async () => {
    const ctx = await setup()
    const result = await call(ctx, 'screenshot', { url: 'ftp://example.test' }, agentOn('vision-model'))
    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { code: 'VISION_SCREENSHOT_INVALID_URL' } })
  })

  it('rejects a blank URL before dispatch', async () => {
    const ctx = await setup()
    const result = await call(ctx, 'screenshot', { url: '  ' }, agentOn('vision-model'))
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('url must be a non-empty string')
  })

  it('forwards full-page and viewport controls to the capture', async () => {
    const ctx = await setup()
    const result = await call(ctx, 'screenshot', {
      url: 'https://example.test/page', full_page: true, width: 375, height: 812,
    }, agentOn('text-model'))
    expect(result.isError).toBe(false)
    expect(text(result)).toContain('<size>375x812 px</size>')
  })

  it('renders without dimensions when the provider reports none', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(LocalFileSystem, { cwd: dir })
    await ctx.plugin(FsPolicy)
    await ctx.plugin(LocalAttachmentStore, { dshHome: home })
    await ctx.plugin(VisionRuntime)
    ctx.vision.registerProvider({
      id: 'no-dims',
      available: () => true,
      async screenshot() {
        return { bytes: new Uint8Array(PNG_1X1), contentType: 'image/png' }
      },
    })
    await ctx.plugin(ToolVision)
    const result = await call(ctx, 'screenshot', { url: 'https://example.test/page' }, agentOn('text-model'))
    expect(result.isError).toBe(false)
    expect(text(result)).not.toContain('<size>')
  })

  it('surfaces the attachment store byte bound', async () => {
    const ctx = await setup({ storeConfig: { maxImageBytes: 8 } })
    const result = await call(ctx, 'screenshot', { url: 'https://example.test/page' }, agentOn('vision-model'))
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('exceeds the configured byte limit')
  })
})

describe('formatting helpers', () => {
  it('imageMediaTypeForPath maps the four extensions case-insensitively', () => {
    expect(ToolVision.imageMediaTypeForPath('a.png')).toBe('image/png')
    expect(ToolVision.imageMediaTypeForPath('a.JPG')).toBe('image/jpeg')
    expect(ToolVision.imageMediaTypeForPath('c.webp')).toBe('image/webp')
    expect(ToolVision.imageMediaTypeForPath('d.Gif')).toBe('image/gif')
    expect(ToolVision.imageMediaTypeForPath('note.txt')).toBeUndefined()
  })

  it('formatImageInfoOutput renders only the present optional fields', () => {
    const full = ToolVision.formatImageInfoOutput({
      path: 'a.png', format: 'image/png', width: 1, height: 1, bytes: 68, animated: false,
      color: 'grayscale-alpha', bitDepth: 8, frames: 3,
    })
    expect(full).toContain('<color>grayscale-alpha</color>')
    expect(full).toContain('<bit-depth>8</bit-depth>')
    expect(full).toContain('<frames>3</frames>')
    const minimal = ToolVision.formatImageInfoOutput({
      path: 'a.png', format: 'image/png', width: 1, height: 1, bytes: 68, animated: false,
    })
    expect(minimal).not.toContain('<color>')
    expect(minimal).not.toContain('<bit-depth>')
    expect(minimal).not.toContain('<frames>')
  })

  it('formatImageOcrOutput renders only the present optional fields', () => {
    const full = ToolVision.formatImageOcrOutput({ path: 'a.png', lang: 'eng', confidence: 0.9, text: 'hi' })
    expect(full).toContain('<lang>eng</lang>')
    expect(full).toContain('<confidence>0.9</confidence>')
    const minimal = ToolVision.formatImageOcrOutput({ path: 'a.png', text: 'hi' })
    expect(minimal).not.toContain('<lang>')
    expect(minimal).not.toContain('<confidence>')
  })

  it('formatScreenshotOutput renders only the present optional fields', () => {
    const full = ToolVision.formatScreenshotOutput({
      url: 'https://example.test',
      width: 800,
      height: 600,
      bytes: 123,
      mediaType: 'image/png',
      attachmentId: 'sha256:00',
      ocrText: 'page text',
      description: 'a page',
    })
    expect(full).toContain('<size>800x600 px</size>')
    expect(full).toContain('<ocr-text>')
    expect(full).toContain('<description>')
    const minimal = ToolVision.formatScreenshotOutput({
      url: 'https://example.test',
      bytes: 123,
      mediaType: 'image/png',
      attachmentId: 'sha256:00',
    })
    expect(minimal).not.toContain('<size>')
    expect(minimal).not.toContain('<ocr-text>')
  })

  it('screenshotRefFromValue re-brands with and without a display name', () => {
    const base = { attachmentId: 'sha256:00', mediaType: 'image/png' as const, bytes: 1, width: 1, height: 1 }
    expect(ToolVision.screenshotRefFromValue(undefined)).toBeUndefined()
    expect(ToolVision.screenshotRefFromValue(base)).toEqual(base)
    expect(ToolVision.screenshotRefFromValue({ ...base, name: 'shot.png' })).toEqual({ ...base, name: 'shot.png' })
  })
})
