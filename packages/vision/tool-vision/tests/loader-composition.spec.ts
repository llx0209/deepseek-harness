// Proves the vision tools are real Loader composition: a cordis.yml booted
// through the real Loader mounts the vision seam, the local provider, and the
// tool suite, and the tools execute end-to-end against the real filesystem
// and attachment store.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import { CallId } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import * as FsPolicy from '@deepseek-ai/dsh-fs-observation-policy'
import LocalAttachmentStore from '@deepseek-ai/dsh-attachment-local'
import { VisionRuntime } from '@deepseek-ai/dsh-vision'
import * as VisionLocal from '@deepseek-ai/dsh-vision-local'
import * as ToolVision from '@deepseek-ai/dsh-tool-vision'

/** A real 1×1 truecolor PNG. */
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')

let root: string | undefined
let context: Context | undefined
let workdir: string
let home: string

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
  await rm(workdir, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

function resultText(result: { content: { type: string; text?: string }[] }): string {
  return result.content.filter(block => block.type === 'text').map(block => block.text).join('')
}

/** Boot a cordis.yml mounting the vision family and the vision tool suite. */
async function boot(): Promise<Context> {
  workdir = await mkdtemp(join(tmpdir(), 'dsh-tool-vision-loader-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-tool-vision-loader-home-'))
  root = await mkdtemp(join(tmpdir(), 'dsh-tool-vision-loader-root-'))
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, [
    "- name: '@deepseek-ai/dsh-system-prompt'",
    "- name: '@deepseek-ai/dsh-tools'",
    "- name: '@deepseek-ai/dsh-fs-local'",
    '  config:',
    `    cwd: ${workdir.replace(/\\/g, '/')}`,
    "- name: '@deepseek-ai/dsh-fs-observation-policy'",
    "- name: '@deepseek-ai/dsh-attachment-local'",
    '  config:',
    `    dshHome: ${home.replace(/\\/g, '/')}`,
    "- name: '@deepseek-ai/dsh-vision'",
    "- name: '@deepseek-ai/dsh-vision-local'",
    "- name: '@deepseek-ai/dsh-tool-vision'",
    '',
  ].join('\n'))

  const ctx = new Context()
  context = ctx
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-system-prompt', SystemPrompt],
    ['@deepseek-ai/dsh-tools', ToolRuntime],
    ['@deepseek-ai/dsh-fs-local', LocalFileSystem],
    ['@deepseek-ai/dsh-fs-observation-policy', FsPolicy],
    ['@deepseek-ai/dsh-attachment-local', LocalAttachmentStore],
    ['@deepseek-ai/dsh-vision', VisionRuntime],
    ['@deepseek-ai/dsh-vision-local', VisionLocal],
    ['@deepseek-ai/dsh-tool-vision', ToolVision],
  ])
  ctx.loader.internal = {
    version: 'v2',
    async import(specifier: string) {
      if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
      return modules.get(specifier)
    },
  } as unknown as NonNullable<typeof ctx.loader.internal>
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  return ctx
}

describe('tool-vision real Loader composition through cordis.yml', () => {
  it('mounts the four tools through the Loader', async () => {
    const ctx = await boot()
    const names = ctx.tools.schemas().map(schema => schema.name)
    expect(names).toEqual(expect.arrayContaining(['image_info', 'image_ocr', 'image_describe', 'screenshot']))
  }, 30_000)

  it('executes image_info end to end against the real filesystem', async () => {
    const ctx = await boot()
    await writeFile(join(workdir, 'red.png'), PNG_1X1)
    const result = await ctx.tools.execute({
      signal: new AbortController().signal,
      callId: CallId('loader-info'),
      name: 'image_info',
      arguments: { file_path: 'red.png' },
      agent: { session: { header: { cwd: workdir } } } as never,
    })
    expect(result.isError).toBe(false)
    expect(resultText(result)).toContain('<format>image/png</format>')
  }, 30_000)

  it('surfaces the seam error when no screenshot provider is mounted', async () => {
    const ctx = await boot()
    const result = await ctx.tools.execute({
      signal: new AbortController().signal,
      callId: CallId('loader-shot'),
      name: 'screenshot',
      arguments: { url: 'https://example.test' },
      agent: { session: { header: { cwd: workdir } } } as never,
    })
    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('no usable vision provider offers screenshot')
  }, 30_000)
})
