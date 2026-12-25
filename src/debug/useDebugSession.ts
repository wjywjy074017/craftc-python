import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  Breakpoint,
  DebugEvent,
  DebugStatus,
  StackFrame,
  VariableObject,
} from '../../shared/debug-types'
import {
  debugBreakpointsStorageKey,
  parseStoredDebugBreakpoints,
} from '../utils'

export interface DebugConsoleLine {
  stream: 'console' | 'target' | 'error'
  text: string
}

export interface UseDebugSessionResult {
  status: DebugStatus
  message: string | null
  breakpoints: Breakpoint[]
  stack: StackFrame[]
  locals: VariableObject[]
  console: DebugConsoleLine[]
  stopReason: string | null
  currentFrame: StackFrame | null
  selectFrame: (frame: StackFrame) => void
  start: (relativePath: string, breakpoints: Breakpoint[]) => Promise<void>
  stop: () => Promise<void>
  doContinue: () => Promise<void>
  stepOver: () => Promise<void>
  stepInto: () => Promise<void>
  stepOut: () => Promise<void>
  toggleBreakpoint: (relativePath: string, line: number) => Promise<void>
  evaluate: (expression: string) => Promise<string>
  sendRaw: (command: string) => Promise<void>
  clearConsole: () => void
  setMessage: (message: string | null) => void
}

const MAX_CONSOLE_LINES = 400

export function useDebugSession(
  projectRoot: string,
  availablePaths: string[],
): UseDebugSessionResult {
  const [status, setStatusState] = useState<DebugStatus>('idle')
  const [message, setMessage] = useState<string | null>(null)
  const [breakpoints, setBreakpoints] = useState<Breakpoint[]>([])
  const [stack, setStack] = useState<StackFrame[]>([])
  const [locals, setLocals] = useState<VariableObject[]>([])
  const [consoleLines, setConsoleLines] = useState<DebugConsoleLine[]>([])
  const [stopReason, setStopReason] = useState<string | null>(null)
  const breakpointsRef = useRef<Breakpoint[]>([])
  breakpointsRef.current = breakpoints
  const availablePathsRef = useRef(availablePaths)
  availablePathsRef.current = availablePaths
  const breakpointsHydratedRef = useRef(false)

  const appendConsole = useCallback(
    (stream: DebugConsoleLine['stream'], text: string) => {
      if (!text) return
      setConsoleLines((current) => {
        const next = [...current, { stream, text }]
        return next.length > MAX_CONSOLE_LINES
          ? next.slice(next.length - MAX_CONSOLE_LINES)
          : next
      })
    },
    [],
  )

  const refreshState = useCallback(async () => {
    try {
      const [frames, variables] = await Promise.all([
        window.craftc.debug.backtrace(),
        window.craftc.debug.locals(),
      ])
      setStack(frames)
      setLocals(variables)
    } catch {
      // 状态刷新失败不阻断调试，仅保留上一次快照。
    }
  }, [])

  useEffect(() => {
    const off = window.craftc.debug.onEvent((event: DebugEvent) => {
      switch (event.type) {
        case 'status':
          if (event.status) setStatusState(event.status)
          if (event.message !== undefined) setMessage(event.message)
          break
        case 'stopped':
          setStatusState('paused')
          setStopReason(event.reason ?? 'paused')
          void refreshState()
          break
        case 'running':
          setStatusState('running')
          setStopReason(null)
          setStack([])
          setLocals([])
          break
        case 'exited':
          setStatusState('exited')
          setStopReason(event.reason ?? 'exited')
          setStack([])
          setLocals([])
          break
        case 'breakpoint':
          if (event.breakpoint) {
            const bp = event.breakpoint
            setBreakpoints((current) => {
              const index = current.findIndex(
                (item) =>
                  item.id === bp.id ||
                  (item.relativePath === bp.relativePath &&
                    item.line === bp.line),
              )
              if (index === -1) return [...current, bp]
              const next = [...current]
              next[index] = {
                ...bp,
                relativePath:
                  next[index]?.relativePath ?? bp.relativePath,
              }
              return next
            })
          }
          break
        case 'console':
          appendConsole('console', event.data ?? '')
          break
        case 'target':
          appendConsole('target', event.data ?? '')
          break
        case 'error':
          if (event.data) appendConsole('error', event.data)
          else if (event.message) setMessage(event.message)
          break
      }
    })
    return off
  }, [appendConsole, refreshState])

  useEffect(() => {
    let cancelled = false
    breakpointsHydratedRef.current = false
    const previous = breakpointsRef.current
    setBreakpoints([])
    for (const breakpoint of previous) {
      void window.craftc.debug
        .removeBreakpoint(breakpoint.id)
        .catch(() => undefined)
    }

    if (!projectRoot) {
      breakpointsHydratedRef.current = true
      return
    }

    let stored: ReturnType<typeof parseStoredDebugBreakpoints> = []
    try {
      stored = parseStoredDebugBreakpoints(
        window.localStorage.getItem(
          debugBreakpointsStorageKey(projectRoot),
        ),
        availablePathsRef.current,
      )
    } catch {
      stored = []
    }

    void Promise.all(
      stored.map((breakpoint) =>
        window.craftc.debug.setBreakpoint(breakpoint),
      ),
    )
      .then((created) => {
        if (cancelled) {
          for (const breakpoint of created) {
            void window.craftc.debug
              .removeBreakpoint(breakpoint.id)
              .catch(() => undefined)
          }
          return
        }
        setBreakpoints(created)
      })
      .catch((error) => {
        if (!cancelled) {
          setMessage(
            `恢复断点失败：${error instanceof Error ? error.message : String(error)}`,
          )
        }
      })
      .finally(() => {
        if (!cancelled) breakpointsHydratedRef.current = true
      })

    return () => {
      cancelled = true
    }
  }, [projectRoot])

  useEffect(() => {
    if (!projectRoot || !breakpointsHydratedRef.current) return
    try {
      window.localStorage.setItem(
        debugBreakpointsStorageKey(projectRoot),
        JSON.stringify(
          breakpoints.map((breakpoint) => ({
            relativePath: breakpoint.relativePath,
            line: breakpoint.line,
            enabled: breakpoint.enabled,
          })),
        ),
      )
    } catch {
      // 断点偏好保存失败不影响当前调试会话。
    }
  }, [breakpoints, projectRoot])

  // 状态可能被外部重启，初始化一次。
  useEffect(() => {
    void window.craftc.debug
      .getStatus()
      .then((value) => setStatusState(value))
      .catch(() => undefined)
  }, [])

  const start = useCallback(
    async (relativePath: string, breakpoints: Breakpoint[]) => {
      setStack([])
      setLocals([])
      setStopReason(null)
      setConsoleLines([])
      setStatusState('starting')
      const payload = breakpoints.map((item) => ({
        relativePath: item.relativePath,
        line: item.line,
        enabled: item.enabled,
      }))
      setBreakpoints(
        payload.map((item, index) => ({
          id: index + 1,
          file: item.relativePath,
          relativePath: item.relativePath,
          line: item.line,
          enabled: item.enabled,
          verified: false,
        })),
      )
      try {
        await window.craftc.debug.start({
          relativePath,
          breakpoints: payload,
        })
      } catch (error) {
        setStatusState('error')
        setMessage(error instanceof Error ? error.message : String(error))
      }
    },
    [],
  )

  const stop = useCallback(async () => {
    await window.craftc.debug.stop().catch(() => undefined)
    setStack([])
    setLocals([])
    setStopReason(null)
    setStatusState('idle')
  }, [])

  const guard = useCallback(
    async (action: () => Promise<void>) => {
      try {
        await action()
      } catch (error) {
        setMessage(error instanceof Error ? error.message : String(error))
      }
    },
    [],
  )

  const doContinue = useCallback(
    () => guard(() => window.craftc.debug.continueExecution()),
    [guard],
  )
  const stepOver = useCallback(() => guard(() => window.craftc.debug.next()), [guard])
  const stepInto = useCallback(() => guard(() => window.craftc.debug.step()), [guard])
  const stepOut = useCallback(() => guard(() => window.craftc.debug.finish()), [guard])

  const toggleBreakpoint = useCallback(
    async (relativePath: string, line: number) => {
      const existing = breakpoints.find(
        (item) =>
          item.relativePath === relativePath && item.line === line,
      )
      if (existing) {
        setBreakpoints((current) =>
          current.filter(
            (item) =>
              !(
                item.relativePath === relativePath &&
                item.line === line
              ),
          ),
        )
        await window.craftc.debug
          .removeBreakpoint(existing.id)
          .catch(() => undefined)
        return
      }
      try {
        const created = await window.craftc.debug.setBreakpoint({
          relativePath,
          line,
        })
        setBreakpoints((current) => [
          ...current.filter(
            (item) =>
              !(
                item.relativePath === relativePath &&
                item.line === line
              ),
          ),
          { ...created, relativePath },
        ])
      } catch (error) {
        setMessage(error instanceof Error ? error.message : String(error))
      }
    },
    [breakpoints],
  )

  const evaluate = useCallback(
    (expression: string) => window.craftc.debug.evaluate(expression),
    [],
  )

  const sendRaw = useCallback(
    async (command: string) => {
      appendConsole('console', `(${command})\n`)
      try {
        const result = await window.craftc.debug.sendRaw(command)
        appendConsole('console', `${result}\n`)
      } catch (error) {
        appendConsole('error', `${error instanceof Error ? error.message : String(error)}\n`)
      }
    },
    [appendConsole],
  )

  const clearConsole = useCallback(() => setConsoleLines([]), [])

  const setMessageExternal = useCallback((msg: string | null) => setMessage(msg), [])

  const currentFrame = stack[0] ?? null

  const selectFrame = useCallback((frame: StackFrame) => {
    // 切换当前栈帧视角（编辑器会根据 currentFrame.line 高亮）
    // 由于 currentFrame 从 stack[0] 派生，这里通过移动该帧到数组头部实现。
    setStack((current) => {
      const idx = current.findIndex(
        (item) => item.level === frame.level && item.func === frame.func,
      )
      if (idx <= 0) return current
      const next = [...current]
      const [item] = next.splice(idx, 1)
      if (item) next.unshift(item)
      return next
    })
  }, [])

  return {
    status,
    message,
    breakpoints,
    stack,
    locals,
    console: consoleLines,
    stopReason,
    currentFrame,
    selectFrame,
    start,
    stop,
    doContinue,
    stepOver,
    stepInto,
    stepOut,
    toggleBreakpoint,
    evaluate,
    sendRaw,
    clearConsole,
    setMessage: setMessageExternal,
  }
}
