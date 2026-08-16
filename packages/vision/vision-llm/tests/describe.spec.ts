/**
 * Unit tests for the LLM describe provider: route framing, attachment
 * durability, streaming assembly, finish-reason failures, and availability.
 */

import { describe, expect, it } from 'vitest'

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import LocalAttachmentStore from '@deepseek-ai/dsh-attachment-local'
import LlmRuntime, { CallId, LlmAdapter } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { VisionDescribeResult } from '@deepseek-ai/dsh-vision'
import { VisionRuntime } from '@deepseek-ai/dsh-vision'
import * as VisionLlm from '@deepseek-ai/dsh-vision-llm'
import type { ResolvedVisionLlmConfig } from '@deepseek-ai/dsh-vision-llm'

/** A real 1×1 truecolor PNG. */
const PNG_1X1 = Uint8Array.from(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
))

const TEXT_SCRIPT: readonly StreamChunk[] = [
  { type: 'block-start', index: 0, blockType: 'text' },
  { type: 'text-delta', index: 0, text: 'A red square' },
  { type: 'block-end', index: 0, block: { type: 'text', text: 'A red square' } },
  { type: 'finish', reason: { kind: 'stop' } },
]

class RecordingAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []

  constructor(private readonly script: readonly StreamChunk[]) {
    super()
  }

  override async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    yield * this.script
  }
}

const CONFIG: ResolvedVisionLlmConfig = {
  provider: 'vision-route',
  model: 'vision-model',
  prompt: 'default prompt',
  maxTokens: 100,
  timeoutMs: 5_000,
}

async function mount(script: readonly StreamChunk[] = TEXT_SCRIPT, config: ResolvedVisionLlmConfig = CONFIG): Promise<{
  ctx: Context
  vision: VisionRuntime
  adapter: RecordingAdapter
  dshHome: string
}> {
  const ctx = new Context()
  const dshHome = await mkdtemp(join(tmpdir(), 'dsh-vision-llm-'))
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(LocalAttachmentStore, { dshHome })
  await ctx.plugin(VisionRuntime)
  const adapter = new RecordingAdapter(script)
  ctx.llm.registerAdapter(['vision-route'], adapter)
  await ctx.plugin(VisionLlm, config)
  return { ctx, vision: ctx.vision, adapter, dshHome }
}

describe('vision-llm describe', () => {
  it('streams a description and saves the image durably before the request', async () => {
    const { vision, adapter, dshHome } = await mount()
    try {
      const result = await vision.describe({ bytes: PNG_1X1, mediaType: 'image/png' })
      expect(result).toEqual<VisionDescribeResult>({ description: 'A red square' })
      const options = adapter.requests[0]!
      expect(options).toMatchObject({ provider: 'vision-route', model: 'vision-model', maxTokens: 100 })
      const text = options.messages[0]!.content[0]
      const image = options.messages[0]!.content[1] as { type: 'image'; attachment: ImageAttachmentRef }
      expect(text).toMatchObject({ type: 'text', text: 'default prompt' })
      expect(image).toMatchObject({ type: 'image' })
      const stored = await new LocalAttachmentStore(new Context(), { dshHome }).readImage(image.attachment)
      expect(stored.data).toEqual(PNG_1X1)
    } finally {
      await rm(dshHome, { recursive: true, force: true })
    }
  })

  it('uses the per-call prompt override', async () => {
    const { vision, adapter } = await mount()
    await vision.describe({ bytes: PNG_1X1, mediaType: 'image/png', prompt: 'focus on colors' })
    expect(adapter.requests[0]!.messages[0]!.content[0]).toMatchObject({ text: 'focus on colors' })
  })

  it('propagates an error finish with its machine code', async () => {
    const { vision } = await mount([
      { type: 'finish', reason: { kind: 'error', failure: { message: 'upstream exploded', code: 'UPSTREAM' } } },
    ])
    await expect(vision.describe({ bytes: PNG_1X1, mediaType: 'image/png' })).rejects
      .toMatchObject({ message: 'upstream exploded', code: 'UPSTREAM' })
  })

  it('propagates an aborted finish', async () => {
    const { vision } = await mount([
      { type: 'finish', reason: { kind: 'aborted', failure: { message: 'cancelled', code: 'ABORTED' } } },
    ])
    await expect(vision.describe({ bytes: PNG_1X1, mediaType: 'image/png' })).rejects
      .toMatchObject({ message: 'cancelled', code: 'ABORTED' })
  })

  it('rejects a max-tokens finish', async () => {
    const { vision } = await mount([
      { type: 'finish', reason: { kind: 'max-tokens' } },
    ])
    await expect(vision.describe({ bytes: PNG_1X1, mediaType: 'image/png' })).rejects.toThrow(/maxTokens/)
  })

  it('rejects a tool-calls finish', async () => {
    const { vision } = await mount([
      { type: 'finish', reason: { kind: 'tool-calls' } },
    ])
    await expect(vision.describe({ bytes: PNG_1X1, mediaType: 'image/png' })).rejects.toThrow(/tool/)
  })

  it('rejects tool-call blocks assembled under a stop finish', async () => {
    const { vision } = await mount([
      { type: 'block-start', index: 0, blockType: 'tool-call' },
      { type: 'tool-call-delta', index: 0, id: CallId('c1'), name: 'f', argumentsDelta: '{}' },
      { type: 'block-end', index: 0, block: { type: 'tool-call', id: CallId('c1'), name: 'f', arguments: '{}' } },
      { type: 'finish', reason: { kind: 'stop' } },
    ])
    await expect(vision.describe({ bytes: PNG_1X1, mediaType: 'image/png' })).rejects.toThrow(/text only/)
  })

  it('rejects an unsupported finish kind', async () => {
    const { vision } = await mount([
      { type: 'finish', reason: { kind: 'bogus' } as never },
    ])
    await expect(vision.describe({ bytes: PNG_1X1, mediaType: 'image/png' })).rejects.toThrow(/unsupported finish/)
  })

  it('rejects an empty description output', async () => {
    const { vision } = await mount([
      { type: 'finish', reason: { kind: 'stop' } },
    ])
    await expect(vision.describe({ bytes: PNG_1X1, mediaType: 'image/png' })).rejects
      .toThrow(expect.objectContaining({ code: 'VISION_DESCRIBE_EMPTY' }))
  })

  it('rejects empty image bytes', async () => {
    const { vision } = await mount()
    await expect(vision.describe({ bytes: new Uint8Array(), mediaType: 'image/png' })).rejects
      .toThrow(expect.objectContaining({ code: 'VISION_IMAGE_EMPTY' }))
  })

  it('rejects a blank per-call prompt', async () => {
    const { vision } = await mount()
    await expect(vision.describe({ bytes: PNG_1X1, mediaType: 'image/png', prompt: '  ' })).rejects
      .toThrow(expect.objectContaining({ code: 'VISION_DESCRIBE_PROMPT_INVALID' }))
  })

  it('honors an abort signal before framing the request', async () => {
    const { vision, adapter } = await mount()
    const controller = new AbortController()
    controller.abort()
    await expect(vision.describe({ bytes: PNG_1X1, mediaType: 'image/png' }, controller.signal)).rejects.toThrow(/aborted/)
    expect(adapter.requests).toHaveLength(0)
  })

  it('aborts the stream when the signal fires mid-generation', async () => {
    const ctx = new Context()
    const dshHome = await mkdtemp(join(tmpdir(), 'dsh-vision-llm-'))
    try {
      await ctx.plugin(LlmRuntime)
      await ctx.plugin(LocalAttachmentStore, { dshHome })
      await ctx.plugin(VisionRuntime)
      const controller = new AbortController()
      const adapter = new class extends LlmAdapter {
        override async * stream(_options: GenerateOptions): AsyncIterable<StreamChunk> {
          yield { type: 'block-start', index: 0, blockType: 'text' }
          controller.abort()
          yield { type: 'text-delta', index: 0, text: 'late' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        }
      }()
      ctx.llm.registerAdapter(['vision-route'], adapter)
      await ctx.plugin(VisionLlm, CONFIG)
      await expect(ctx.vision.describe({ bytes: PNG_1X1, mediaType: 'image/png' }, controller.signal)).rejects.toThrow(/aborted/)
    } finally {
      await rm(dshHome, { recursive: true, force: true })
    }
  })
})

describe('vision-llm availability', () => {
  it('reports unavailable without the llm or attachments services', async () => {
    const bare = createProvider(new Context(), CONFIG)
    expect(bare.available()).toBe(false)
    const ctx = new Context()
    await ctx.plugin(LlmRuntime)
    const withLlm = createProvider(ctx, CONFIG)
    expect(withLlm.available()).toBe(false)
  })

  it('reports unavailable until a route is configured', async () => {
    const ctx = new Context()
    const dshHome = await mkdtemp(join(tmpdir(), 'dsh-vision-llm-'))
    try {
      await ctx.plugin(LlmRuntime)
      await ctx.plugin(LocalAttachmentStore, { dshHome })
      expect(createProvider(ctx, withoutRoute(CONFIG, 'provider')).available()).toBe(false)
      expect(createProvider(ctx, withoutRoute(CONFIG, 'model')).available()).toBe(false)
      expect(createProvider(ctx, CONFIG).available()).toBe(true)
    } finally {
      await rm(dshHome, { recursive: true, force: true })
    }
  })

  it('throws VISION_DESCRIBE_UNMOUNTED for direct calls without the services', async () => {
    const provider = createProvider(new Context(), CONFIG)
    await expect(provider.describe!({ bytes: PNG_1X1, mediaType: 'image/png' })).rejects
      .toThrow(expect.objectContaining({ code: 'VISION_DESCRIBE_UNMOUNTED' }))
  })

  it('throws VISION_DESCRIBE_ROUTE_UNCONFIGURED when the route is unset at call time', async () => {
    const ctx = new Context()
    const dshHome = await mkdtemp(join(tmpdir(), 'dsh-vision-llm-'))
    try {
      await ctx.plugin(LlmRuntime)
      await ctx.plugin(LocalAttachmentStore, { dshHome })
      const provider = createProvider(ctx, withoutRoute(CONFIG, 'provider'))
      await expect(provider.describe!({ bytes: PNG_1X1, mediaType: 'image/png' })).rejects
        .toThrow(expect.objectContaining({ code: 'VISION_DESCRIBE_ROUTE_UNCONFIGURED' }))
    } finally {
      await rm(dshHome, { recursive: true, force: true })
    }
  })
})

describe('vision-llm plugin', () => {
  it('registers the provider with the seam and withdraws it on disposal', async () => {
    const ctx = new Context()
    const dshHome = await mkdtemp(join(tmpdir(), 'dsh-vision-llm-'))
    try {
      await ctx.plugin(LlmRuntime)
      await ctx.plugin(LocalAttachmentStore, { dshHome })
      await ctx.plugin(VisionRuntime)
      ctx.llm.registerAdapter(['vision-route'], new RecordingAdapter(TEXT_SCRIPT))
      const fiber = await ctx.plugin(VisionLlm, CONFIG)
      await expect(ctx.vision.describe({ bytes: PNG_1X1, mediaType: 'image/png' })).resolves
        .toMatchObject({ description: 'A red square' })
      await fiber.dispose()
      await expect(ctx.vision.describe({ bytes: PNG_1X1, mediaType: 'image/png' })).rejects
        .toThrow(expect.objectContaining({ code: 'VISION_PROVIDER_UNAVAILABLE' }))
    } finally {
      await rm(dshHome, { recursive: true, force: true })
    }
  })

  it('rejects non-positive generation caps at load', async () => {
    const ctx = new Context()
    await ctx.plugin(VisionRuntime)
    await expect(ctx.plugin(VisionLlm, { ...CONFIG, maxTokens: 0 })).rejects.toThrow(/maxTokens must be a positive integer/)
    await expect(ctx.plugin(VisionLlm, { ...CONFIG, timeoutMs: -1 })).rejects.toThrow(/timeoutMs must be a positive integer/)
  })

  it('exposes the provider id constant for seam config pinning', () => {
    expect(VisionLlm.LLM_VISION_PROVIDER_ID).toBe('llm')
  })
})

function createProvider(ctx: Context, config: ResolvedVisionLlmConfig) {
  return VisionLlm.createVisionLlmProvider(ctx, config)
}

/** Drop one required route field so availability tests can exercise an unset route. */
function withoutRoute(config: ResolvedVisionLlmConfig, key: 'provider' | 'model'): ResolvedVisionLlmConfig {
  if (key === 'provider') {
    const { provider: _removed, ...rest } = config
    return rest
  }
  const { model: _removed, ...rest } = config
  return rest
}
