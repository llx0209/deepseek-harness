/**
 * `@deepseek-ai/dsh-vision-browser`: registers a provider with `ctx.vision`
 * that captures rendered pages through a headless browser (Playwright
 * Chromium). A function/namespace plugin (NOT a default-export service): it
 * registers INTO the seam's provider registry.
 * @module @deepseek-ai/dsh-vision-browser
 */

import type { Context } from '@deepseek-ai/cordis'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import z from '@deepseek-ai/schemastery'
import type {
  VisionProvider,
  VisionScreenshotRequest,
  VisionScreenshotResult,
} from '@deepseek-ai/dsh-vision'
import { VisionError } from '@deepseek-ai/dsh-vision'
import type { ScreenshotBrowser, ScreenshotBrowserFactory } from './playwright.ts'
import { playwrightScreenshotBrowserFactory } from './playwright.ts'

export { playwrightScreenshotBrowserFactory } from './playwright.ts'
export type {
  ScreenshotBrowser,
  ScreenshotBrowserFactory,
  ScreenshotBrowserFactoryOptions,
  ScreenshotCapture,
  ScreenshotCaptureResult,
} from './playwright.ts'

/** Default viewport width for captures without an explicit size. */
export const DEFAULT_SCREENSHOT_WIDTH = 1280

/** Default viewport height for captures without an explicit size. */
export const DEFAULT_SCREENSHOT_HEIGHT = 800

/** Default cooperative timeout budget for one navigation and capture. */
export const DEFAULT_SCREENSHOT_TIMEOUT_MS = 30_000

/** Schemes a screenshot may navigate to. */
const URL_SCHEME = /^(https?|file):\/\//

/** Cordis plugin name used by loader diagnostics. */
export const name = 'vision-browser'

/** The vision seam this provider registers into. */
export const inject = ['vision']

/** Plugin config: capture policy and an optional explicit browser executable. */
export interface Config {
  /** Cooperative timeout budget (ms) for one navigation and capture. */
  timeoutMs?: number
  /** Explicit Chromium executable path; defaults to Playwright's managed build. */
  executablePath?: string
}

export const Config: z<Config> = z.object({
  timeoutMs: z.number().default(DEFAULT_SCREENSHOT_TIMEOUT_MS),
  executablePath: z.string(),
})

/** Complete config after schemastery applies every field default. */
export type ResolvedVisionBrowserConfig = {
  timeoutMs: number
  executablePath?: string
}

/** The timeout budget must be a positive integer. */
function assertTimeoutMs(value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error('vision-browser: timeoutMs must be a positive integer')
  }
}

/** Validate a viewport dimension supplied by a caller. */
function assertViewportDimension(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new VisionError(`vision-browser: ${name} must be a positive integer`, 'VISION_SCREENSHOT_INVALID_VIEWPORT')
  }
}

/**
 * Create the browser screenshot provider. Exported separately from the plugin
 * so tests inject a scripted browser factory and path-existence check.
 * @param ctx - the plugin context the provider's browser lifecycle lives in.
 * @param config - resolved plugin config.
 * @param factory - the browser factory; defaults to the real Playwright factory.
 * @param exists - filesystem existence probe; defaults to `fs.existsSync`.
 * @returns the provider registered by `apply`.
 */
export function createVisionBrowserProvider(
  ctx: Context,
  config: ResolvedVisionBrowserConfig,
  factory: ScreenshotBrowserFactory = playwrightScreenshotBrowserFactory,
  exists: (path: string) => boolean = existsSync,
): VisionProvider {
  let browser: ScreenshotBrowser | undefined
  let launching: Promise<ScreenshotBrowser> | undefined
  const executablePath = config.executablePath ?? chromium.executablePath()

  // Close the cached browser with the registering fiber. The disposer is
  // deliberately fire-and-forget: teardown must not block fiber disposal.
  ctx.effect(() => {
    return () => {
      const pending = browser
      browser = undefined
      launching = undefined
      if (pending !== undefined) void pending.dispose()
    }
  }, 'vision-browser.dispose()')

  async function acquireBrowser(): Promise<ScreenshotBrowser> {
    if (browser !== undefined) return browser
    if (launching === undefined) {
      launching = factory.create({ ...config.executablePath === undefined ? {} : { executablePath: config.executablePath } })
        .then((created) => {
          browser = created
          launching = undefined
          return created
        }, (error: unknown) => {
          // A failed launch must not poison later calls; the next call retries.
          launching = undefined
          throw error
        })
    }
    return launching
  }

  return {
    id: 'browser',
    // Cheap local check only: whether the browser executable exists. Never
    // launches a browser to answer availability.
    available() {
      return exists(executablePath)
    },
    async screenshot(request: VisionScreenshotRequest, signal?: AbortSignal): Promise<VisionScreenshotResult> {
      signal?.throwIfAborted()
      if (request.url.trim().length === 0 || !URL_SCHEME.test(request.url)) {
        throw new VisionError('screenshot url must be an http, https, or file URL', 'VISION_SCREENSHOT_INVALID_URL')
      }
      if (request.width !== undefined) assertViewportDimension('width', request.width)
      if (request.height !== undefined) assertViewportDimension('height', request.height)
      const width = request.width ?? DEFAULT_SCREENSHOT_WIDTH
      const height = request.height ?? DEFAULT_SCREENSHOT_HEIGHT
      const result = await (await acquireBrowser()).screenshot({
        url: request.url,
        fullPage: request.fullPage ?? false,
        width,
        height,
        timeoutMs: config.timeoutMs,
      })
      signal?.throwIfAborted()
      return {
        bytes: result.bytes,
        contentType: 'image/png',
        width: result.width,
        height: result.height,
      }
    },
  }
}

/**
 * Register the browser screenshot provider with the seam.
 * @param ctx - the plugin context; must carry the `vision` service.
 * @param config - plugin config; schemastery has filled every defaulted field.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved = config as ResolvedVisionBrowserConfig
  assertTimeoutMs(resolved.timeoutMs)
  ctx.vision.registerProvider(createVisionBrowserProvider(ctx, resolved))
}

/** Browser provider id, for consumers that pin the provider in seam config. */
export const BROWSER_VISION_PROVIDER_ID = 'browser'
