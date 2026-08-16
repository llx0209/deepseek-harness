/**
 * Browser launch seam for `@deepseek-ai/dsh-vision-browser`. The provider
 * composes against these interfaces so tests inject a scripted browser; the
 * shipped factory wraps Playwright's headless Chromium.
 * @module @deepseek-ai/dsh-vision-browser/playwright
 */

import { chromium } from 'playwright'

/** One screenshot capture request resolved by a browser. */
export interface ScreenshotCapture {
  readonly url: string
  readonly fullPage: boolean
  readonly width: number
  readonly height: number
  readonly timeoutMs: number
}

/** The captured raster plus the viewport dimensions the capture used. */
export interface ScreenshotCaptureResult {
  readonly bytes: Uint8Array
  readonly width: number
  readonly height: number
}

/** A reusable headless browser with a page-per-call capture contract. */
export interface ScreenshotBrowser {
  /** Open one page, navigate, capture, and close the page. */
  screenshot(options: ScreenshotCapture): Promise<ScreenshotCaptureResult>
  /** Close the underlying browser. */
  dispose(): Promise<void>
}

/** Factory options: an explicit browser executable path. */
export interface ScreenshotBrowserFactoryOptions {
  readonly executablePath?: string
}

/** Creates a browser instance; the provider caches one and disposes it with its fiber. */
export interface ScreenshotBrowserFactory {
  create(options: ScreenshotBrowserFactoryOptions): Promise<ScreenshotBrowser>
}

/**
 * The shipped factory: a headless Chromium launched through Playwright, one
 * page per capture, `load`-waited with the call's timeout budget.
 */
/* v8 ignore start -- the real Playwright backend needs an installed browser; unit coverage exercises the scripted factory */
export const playwrightScreenshotBrowserFactory: ScreenshotBrowserFactory = {
  async create({ executablePath }) {
    const browser = await chromium.launch({
      headless: true,
      ...executablePath === undefined ? {} : { executablePath },
    })
    return {
      async screenshot({ url, fullPage, width, height, timeoutMs }) {
        const page = await browser.newPage({ viewport: { width, height } })
        try {
          await page.goto(url, { waitUntil: 'load', timeout: timeoutMs })
          const buffer = await page.screenshot({ fullPage })
          const viewport = page.viewportSize()
          return {
            bytes: new Uint8Array(buffer),
            width: viewport?.width ?? width,
            height: viewport?.height ?? height,
          }
        } finally {
          await page.close()
        }
      },
      async dispose() {
        await browser.close()
      },
    }
  },
}
/* v8 ignore stop */
