// 无 GUI 集成测试：直接驱动 DebugService 对接真实 gdb，
// 覆盖 编译->装载->设断点->运行->命中->变量/栈->单步->退出 全链路。
import { existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DebugService } from '../electron/core/DebugService'
import { RuntimeRegistry } from '../electron/core/RuntimeRegistry'
import type { DebugEvent } from '../shared/debug-types'

// vitest 的工作目录为仓库根；runtime 通过 <root>/runtime/... 解析。
const appDir = process.cwd()
const resources = process.cwd()
const runtimeReady =
  existsSync(path.resolve('runtime', 'mingw64', 'w64devkit', 'bin', 'gcc.exe')) &&
  existsSync(path.resolve('runtime', 'mingw64', 'w64devkit', 'bin', 'gdb.exe'))

const SAMPLE_C = `#include <stdio.h>
int main(void){
    int a=1;
    int b=2;
    int s=a+b;
    printf("sum=%d\\n", s);
    return 0;
}
`

let projectRoot = ''
let events: DebugEvent[] = []
let service: DebugService | null = null

function waitFor(predicate: (e: DebugEvent) => boolean, ms = 60_000): Promise<DebugEvent> {
  const existing = events.find(predicate)
  if (existing) return Promise.resolve(existing)
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const poll = setInterval(() => {
      const e = events.find(predicate)
      if (e) {
        clearInterval(poll)
        resolve(e)
      } else if (Date.now() - started > ms) {
        clearInterval(poll)
        reject(new Error('等待调试事件超时'))
      }
    }, 50)
  })
}

beforeAll(() => {
  projectRoot = mkdtempSync(path.join(tmpdir(), 'craftc-dbg-'))
  writeFileSync(path.join(projectRoot, 'main.c'), SAMPLE_C, 'utf8')
  const runtimes = new RuntimeRegistry(appDir, resources)
  service = new DebugService(runtimes, resources, appDir, (event) => {
    events.push(event)
  })
})

afterAll(async () => {
  service?.stopAll()
  // Windows 下 gdb 释放临时目录有延迟，重试删除避免误报失败。
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      rmSync(projectRoot, { recursive: true, force: true })
      break
    } catch {
      await new Promise((r) => setTimeout(r, 300))
    }
  }
})

describe.skipIf(!runtimeReady)('DebugService 端到端（真实 gdb）', () => {
  it('启动调试、命中断点、读取变量与栈、单步、退出', async () => {
    const svc = service!
    // 断点设在第 5 行 (int s=a+b;)
    await svc.start({
      root: projectRoot,
      relativePath: 'main.c',
      breakpoints: [
        {
          relativePath: 'main.c',
          line: 5,
          enabled: true,
        },
      ],
    })

    const stopped = await waitFor(
      (e) => e.type === 'stopped' && e.reason === 'breakpoint-hit',
    )
    expect(stopped.frame?.line).toBe(5)
    expect(stopped.frame?.func).toBe('main')

    const locals = await svc.listLocalVariables()
    const a = locals.find((v) => v.name === 'a')
    const b = locals.find((v) => v.name === 'b')
    expect(a?.value).toBe('1')
    expect(b?.value).toBe('2')

    const frames = await svc.backtrace()
    expect(frames.length).toBeGreaterThan(0)
    expect(frames[0]?.func).toBe('main')

    // 单步一次：从第 5 行到第 6 行 (printf)
    events = []
    await svc.next()
    const stepped = await waitFor((e) => e.type === 'stopped')
    expect(stepped.frame?.line).toBeGreaterThanOrEqual(6)

    // 求值表达式
    const sum = await svc.evaluate('b')
    expect(sum).toBe('2')

    svc.stop()
    expect(svc.getStatus()).toBe('idle')
  }, 120_000)
})
