/**
 * Route image-capability check for the vision tools: whether the calling
 * model route declares image input. Unlike `read_image`'s gate, the check is
 * advisory — the tools that emit image blocks still succeed with text-only
 * output on routes that cannot carry images, which is the graceful-degradation
 * contract of this package.
 * @module @deepseek-ai/dsh-tool-vision/image-route
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'

/**
 * Resolve whether the calling route declares image input. Any unresolvable
 * route (no llm service, no pinned route, or a route the provider cannot
 * describe) resolves to false: the caller then emits text-only output rather
 * than failing the whole tool call.
 * @param ctx - the plugin context carrying the optional `llm` service.
 * @param exec - the tool-execution context supplying the calling agent.
 * @returns true only when the exact resolved route declares `image` input.
 */
export async function isImageCapableRoute(ctx: Context, exec: ToolExecution): Promise<boolean> {
  const routed = exec.agent?.session.requestHeader()?.config
  const provider = routed?.provider ?? exec.agent?.options.provider
  const model = routed?.model ?? exec.agent?.options.model
  const llm = ctx.get('llm')
  if (provider === undefined || model === undefined || llm === undefined) return false
  try {
    const active = await llm.resolveModelInfo(provider, model, exec.signal)
    return active.inputModalities?.includes('image') ?? false
  } catch {
    // A route the provider cannot describe cannot carry images; the tool still
    // succeeds with text-only output, so the swallow is the safe default.
    return false
  }
}
