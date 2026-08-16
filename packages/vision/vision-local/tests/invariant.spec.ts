/**
 * Unit tests for the local vision provider invariant companion.
 */

import { describe, expect, it } from 'vitest'

import { Context } from '@deepseek-ai/cordis'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import * as VisionLocalInvariant from '@deepseek-ai/dsh-vision-local/invariant'

describe('dsh-vision-local invariant companion', () => {
  it('registers its own package name with the invariants service', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry)
    await expect(ctx.plugin(VisionLocalInvariant)).resolves.toBeDefined()
  })

  it('reserves the package name so a second registration is rejected', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry)
    await ctx.plugin(VisionLocalInvariant)
    await expect(ctx.plugin(VisionLocalInvariant)).rejects.toThrow(/already registered/)
  })
})
