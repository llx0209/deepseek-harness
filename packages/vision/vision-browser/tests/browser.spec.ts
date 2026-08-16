/**
 * Unit tests for the browser screenshot provider: availability, capture
 * forwarding, browser caching and disposal, URL/viewport validation, and
 * launch-failure retry — all against a scripted browser factory.
 */

import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { ScreenshotBrowserFactory, ScreenshotCapture } from '@deepseek-ai/dsh-vision-browser'
import * as VisionBrowser from '@deepseek-ai/dsh-vision-browser'
import { VisionRuntime } from '@deepseek-ai/dsh-vision'

/** Build a scripted browser factory with call-recording mocks. */
function fakeFactory() {
  const capture = vi.fn(async (options: ScreenshotCapture) => ({
    bytes: new Uint8Array([1, 2, 3]),
    width: options.width,
    height: options.height,
  }))
  const dispose = vi.fn(async () => {})
  const create = vi.fn(async () => ({ screenshot: capture, dispose }))
  return { factory: { create } as ScreenshotBrowserFactory, capture, dispose, create }
}

async function mount(exists: (path: string) => boolean): Promise<{
  ctx: Context
  vision: VisionRuntime
  factory: ReturnType<typeof fakeFactory>
  createProvider: (
    ctx: Context,
    options?: { timeoutMs?: number; executablePath?: string },
  ) => ReturnType<typeof VisionBrowser.createVisionBrowserProvider>
}> {
  const ctx = new Context()
  await ctx.plugin(VisionRuntime)
  const factory = fakeFactory()
  const createProvider = (child: Context, options?: { timeoutMs?: number; executablePath?: string }) =>
    VisionBrowser.createVisionBrowserProvider(child, { timeoutMs: 30_000, ...options }, factory.factory, exists)
  ctx.vision.registerProvider(createProvider(ctx))
  return { ctx, vision: ctx.vision, factory, createProvider }
}

describe('vision-browser availability', () => {
  it('reports available only while the browser executable exists', () => {
    const ctx = new Context()
    const provider = VisionBrowser.createVisionBrowserProvider(
      ctx,
      { timeoutMs: 30_000, executablePath: 'C:\\browser\\chrome.exe' },
      fakeFactory().factory,
      () => true,
    )
    expect(provider.available()).toBe(true)
    const missing = VisionBrowser.createVisionBrowserProvider(
      new Context(),
      { timeoutMs: 30_000, executablePath: 'C:\\missing\\chrome.exe' },
      fakeFactory().factory,
      () => false,
    )
    expect(missing.available()).toBe(false)
  })
})

describe('vision-browser screenshot', () => {
  it('captures with default viewport and reports PNG bytes', async () => {
    const { vision, factory } = await mount(() => true)
    const result = await vision.screenshot({ url: 'https://example.test' })
    expect(result).toMatchObject({
      bytes: new Uint8Array([1, 2, 3]),
      contentType: 'image/png',
      width: 1280,
      height: 800,
    })
    expect(factory.capture).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://example.test', fullPage: false, width: 1280, height: 800, timeoutMs: 30_000,
    }))
  })

  it('forwards full-page and explicit viewport controls', async () => {
    const { vision, factory } = await mount(() => true)
    await vision.screenshot({ url: 'https://example.test', fullPage: true, width: 375, height: 812 })
    expect(factory.capture).toHaveBeenCalledWith(expect.objectContaining({
      fullPage: true, width: 375, height: 812,
    }))
  })

  it('reuses one cached browser across captures', async () => {
    const { vision, factory } = await mount(() => true)
    await vision.screenshot({ url: 'https://example.test/a' })
    await vision.screenshot({ url: 'https://example.test/b' })
    expect(factory.create).toHaveBeenCalledTimes(1)
    expect(factory.capture).toHaveBeenCalledTimes(2)
  })

  it('shares one in-flight launch between concurrent captures', async () => {
    const { vision, factory } = await mount(() => true)
    const [first, second] = await Promise.all([
      vision.screenshot({ url: 'https://example.test/a' }),
      vision.screenshot({ url: 'https://example.test/b' }),
    ])
    expect(first.bytes).toEqual(new Uint8Array([1, 2, 3]))
    expect(second.bytes).toEqual(new Uint8Array([1, 2, 3]))
    expect(factory.create).toHaveBeenCalledTimes(1)
  })

  it('retries a failed browser launch on the next capture', async () => {
    const { factory, createProvider } = await mount(() => true)
    const ctx = new Context()
    await ctx.plugin(VisionRuntime)
    factory.create.mockRejectedValueOnce(new Error('launch exploded'))
    ctx.vision.registerProvider(createProvider(ctx))
    await expect(ctx.vision.screenshot({ url: 'https://example.test' })).rejects.toThrow('launch exploded')
    await expect(ctx.vision.screenshot({ url: 'https://example.test' })).resolves.toMatchObject({ width: 1280 })
    expect(factory.create).toHaveBeenCalledTimes(2)
  })

  it('rejects a blank or non-http(s)/file URL', async () => {
    const { vision } = await mount(() => true)
    await expect(vision.screenshot({ url: '  ' })).rejects
      .toThrow(expect.objectContaining({ code: 'VISION_SCREENSHOT_INVALID_URL' }))
    await expect(vision.screenshot({ url: 'ftp://example.test' })).rejects
      .toThrow(expect.objectContaining({ code: 'VISION_SCREENSHOT_INVALID_URL' }))
  })

  it('rejects non-positive or non-integer viewport dimensions', async () => {
    const { vision } = await mount(() => true)
    await expect(vision.screenshot({ url: 'https://example.test', width: 0 })).rejects
      .toThrow(expect.objectContaining({ code: 'VISION_SCREENSHOT_INVALID_VIEWPORT' }))
    await expect(vision.screenshot({ url: 'https://example.test', height: 1.5 })).rejects
      .toThrow(expect.objectContaining({ code: 'VISION_SCREENSHOT_INVALID_VIEWPORT' }))
  })

  it('forwards an explicit executable path to the factory', async () => {
    const ctx = new Context()
    await ctx.plugin(VisionRuntime)
    const factory = fakeFactory()
    ctx.vision.registerProvider(VisionBrowser.createVisionBrowserProvider(
      ctx,
      { timeoutMs: 30_000, executablePath: 'C:\\custom\\chrome.exe' },
      factory.factory,
      () => true,
    ))
    await ctx.vision.screenshot({ url: 'https://example.test' })
    expect(factory.create).toHaveBeenCalledWith({ executablePath: 'C:\\custom\\chrome.exe' })
  })

  it('honors an abort signal before launching the browser', async () => {
    const { vision, factory } = await mount(() => true)
    const controller = new AbortController()
    controller.abort()
    await expect(vision.screenshot({ url: 'https://example.test' }, controller.signal)).rejects.toThrow(/aborted/)
    expect(factory.create).not.toHaveBeenCalled()
  })
})

describe('vision-browser plugin', () => {
  it('disposes the cached browser with its fiber', async () => {
    const ctx = new Context()
    await ctx.plugin(VisionRuntime)
    const factory = fakeFactory()
    const fiber = await ctx.plugin(Object.assign(
      (inner: Context) => {
        inner.vision.registerProvider(VisionBrowser.createVisionBrowserProvider(
          inner,
          { timeoutMs: 30_000 },
          factory.factory,
          () => true,
        ))
      },
      { inject: ['vision'] },
    ))
    await ctx.vision.screenshot({ url: 'https://example.test' })
    await fiber.dispose()
    expect(factory.dispose).toHaveBeenCalledTimes(1)
    await expect(ctx.vision.screenshot({ url: 'https://example.test' })).rejects
      .toThrow(expect.objectContaining({ code: 'VISION_PROVIDER_UNAVAILABLE' }))
  })

  it('registers the provider through apply with an unavailable executable', async () => {
    const ctx = new Context()
    await ctx.plugin(VisionRuntime)
    // A nonexistent executable keeps the provider registered but unavailable,
    // so the seam rejects without launching a browser — deterministic anywhere.
    const fiber = await ctx.plugin(VisionBrowser, { executablePath: 'C:\\missing\\chrome.exe' })
    await expect(ctx.vision.screenshot({ url: 'https://example.test' })).rejects
      .toThrow(expect.objectContaining({ code: 'VISION_PROVIDER_UNAVAILABLE' }))
    await fiber.dispose()
  })

  it('rejects a non-positive timeout at load', async () => {
    const ctx = new Context()
    await ctx.plugin(VisionRuntime)
    await expect(ctx.plugin(VisionBrowser, { timeoutMs: 0 })).rejects.toThrow(/timeoutMs must be a positive integer/)
  })

  it('exposes the provider id constant for seam config pinning', () => {
    expect(VisionBrowser.BROWSER_VISION_PROVIDER_ID).toBe('browser')
  })
})
