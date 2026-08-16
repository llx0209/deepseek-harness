/**
 * Service Definition for the vision capability seam (`ctx.vision`): one
 * provider registry plus per-operation selection for inspect, ocr, describe,
 * and screenshot. Duplicate ids are rejected. At execution time the selected
 * provider must exist, offer the requested operation, and be usable; without
 * a configured id, exactly one usable provider offering the operation is
 * required, so selection never depends on registration order.
 * @module @deepseek-ai/dsh-vision
 */

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {
  VisionDescribeRequest,
  VisionDescribeResult,
  VisionInspectRequest,
  VisionInspectResult,
  VisionOcrRequest,
  VisionOcrResult,
  VisionOperation,
  VisionProvider,
  VisionScreenshotRequest,
  VisionScreenshotResult,
} from './types.ts'
import { VisionError } from './types.ts'

export {
  VisionError,
} from './types.ts'
export type {
  VisionDescribeRequest,
  VisionDescribeResult,
  VisionInspectRequest,
  VisionInspectResult,
  VisionOcrBlock,
  VisionOcrRequest,
  VisionOcrResult,
  VisionOperation,
  VisionProvider,
  VisionScreenshotRequest,
  VisionScreenshotResult,
} from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    vision: VisionRuntime
  }
}

/**
 * Config for the vision seam. Each field pins which provider wins for one
 * operation; all are optional (a single registered usable provider offering
 * the operation auto-selects). Operational overrides must feed these same
 * fields rather than introduce a hidden priority chain.
 */
export interface VisionRuntimeConfig {
  /** Explicit inspect provider id. Omitted = auto-select when exactly one usable. */
  readonly inspectProvider?: string
  /** Explicit ocr provider id. Omitted = auto-select when exactly one usable. */
  readonly ocrProvider?: string
  /** Explicit describe provider id. Omitted = auto-select when exactly one usable. */
  readonly describeProvider?: string
  /** Explicit screenshot provider id. Omitted = auto-select when exactly one usable. */
  readonly screenshotProvider?: string
}

/** Every operation name, in selection-error message order. */
const OPERATIONS: readonly VisionOperation[] = ['inspect', 'ocr', 'describe', 'screenshot']

/**
 * The vision service. Registered as `ctx.vision` (one instance per context).
 *
 * Selection semantics (resolved at execution time, never order-dependent):
 * - A configured id that is registered, offers the operation, and `available()` → that provider.
 * - A configured id not registered → `VISION_PROVIDER_CONFIGURED_MISSING`.
 * - A configured id registered but unavailable, or registered without the
 *   requested operation → `VISION_PROVIDER_CONFIGURED_UNAVAILABLE`.
 * - No id configured, exactly one registered usable provider offering the
 *   operation → that provider.
 * - No id configured, multiple usable providers → `VISION_PROVIDER_AMBIGUOUS`.
 * - No id configured, no usable provider → `VISION_PROVIDER_UNAVAILABLE`.
 */
export class VisionRuntime extends Service {
  /** Provider selection config, one optional id per operation. */
  static Config: z<VisionRuntimeConfig> = z.object({
    inspectProvider: z.string(),
    ocrProvider: z.string(),
    describeProvider: z.string(),
    screenshotProvider: z.string(),
  })

  private readonly providers = new Map<string, VisionProvider>()
  private readonly configured: Readonly<Record<VisionOperation, string | undefined>>

  constructor(ctx: Context, config: VisionRuntimeConfig = {}) {
    super(ctx, 'vision')
    this.configured = {
      inspect: config.inspectProvider,
      ocr: config.ocrProvider,
      describe: config.describeProvider,
      screenshot: config.screenshotProvider,
    }
  }

  /**
   * Register a provider. Throws {@link VisionError} `VISION_DUPLICATE_PROVIDER`
   * if its id is already registered, or `VISION_PROVIDER_NO_OPERATION` if it
   * implements none of the four operations. Returns a disposer; disposed with
   * the calling fiber.
   * @param provider - the provider; its `id` is the registry key.
   * @returns the disposer that unregisters the provider.
   */
  registerProvider(provider: VisionProvider): () => void {
    if (this.providers.has(provider.id)) {
      throw new VisionError(`a vision provider with id "${provider.id}" is already registered`, 'VISION_DUPLICATE_PROVIDER')
    }
    if (!OPERATIONS.some(operation => typeof provider[operation] === 'function')) {
      throw new VisionError(`vision provider "${provider.id}" implements no operation`, 'VISION_PROVIDER_NO_OPERATION')
    }
    const providers = this.providers
    const dispose = this.ctx.effect(function* () {
      providers.set(provider.id, provider)
      yield () => providers.delete(provider.id)
    }, 'vision.registerProvider()')
    // ctx.effect's disposer returns Promise<void>; our disposer API is
    // synchronous fire-and-forget — discard the (always-resolved) promise.
    return () => void dispose()
  }

  /**
   * Analyze one image's structure through the selected inspect provider.
   * @param request - the raster bytes and declared media type.
   * @param signal - optional cancellation signal forwarded to the provider.
   * @returns the structural facts; throws {@link VisionError} when no provider can run.
   */
  async inspect(request: VisionInspectRequest, signal?: AbortSignal): Promise<VisionInspectResult> {
    const provider = this.resolveProvider('inspect')
    // oxlint-disable-next-line typescript/no-non-null-assertion -- resolveProvider filters providers by operation
    return provider.inspect!(request, signal)
  }

  /**
   * Recognize text in one image through the selected ocr provider.
   * @param request - the raster bytes, declared media type, and optional language override.
   * @param signal - optional cancellation signal forwarded to the provider.
   * @returns the recognized text and regions; throws {@link VisionError} when no provider can run.
   */
  async ocr(request: VisionOcrRequest, signal?: AbortSignal): Promise<VisionOcrResult> {
    const provider = this.resolveProvider('ocr')
    // oxlint-disable-next-line typescript/no-non-null-assertion -- resolveProvider filters providers by operation
    return provider.ocr!(request, signal)
  }

  /**
   * Describe one image in natural language through the selected describe provider.
   * @param request - the raster bytes, declared media type, and optional steering prompt.
   * @param signal - optional cancellation signal forwarded to the provider.
   * @returns the description; throws {@link VisionError} when no provider can run.
   */
  async describe(request: VisionDescribeRequest, signal?: AbortSignal): Promise<VisionDescribeResult> {
    const provider = this.resolveProvider('describe')
    // oxlint-disable-next-line typescript/no-non-null-assertion -- resolveProvider filters providers by operation
    return provider.describe!(request, signal)
  }

  /**
   * Capture one rendered page through the selected screenshot provider.
   * @param request - the URL and optional viewport/capture controls.
   * @param signal - optional cancellation signal forwarded to the provider.
   * @returns the captured raster bytes; throws {@link VisionError} when no provider can run.
   */
  async screenshot(request: VisionScreenshotRequest, signal?: AbortSignal): Promise<VisionScreenshotResult> {
    const provider = this.resolveProvider('screenshot')
    // oxlint-disable-next-line typescript/no-non-null-assertion -- resolveProvider filters providers by operation
    return provider.screenshot!(request, signal)
  }

  /**
   * Resolve the provider that runs one operation under the selection rules.
   * @param operation - the requested operation.
   * @returns a provider that implements the operation and reports usable.
   */
  private resolveProvider(operation: VisionOperation): VisionProvider {
    const configuredId = this.configured[operation]
    if (configuredId !== undefined) {
      const provider = this.providers.get(configuredId)
      if (!provider) {
        throw new VisionError(`configured vision provider "${configuredId}" is not registered`, 'VISION_PROVIDER_CONFIGURED_MISSING')
      }
      if (typeof provider[operation] !== 'function' || !provider.available()) {
        throw new VisionError(`configured vision provider "${configuredId}" cannot serve ${operation}`, 'VISION_PROVIDER_CONFIGURED_UNAVAILABLE')
      }
      return provider
    }
    const usable = [...this.providers.values()]
      .filter(provider => typeof provider[operation] === 'function' && provider.available())
    const [single] = usable
    if (single === undefined) {
      throw new VisionError(`no usable vision provider offers ${operation}`, 'VISION_PROVIDER_UNAVAILABLE')
    }
    if (usable.length > 1) {
      const ids = usable.map(provider => provider.id).join(', ')
      throw new VisionError(`multiple usable vision providers offer ${operation} (${ids}); configure one explicitly`, 'VISION_PROVIDER_AMBIGUOUS')
    }
    return single
  }
}

export default VisionRuntime
