/**
 * `@deepseek-ai/dsh-vision-llm`: registers a provider with `ctx.vision` that
 * describes images in natural language through a vision-capable LLM route.
 * The provider saves the image bytes through the attachment service, frames a
 * user message with an image block plus a steering prompt, streams the route's
 * response, and returns the assembled text. A function/namespace plugin (NOT a
 * default-export service): it registers INTO the seam's provider registry.
 * @module @deepseek-ai/dsh-vision-llm
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {
  VisionDescribeRequest,
  VisionDescribeResult,
  VisionProvider,
} from '@deepseek-ai/dsh-vision'
import { VisionError } from '@deepseek-ai/dsh-vision'
import {
  BlockAssembler,
  createUserMessage,
  deepFreeze,
} from '@deepseek-ai/dsh-llm'
import type { FinishReason, GenerateOptions } from '@deepseek-ai/dsh-llm'

/** Default steering instruction when the caller supplies none. */
export const DEFAULT_DESCRIBE_PROMPT = 'Describe this image in detail: what it shows, any text you can read, layout, colors, and objects. Use the language of the conversation.'

/** Default output cap for one description. */
export const DEFAULT_DESCRIBE_MAX_TOKENS = 300

/** Default cooperative timeout budget for one description call. */
export const DEFAULT_DESCRIBE_TIMEOUT_MS = 30_000

/** Cordis plugin name used by loader diagnostics. */
export const name = 'vision-llm'

/** The vision seam this provider registers into. */
export const inject = ['vision']

/** Plugin config: the vision-capable model route and generation policy. */
export interface Config {
  /** Provider route id the vision model is registered under. Required for the provider to be usable. */
  provider?: string
  /** Model id on that route that accepts image input. Required for the provider to be usable. */
  model?: string
  /** Default steering prompt; a per-call `prompt` overrides it. */
  prompt?: string
  /** Maximum output tokens for one description. */
  maxTokens?: number
  /** Cooperative timeout budget (ms) for one description call. */
  timeoutMs?: number
}

export const Config: z<Config> = z.object({
  provider: z.string(),
  model: z.string(),
  prompt: z.string().default(DEFAULT_DESCRIBE_PROMPT),
  maxTokens: z.number().default(DEFAULT_DESCRIBE_MAX_TOKENS),
  timeoutMs: z.number().default(DEFAULT_DESCRIBE_TIMEOUT_MS),
})

/**
 * Complete config after schemastery applies every field default. The route
 * fields stay optional because the provider is usable only while both are set;
 * `apply` accepts a route-less load and the provider gates on it.
 */
export type ResolvedVisionLlmConfig = {
  provider?: string
  model?: string
  prompt: string
  maxTokens: number
  timeoutMs: number
}

/** Generation caps must be positive integers. */
function assertPositiveInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`vision-llm: ${name} must be a positive integer`)
  }
}

/** Translate terminal finish reasons into a description-call failure. */
function finishError(finish: FinishReason): Error | undefined {
  switch (finish.kind) {
    case 'stop':
      return undefined
    case 'error':
    case 'aborted': {
      const error = new Error(finish.failure.message) as Error & { code?: string }
      error.code = finish.failure.code
      return error
    }
    case 'max-tokens':
      return new Error('vision-llm: description output reached maxTokens')
    case 'tool-calls':
      return new Error('vision-llm: description model unexpectedly requested a tool')
    default:
      return new Error(`vision-llm: unsupported finish reason "${String((finish as { kind?: unknown }).kind)}"`)
  }
}

/**
 * Create the LLM describe provider. Exported separately from the plugin so
 * tests can mount it without the Loader.
 * @param ctx - the plugin context carrying the optional `llm` and `attachments` services.
 * @param config - resolved plugin config; the route fields must be set for the provider to be usable.
 * @returns the provider registered by `apply`.
 */
export function createVisionLlmProvider(ctx: Context, config: ResolvedVisionLlmConfig): VisionProvider {
  return {
    id: 'llm',
    // Cheap local checks only: the two services are mounted and the route is
    // configured. Model modality is resolved by the route at request time.
    available() {
      return ctx.get('llm') !== undefined
        && ctx.get('attachments') !== undefined
        && config.provider !== undefined
        && config.model !== undefined
    },
    async describe(request: VisionDescribeRequest, signal?: AbortSignal): Promise<VisionDescribeResult> {
      signal?.throwIfAborted()
      const llm = ctx.get('llm')
      const attachments = ctx.get('attachments')
      if (llm === undefined || attachments === undefined) {
        throw new VisionError('vision-llm: describe requires the llm and attachments services to be mounted', 'VISION_DESCRIBE_UNMOUNTED')
      }
      if (config.provider === undefined || config.model === undefined) {
        throw new VisionError('vision-llm: describe requires provider and model to be configured', 'VISION_DESCRIBE_ROUTE_UNCONFIGURED')
      }
      if (request.bytes.byteLength === 0) {
        throw new VisionError('image is empty', 'VISION_IMAGE_EMPTY')
      }
      const prompt = request.prompt ?? config.prompt
      if (prompt.trim().length === 0) {
        throw new VisionError('description prompt must be a non-empty string', 'VISION_DESCRIBE_PROMPT_INVALID')
      }
      // The image block references a durably committed object, mirroring the
      // read_image tool's save-before-return lifecycle.
      const attachment = await attachments.saveImage({
        data: request.bytes,
        mediaType: request.mediaType,
        name: 'vision-describe.png',
      })
      const messages = [createUserMessage({
        content: [
          { type: 'text', text: prompt },
          { type: 'image', attachment },
        ],
        source: { kind: 'plugin', plugin: 'vision-llm' },
      })]
      const deadline = signal === undefined
        ? AbortSignal.timeout(config.timeoutMs)
        : AbortSignal.any([signal, AbortSignal.timeout(config.timeoutMs)])
      const options: GenerateOptions = deepFreeze({
        provider: config.provider,
        model: config.model,
        messages,
        maxTokens: config.maxTokens,
        signal: deadline,
      })
      const assembler = new BlockAssembler()
      for await (const chunk of llm.stream(options)) {
        deadline.throwIfAborted()
        assembler.push(chunk)
      }
      deadline.throwIfAborted()
      const terminalError = finishError(assembler.finish)
      if (terminalError !== undefined) throw terminalError
      const blocks = assembler.blocks()
      if (blocks.some(block => block.type === 'tool-call')) {
        throw new Error('vision-llm: description output must contain text only')
      }
      const description = blocks
        .filter((block): block is Extract<(typeof blocks)[number], { type: 'text' }> => block.type === 'text')
        .map(block => block.text)
        .join(' ')
      if (description.length === 0) {
        throw new VisionError('vision-llm: description model produced no text', 'VISION_DESCRIBE_EMPTY')
      }
      return { description }
    },
  }
}

/**
 * Register the LLM describe provider with the seam.
 * @param ctx - the plugin context; must carry the `vision` service.
 * @param config - plugin config; schemastery has filled every defaulted field.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved = config as ResolvedVisionLlmConfig
  assertPositiveInteger('maxTokens', resolved.maxTokens)
  assertPositiveInteger('timeoutMs', resolved.timeoutMs)
  ctx.vision.registerProvider(createVisionLlmProvider(ctx, resolved))
}

/** LLM provider id, for consumers that pin the provider in seam config. */
export const LLM_VISION_PROVIDER_ID = 'llm'
