// 调试功能共享类型定义（v0.4.0 调试器 M1）
// 仅新增，不改动既有 shared/types.ts，保证旧功能类型面不变。

export type DebugLanguage = 'c' | 'cpp'
export type DebugStatus =
  | 'idle'
  | 'starting'
  | 'ready'
  | 'running'
  | 'paused'
  | 'exited'
  | 'error'

export interface DebugSessionInfo {
  status: DebugStatus
  executable?: string
  message?: string
}

export interface Breakpoint {
  id: number
  file: string
  relativePath: string
  line: number
  enabled: boolean
  verified: boolean
}

export interface StackFrame {
  level: number
  func: string
  file: string
  line: number
}

export interface VariableObject {
  name: string
  value: string
  type: string
  numChildren: number
}

export interface StopEvent {
  reason:
    | 'breakpoint-hit'
    | 'end-stepping-range'
    | 'function-finished'
    | 'signal-received'
    | 'exited-normally'
    | 'exited'
    | 'disconnect'
    | string
  frame?: StackFrame
  exitCode?: number
  signalName?: string
}

// ---- 主进程 ⇄ 渲染层调试 IPC 事件与请求负载 ----

export interface DebugEvent {
  type:
    | 'status'
    | 'stopped'
    | 'running'
    | 'console'
    | 'target'
    | 'breakpoint'
    | 'error'
    | 'exited'
  status?: DebugStatus
  reason?: string
  frame?: StackFrame | null
  exitCode?: number | null
  data?: string
  breakpoint?: Breakpoint
  message?: string
}

export interface DebugStartPayload {
  relativePath: string
  breakpoints: Array<{
    relativePath: string
    line: number
    enabled: boolean
  }>
}

export interface DebugBreakpointRequest {
  relativePath: string
  line: number
}

// ---- MI 协议解析层的结构化产物 ----

export type MiValue =
  | string
  | number
  | MiRecord[]
  | MiValue[]

export interface MiRecord {
  name: string
  value: MiValue
}

export type MiResultClass = 'done' | 'running' | 'connected' | 'error'

export interface MiResultRecord {
  kind: 'result'
  token: number | null
  cls: MiResultClass
  /** ^error 时的 msg 字段 */
  errorMessage?: string
  /** 结果负载（done/connected 的 value 列表） */
  values?: MiRecord[]
}

export interface MiAsyncRecord {
  kind: 'exec' | 'status' | 'notify'
  cls: string
  values: MiRecord[]
  token?: number
}

export interface MiStreamRecord {
  kind: 'stream'
  stream: 'record' | 'console' | 'target' | 'log' | 'output'
  payload: string
}

export type MiParsed =
  | MiResultRecord
  | MiAsyncRecord
  | MiStreamRecord
