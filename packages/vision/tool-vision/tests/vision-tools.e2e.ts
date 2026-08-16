import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { visionToolsHarness, waitForIdle } from './harness.ts'

/** A real 1×1 grayscale-alpha PNG. */
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')

let ctx: Context | undefined
let workdir: string | undefined

afterEach(async () => {
  await ctx?.fiber.dispose()
  ctx = undefined
  if (workdir !== undefined) await rm(workdir, { recursive: true, force: true })
  workdir = undefined
})

const SYSTEM = 'You are a coding assistant. Use image_info to analyze image files, image_ocr to read '
  + 'their text, and image_describe for descriptions; they return plain text. Keep replies terse.'

describe.skipIf(!process.env.DEEPSEEK_API_KEY)('vision tools with-key smoke', () => {
  it('analyzes an image file through image_info, verified by the session log', async () => {
    workdir = await mkdtemp(join(tmpdir(), 'dsh-vision-e2e-'))
    await writeFile(join(workdir, 'red.png'), PNG_1X1)
    ctx = await visionToolsHarness(workdir, SYSTEM)
    const agent = ctx.agentLoop.create(SessionId('vision-e2e'), { provider: 'deepseek-official', model: 'deepseek-v4-flash' })

    agent.followup(createUserMessage({
      content: [{ type: 'text', text:
      'Run image_info on red.png and report its format and dimensions. Tell me when done.' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)

    // The log records a real image_info tool call (not bash or read).
    const calls = [...agent.session.events].filter(e => e.type === 'tool/call').map(e => e.data.name)
    expect(calls).toContain('image_info')
  }, 180_000)
})
