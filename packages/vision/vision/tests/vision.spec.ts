/**
 * Unit tests for the vision capability seam (`ctx.vision`): registration,
 * per-operation selection, execution dispatch, cancellation forwarding, and
 * effect-scoped disposal.
 */

import { describe, expect, it } from 'vitest'

import { Context } from '@deepseek-ai/cordis'
import type {
  VisionDescribeResult,
  VisionInspectResult,
  VisionOcrResult,
  VisionProvider,
  VisionScreenshotResult,
} from '@deepseek-ai/dsh-vision'
import { VisionRuntime } from '@deepseek-ai/dsh-vision'

const INSPECT: VisionInspectResult = {
  format: 'image/png', width: 1, height: 1, bytes: 68, animated: false,
}
const OCR: VisionOcrResult = { text: 'hello', confidence: 0.99, blocks: [{ text: 'hello', confidence: 0.99 }] }
const DESCRIBE: VisionDescribeResult = { description: 'a one-pixel image' }
const SCREENSHOT: VisionScreenshotResult = { bytes: new Uint8Array([1]), contentType: 'image/png', width: 800, height: 600 }

/** Mount a VisionRuntime on a fresh root context with the given config. */
async function mount(config: ConstructorParameters<typeof VisionRuntime>[1] = {}): Promise<{ ctx: Context; vision: VisionRuntime }> {
  const ctx = new Context()
  await ctx.plugin(VisionRuntime, config)
  return { ctx, vision: ctx.vision }
}

/** Build a scripted provider offering the given operations. */
function makeProvider(
  id: string,
  operations: Partial<VisionProvider>,
  available: boolean = true,
): VisionProvider {
  return { id, available: () => available, ...operations }
}

describe('VisionRuntime registration', () => {
  it('registers a provider and unregisters it via the returned disposer', async () => {
    const { vision } = await mount()
    const dispose = vision.registerProvider(makeProvider('local', { inspect: async () => INSPECT }))
    await expect(vision.inspect({ bytes: new Uint8Array(), mediaType: 'image/png' })).resolves.toEqual(INSPECT)
    dispose()
    await expect(vision.inspect({ bytes: new Uint8Array(), mediaType: 'image/png' })).rejects
      .toThrow(expect.objectContaining({ code: 'VISION_PROVIDER_UNAVAILABLE' }))
  })

  it('throws VISION_DUPLICATE_PROVIDER on a duplicate id', async () => {
    const { vision } = await mount()
    vision.registerProvider(makeProvider('local', { inspect: async () => INSPECT }))
    expect(() => vision.registerProvider(makeProvider('local', { ocr: async () => OCR })))
      .toThrow(expect.objectContaining({ code: 'VISION_DUPLICATE_PROVIDER' }))
  })

  it('rejects a provider that implements no operation', async () => {
    const { vision } = await mount()
    expect(() => vision.registerProvider(makeProvider('empty', {})))
      .toThrow(expect.objectContaining({ code: 'VISION_PROVIDER_NO_OPERATION' }))
  })
})

describe('VisionRuntime selection', () => {
  it('throws VISION_PROVIDER_CONFIGURED_MISSING for an unregistered configured id', async () => {
    const { vision } = await mount({ inspectProvider: 'ghost' })
    await expect(vision.inspect({ bytes: new Uint8Array(), mediaType: 'image/png' })).rejects
      .toThrow(expect.objectContaining({ code: 'VISION_PROVIDER_CONFIGURED_MISSING' }))
  })

  it('throws VISION_PROVIDER_CONFIGURED_UNAVAILABLE when the configured provider lacks the operation', async () => {
    const { vision } = await mount({ inspectProvider: 'ocr-only' })
    vision.registerProvider(makeProvider('ocr-only', { ocr: async () => OCR }))
    await expect(vision.inspect({ bytes: new Uint8Array(), mediaType: 'image/png' })).rejects
      .toThrow(expect.objectContaining({ code: 'VISION_PROVIDER_CONFIGURED_UNAVAILABLE' }))
  })

  it('throws VISION_PROVIDER_CONFIGURED_UNAVAILABLE when the configured provider is not usable', async () => {
    const { vision } = await mount({ inspectProvider: 'down' })
    vision.registerProvider(makeProvider('down', { inspect: async () => INSPECT }, false))
    await expect(vision.inspect({ bytes: new Uint8Array(), mediaType: 'image/png' })).rejects
      .toThrow(expect.objectContaining({ code: 'VISION_PROVIDER_CONFIGURED_UNAVAILABLE' }))
  })

  it('selects the configured provider even when other providers also offer the operation', async () => {
    const { vision } = await mount({ inspectProvider: 'pinned' })
    vision.registerProvider(makeProvider('other', { inspect: async () => INSPECT }))
    vision.registerProvider(makeProvider('pinned', { inspect: async () => ({ ...INSPECT, width: 42 }) }))
    await expect(vision.inspect({ bytes: new Uint8Array(), mediaType: 'image/png' })).resolves
      .toMatchObject({ width: 42 })
  })

  it('auto-selects the single usable provider regardless of registration order', async () => {
    const { vision } = await mount()
    vision.registerProvider(makeProvider('first', { inspect: async () => INSPECT }, false))
    vision.registerProvider(makeProvider('second', { inspect: async () => ({ ...INSPECT, width: 7 }) }))
    await expect(vision.inspect({ bytes: new Uint8Array(), mediaType: 'image/png' })).resolves
      .toMatchObject({ width: 7 })
  })

  it('throws VISION_PROVIDER_AMBIGUOUS when multiple usable providers offer the operation', async () => {
    const { vision } = await mount()
    vision.registerProvider(makeProvider('a', { inspect: async () => INSPECT }))
    vision.registerProvider(makeProvider('b', { inspect: async () => INSPECT }))
    await expect(vision.inspect({ bytes: new Uint8Array(), mediaType: 'image/png' })).rejects
      .toThrow(expect.objectContaining({ code: 'VISION_PROVIDER_AMBIGUOUS' }))
  })

  it('throws VISION_PROVIDER_UNAVAILABLE when no provider offers the operation', async () => {
    const { vision } = await mount()
    vision.registerProvider(makeProvider('ocr-only', { ocr: async () => OCR }))
    await expect(vision.inspect({ bytes: new Uint8Array(), mediaType: 'image/png' })).rejects
      .toThrow(expect.objectContaining({ code: 'VISION_PROVIDER_UNAVAILABLE' }))
  })

  it('selects only providers that implement the requested operation', async () => {
    const { vision } = await mount()
    vision.registerProvider(makeProvider('ocr-only', { ocr: async () => OCR }))
    vision.registerProvider(makeProvider('inspect-only', { inspect: async () => INSPECT }))
    await expect(vision.ocr({ bytes: new Uint8Array(), mediaType: 'image/png' })).resolves.toEqual(OCR)
    await expect(vision.inspect({ bytes: new Uint8Array(), mediaType: 'image/png' })).resolves.toEqual(INSPECT)
  })
})

describe('VisionRuntime execution', () => {
  it('forwards the abort signal to the selected provider', async () => {
    const { vision } = await mount()
    const signal = new AbortController().signal
    const received: AbortSignal[] = []
    vision.registerProvider(makeProvider('local', {
      screenshot: async (_request, signal) => {
        received.push(signal!)
        return SCREENSHOT
      },
    }))
    await vision.screenshot({ url: 'https://example.test' }, signal)
    expect(received[0]).toBe(signal)
  })

  it('dispatches every operation to its own provider', async () => {
    const { vision } = await mount()
    const calls: string[] = []
    vision.registerProvider(makeProvider('p', {
      inspect: async () => { calls.push('inspect'); return INSPECT },
      ocr: async () => { calls.push('ocr'); return OCR },
      describe: async () => { calls.push('describe'); return DESCRIBE },
      screenshot: async () => { calls.push('screenshot'); return SCREENSHOT },
    }))
    await vision.inspect({ bytes: new Uint8Array(), mediaType: 'image/png' })
    await vision.ocr({ bytes: new Uint8Array(), mediaType: 'image/png' })
    await vision.describe({ bytes: new Uint8Array(), mediaType: 'image/png' })
    await vision.screenshot({ url: 'https://example.test' })
    expect(calls).toEqual(['inspect', 'ocr', 'describe', 'screenshot'])
  })
})

describe('VisionRuntime disposal', () => {
  it('withdraws a provider registered inside a fiber when the fiber disposes', async () => {
    const { ctx, vision } = await mount()
    const fiber = await ctx.plugin(Object.assign(
      (inner: Context) => {
        inner.vision.registerProvider(makeProvider('scoped', { inspect: async () => INSPECT }))
      },
      { inject: ['vision'] },
    ))
    await expect(vision.inspect({ bytes: new Uint8Array(), mediaType: 'image/png' })).resolves.toEqual(INSPECT)
    await fiber.dispose()
    await expect(vision.inspect({ bytes: new Uint8Array(), mediaType: 'image/png' })).rejects
      .toThrow(expect.objectContaining({ code: 'VISION_PROVIDER_UNAVAILABLE' }))
  })
})
