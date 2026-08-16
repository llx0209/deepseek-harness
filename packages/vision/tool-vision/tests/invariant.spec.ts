/**
 * Unit tests for the vision tool suite invariant companion.
 */

import { describe, expect, it } from 'vitest'

import { Context } from '@deepseek-ai/cordis'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import * as ToolVisionInvariant from '@deepseek-ai/dsh-tool-vision/invariant'

describe('dsh-tool-vision invariant companion', () => {
  it('registers its own package name with the invariants service', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry)
    await expect(ctx.plugin(ToolVisionInvariant)).resolves.toBeDefined()
  })

  it('reserves the package name so a second registration is rejected', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry)
    await ctx.plugin(ToolVisionInvariant)
    await expect(ctx.plugin(ToolVisionInvariant)).rejects.toThrow(/already registered/)
  })
})
