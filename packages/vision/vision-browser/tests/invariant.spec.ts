/**
 * Unit tests for the browser screenshot provider invariant companion.
 */

import { describe, expect, it } from 'vitest'

import { Context } from '@deepseek-ai/cordis'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import * as VisionBrowserInvariant from '@deepseek-ai/dsh-vision-browser/invariant'

describe('dsh-vision-browser invariant companion', () => {
  it('registers its own package name with the invariants service', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry)
    await expect(ctx.plugin(VisionBrowserInvariant)).resolves.toBeDefined()
  })

  it('reserves the package name so a second registration is rejected', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry)
    await ctx.plugin(VisionBrowserInvariant)
    await expect(ctx.plugin(VisionBrowserInvariant)).rejects.toThrow(/already registered/)
  })
})
