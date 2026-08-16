import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import LocalAttachmentStore from '@deepseek-ai/dsh-attachment-local'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import * as FsPolicy from '@deepseek-ai/dsh-fs-observation-policy'
import * as LlmDeepSeek from '@deepseek-ai/dsh-llm-deepseek'
import { VisionRuntime } from '@deepseek-ai/dsh-vision'
import * as VisionLocal from '@deepseek-ai/dsh-vision-local'
import * as ToolVision from '@deepseek-ai/dsh-tool-vision'

/**
 * Build the real vision-tool stack for with-key e2e tests. Agents have no
 * session cwd, so `fsCwd` is their workspace; `persona` configures the
 * deployment prompt. The vision-local provider registers in remote-fetch OCR
 * mode (no traineddata path) and no browser provider is mounted, so the e2e
 * exercises the text-first file tools only. This helper lives outside the
 * e2e glob so imports do not register tests.
 */
export async function visionToolsHarness(fsCwd: string, persona = ''): Promise<Context> {
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx, { systemPrompt: { persona } })
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(LlmDeepSeek)
  await ctx.plugin(LocalFileSystem, { cwd: fsCwd })
  await ctx.plugin(FsPolicy)
  await ctx.plugin(LocalAttachmentStore, { dshHome: fsCwd })
  await ctx.plugin(VisionRuntime)
  await ctx.plugin(VisionLocal)
  await ctx.plugin(ToolVision)
  return ctx
}

export function waitForIdle(ctx: Context, agent: Agent): Promise<void> {
  return new Promise((resolve) => {
    const dispose = ctx.on('agent/status', ({ agent: subject, status }) => {
      if (subject === agent && status === 'idle') {
        dispose()
        resolve()
      }
    })
  })
}
