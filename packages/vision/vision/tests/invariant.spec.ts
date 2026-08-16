/**
 * Unit tests for the vision capability seam invariant companion.
 */

import { describe, expect, it } from 'vitest'

import { Context } from '@deepseek-ai/cordis'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import * as VisionInvariant from '@deepseek-ai/dsh-vision/invariant'

describe('dsh-vision invariant companion', () => {
  it('registers its own package name with the invariants service', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry)
    await expect(ctx.plugin(VisionInvariant)).resolves.toBeDefined()
  })

  it('reserves the package name so a second registration is rejected', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry)
    await ctx.plugin(VisionInvariant)
    await expect(ctx.plugin(VisionInvariant)).rejects.toThrow(/already registered/)
  })
})
