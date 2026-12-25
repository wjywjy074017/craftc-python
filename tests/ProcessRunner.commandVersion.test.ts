import { describe, expect, it } from 'vitest'
// direct spawn test
import { commandVersion } from '../electron/core/ProcessRunner'

describe('commandVersion', () => {
  it('spawns directly', async () => {
    const v = await commandVersion(process.execPath, ['-e', 'console.log(123)'], process.cwd())
    expect(v).toBe('123')
  })

  it('returns null for a missing executable', async () => {
    const v = await commandVersion('craftc-missing-exe-xyz', ['--version'], process.cwd())
    expect(v).toBeNull()
  })
})
