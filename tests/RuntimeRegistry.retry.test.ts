import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { RuntimeRegistry } from '../electron/core/RuntimeRegistry'

const state = vi.hoisted(() => ({ cppCalls: 0 }))

vi.mock('../electron/core/ProcessRunner', async () => {
  const actual = await vi.importActual<
    typeof import('../electron/core/ProcessRunner')
  >('../electron/core/ProcessRunner')
  return {
    ...actual,
    resolveOnPath: vi.fn(async () => null),
    commandVersion: vi.fn(async (command: string) => {
      if (command.endsWith('g++.exe')) {
        state.cppCalls += 1
        return state.cppCalls === 1 ? null : 'g++.exe (GCC) 16.2.0'
      }
      if (command.endsWith('gcc.exe')) return 'gcc.exe (GCC) 16.2.0'
      if (command.endsWith('java.exe')) return 'openjdk version 17'
      if (command.endsWith('javac.exe')) return 'javac 17'
      if (command.endsWith('python.exe')) return 'Python 3.12.10'
      return null
    }),
  }
})

describe('RuntimeRegistry recovery', () => {
  let root = ''
  let resources = ''

  beforeAll(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'craftc-runtime-retry-'))
    resources = path.join(root, 'resources')
    const files = [
      ['runtime', 'mingw64', 'w64devkit', 'bin', 'gcc.exe'],
      ['runtime', 'mingw64', 'w64devkit', 'bin', 'g++.exe'],
      ['runtime', 'jdk', 'bin', 'java.exe'],
      ['runtime', 'jdk', 'bin', 'javac.exe'],
      ['runtime', 'python', 'python.exe'],
    ]
    for (const segments of files) {
      const filePath = path.join(resources, ...segments)
      mkdirSync(path.dirname(filePath), { recursive: true })
      writeFileSync(filePath, '')
    }
  })

  afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true })
  })

  it('re-probes a runtime that was unavailable instead of caching the failure', async () => {
    const registry = new RuntimeRegistry(
      path.join(resources, 'app.asar'),
      resources,
    )
    const first = await registry.list()
    expect(first.find((item) => item.language === 'cpp')?.available).toBe(false)
    expect(state.cppCalls).toBe(1)

    const cpp = await registry.get('cpp')
    expect(cpp.available).toBe(true)
    expect(cpp.version).toBe('g++.exe (GCC) 16.2.0')
    expect(state.cppCalls).toBe(2)

    await registry.list()
    expect(state.cppCalls).toBe(2)
  })
})
