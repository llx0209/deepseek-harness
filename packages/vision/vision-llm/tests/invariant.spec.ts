/**
 * Unit tests for the LLM describe provider invariant companion.
 */

import { describe, expect, it } from 'vitest'

import { Context } from '@deepseek-ai/cordis'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import * as VisionLlmInvariant from '@deepseek-ai/dsh-vision-llm/invariant'

describe('dsh-vision-llm invariant companion', () => {
  it('registers its own package name with the invariants service', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry)
    await expect(ctx.plugin(VisionLlmInvariant)).resolves.toBeDefined()
  })

  it('reserves the package name so a second registration is rejected', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry)
    await ctx.plugin(VisionLlmInvariant)
    await expect(ctx.plugin(VisionLlmInvariant)).rejects.toThrow(/already registered/)
  })
})
