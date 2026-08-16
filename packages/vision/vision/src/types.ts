/**
 * Vocabulary for the vision capability seam (`ctx.vision`). One provider
 * registry selects among providers that each offer a subset of four operations
 * — inspect, ocr, describe, screenshot — so a local backend, an LLM-backed
 * describe route, and a headless browser can coexist under one selection rule.
 * Requests carry raw raster bytes and results carry text or raw raster bytes,
 * never attachment references, so the seam stays free of persistence concerns.
 * @module @deepseek-ai/dsh-vision/types
 */

import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { ImageMediaType } from '@deepseek-ai/dsh-attachment'

/** The four operations a vision provider can offer. */
export type VisionOperation = 'inspect' | 'ocr' | 'describe' | 'screenshot'

/**
 * One image to analyze. The media type is the caller's declaration; a provider may verify it against the bytes.
 */
export interface VisionInspectRequest {
  readonly bytes: Uint8Array
  readonly mediaType: ImageMediaType
}

/**
 * Structural facts about one image, provider-neutral across the raster formats
 * the attachment pipeline admits. Optional fields are absent when the format
 * does not record them.
 */
export interface VisionInspectResult {
  /** Media type detected from the bytes, which must match the declared request media type. */
  readonly format: ImageMediaType
  /** Encoded width in pixels. */
  readonly width: number
  /** Encoded height in pixels. */
  readonly height: number
  /** Exact encoded byte length. */
  readonly bytes: number
  /** True when the format records multiple frames or an animation control. */
  readonly animated: boolean
  /** Format-specific color representation (PNG color type, JPEG component count, GIF color resolution). */
  readonly color?: string
  /** Bits per channel or per pixel where the format records it. */
  readonly bitDepth?: number
  /** Frame count when the format stores animation. */
  readonly frames?: number
}

/** One localized text region an OCR backend recognized. */
export interface VisionOcrBlock {
  readonly text: string
  readonly confidence?: number
  readonly boundingBox?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
}

/**
 * One image to run OCR on. `lang` overrides the provider's configured default language.
 */
export interface VisionOcrRequest {
  readonly bytes: Uint8Array
  readonly mediaType: ImageMediaType
  readonly lang?: string
}

/** The recognized text of one image: the joined transcript plus per-block regions. */
export interface VisionOcrResult {
  readonly text: string
  readonly confidence?: number
  /** Region blocks in reading order; empty when the backend reports none. */
  readonly blocks: readonly VisionOcrBlock[]
}

/**
 * One image to describe in natural language through a vision-capable route.
 */
export interface VisionDescribeRequest {
  readonly bytes: Uint8Array
  readonly mediaType: ImageMediaType
  /** Optional caller instruction steering what the description emphasizes. */
  readonly prompt?: string
}

/** A natural-language description of one image. */
export interface VisionDescribeResult {
  readonly description: string
}

/**
 * One rendered page to capture. Dimensions default to the provider's viewport.
 */
export interface VisionScreenshotRequest {
  readonly url: string
  /** Capture the whole scrollable page instead of the viewport. */
  readonly fullPage?: boolean
  /** Viewport width in pixels; must be a positive integer when given. */
  readonly width?: number
  /** Viewport height in pixels; must be a positive integer when given. */
  readonly height?: number
}

/** A captured page: raw raster bytes plus the dimensions the capture produced. */
export interface VisionScreenshotResult {
  readonly bytes: Uint8Array
  /** Always the PNG media type for the shipped browser provider. */
  readonly contentType: ImageMediaType
  /** Viewport dimensions the capture used; absent when the backend cannot state them. */
  readonly width?: number
  readonly height?: number
}

/**
 * A vision-capable backend. Registered with `ctx.vision.registerProvider`. `id`
 * is a stable string, unique across all operations. A provider offers an
 * operation by implementing its method; selection never considers a provider
 * for an operation it does not implement.
 */
export interface VisionProvider {
  readonly id: string
  /** Cheap local usability check; must not make network calls. */
  available(): boolean
  /** Structural image analysis; offered by local backends. */
  inspect?(request: VisionInspectRequest, signal?: AbortSignal): Promise<VisionInspectResult>
  /** Text recognition; offered by local backends. */
  ocr?(request: VisionOcrRequest, signal?: AbortSignal): Promise<VisionOcrResult>
  /** Natural-language description; offered by LLM-backed backends. */
  describe?(request: VisionDescribeRequest, signal?: AbortSignal): Promise<VisionDescribeResult>
  /** Headless-browser capture; offered by browser backends. */
  screenshot?(request: VisionScreenshotRequest, signal?: AbortSignal): Promise<VisionScreenshotResult>
}

/**
 * Typed vision error with a machine-routable, open-string `code` and chained
 * `cause`. Consumers must tolerate provider-specific codes. Shared codes cover
 * duplicate, empty, unavailable, missing, unusable, and ambiguous providers;
 * providers add codes for their own failure modes (format, truncation, OCR
 * data, route configuration, browser launch).
 */
export class VisionError extends HarnessError {}
