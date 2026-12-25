import { readFileSync } from 'node:fs'

export const HELPER_READY_TIMEOUT_MS = 15000
export const HELPER_READY_POLL_MS = 40

/**
 * 等待更新启动器用 Start-Process 拉起真正的安装助手并写入助手 PID（`<脚本>.ready`）。
 * 必须确认独立进程已经创建后再 app.quit()：只靠 detached:false 的直接子进程会被
 * Windows Job 对象（KILL_ON_JOB_CLOSE）在主进程退出时一并终止，更新安装从未执行。
 * `.ready` 内容为纯数字 PID 才算就绪；`error:...` 或超时都抛出可读错误，调用方不得退出。
 *
 * 本模块不依赖 electron，便于 vitest 直接测试。
 */
export async function waitForHelperReady(
  readyPath: string,
  timeoutMs = HELPER_READY_TIMEOUT_MS,
  pollMs = HELPER_READY_POLL_MS,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    let content = ''
    try {
      content = readFileSync(readyPath, 'utf8').trim()
    } catch {
      content = ''
    }
    if (content.startsWith('error:')) {
      const detail = content.slice('error:'.length).trim()
      throw new Error(
        `无法启动更新安装脚本${detail ? `：${detail}` : '，请稍后重试。'}`,
      )
    }
    if (/^\d+$/u.test(content)) return
    await new Promise((resolve) => setTimeout(resolve, Math.max(1, pollMs)))
  }
  throw new Error('启动更新安装脚本超时，请稍后重试。')
}
