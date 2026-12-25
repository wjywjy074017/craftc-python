import { useMemo, useState } from 'react'
import type { DebugStatus, StackFrame, VariableObject } from '../../shared/debug-types'
import type { DebugConsoleLine } from './useDebugSession'

export interface DebugPanelProps {
  status: DebugStatus
  message: string | null
  stack: StackFrame[]
  locals: VariableObject[]
  console: DebugConsoleLine[]
  stopReason: string | null
  canControl: boolean
  onContinue: () => void
  onStepOver: () => void
  onStepInto: () => void
  onStepOut: () => void
  onClearConsole: () => void
  onSendRaw: (command: string) => void
  onSelectFrame: (frame: StackFrame) => void
}

const STATUS_LABEL: Record<DebugStatus, string> = {
  idle: '未启动',
  starting: '准备中',
  ready: '就绪',
  running: '运行中',
  paused: '已暂停',
  exited: '已结束',
  error: '出错',
}

export function DebugPanel(props: DebugPanelProps) {
  const [expression, setExpression] = useState('')
  const [rawCommand, setRawCommand] = useState('')

  const grouped = useMemo(() => {
    const groups: Record<string, VariableObject[]> = {}
    for (const variable of props.locals) {
      const top = variable.name.split('.')[0] ?? variable.name
      ;(groups[top] ??= []).push(variable)
    }
    return Object.entries(groups)
  }, [props.locals])

  return (
    <section className="debug-panel" aria-label="调试面板">
      <div className="debug-toolbar">
        <span className={`debug-status debug-status-${props.status}`}>
          ● {STATUS_LABEL[props.status]}
          {props.stopReason ? ` · ${props.stopReason}` : ''}
        </span>
        <div className="debug-actions">
          <button onClick={props.onContinue} disabled={!props.canControl} title="继续 (F5)">
            ▶ 继续
          </button>
          <button onClick={props.onStepOver} disabled={!props.canControl} title="单步跳过 (F10)">
            ⤷ 跳过
          </button>
          <button onClick={props.onStepInto} disabled={!props.canControl} title="单步进入 (F11)">
            ↓ 进入
          </button>
          <button onClick={props.onStepOut} disabled={!props.canControl} title="单步跳出 (Shift+F11)">
            ↑ 跳出
          </button>
        </div>
      </div>

      {props.message && <div className="debug-message">{props.message}</div>}

      <div className="debug-columns">
        <div className="debug-col">
          <h4>调用栈</h4>
          {props.stack.length === 0 ? (
            <p className="debug-empty">暂停后显示调用栈</p>
          ) : (
            <ul className="debug-stack">
              {props.stack.map((frame) => (
                <li key={`${frame.level}-${frame.func}`}>
                  <button onClick={() => props.onSelectFrame(frame)} className="debug-frame">
                    <span className="debug-func">{frame.func || '?'}</span>
                    <span className="debug-loc">
                      {frame.file.split('/').pop()}:{frame.line}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="debug-col">
          <h4>局部变量</h4>
          {props.locals.length === 0 ? (
            <p className="debug-empty">暂停后显示变量</p>
          ) : (
            <table className="debug-vars">
              <tbody>
                {grouped.map(([name, items]) => (
                  <tr key={name}>
                    <td className="debug-var-name">{items.length === 1 ? name : `${name}.*`}</td>
                    <td className="debug-var-value">{items.map((it) => it.value).join(' ')}</td>
                    <td className="debug-var-type">{items[0]?.type ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <form
            className="debug-watch"
            onSubmit={(event) => {
              event.preventDefault()
              if (expression.trim()) {
                props.onSendRaw(`-data-evaluate-expression "${expression.trim()}"`)
                setExpression('')
              }
            }}
          >
            <input
              value={expression}
              onChange={(event) => setExpression(event.target.value)}
              placeholder="监视表达式，如 i 或 arr[0]"
            />
            <button type="submit">评估</button>
          </form>
        </div>
      </div>

      <div className="debug-console">
        <div className="debug-console-head">
          <span>MI 控制台</span>
          <button onClick={props.onClearConsole}>清屏</button>
        </div>
        <div className="debug-console-body">
          {props.console.length === 0 ? (
            <p className="debug-empty">调试输出将显示在这里</p>
          ) : (
            props.console.map((line, index) => (
              <pre key={index} className={`debug-line debug-line-${line.stream}`}>
                {line.text}
              </pre>
            ))
          )}
        </div>
        <form
          className="debug-console-input"
          onSubmit={(event) => {
            event.preventDefault()
            if (rawCommand.trim()) {
              props.onSendRaw(rawCommand.trim())
              setRawCommand('')
            }
          }}
        >
          <input
            value={rawCommand}
            onChange={(event) => setRawCommand(event.target.value)}
            placeholder="-thread-info 等 MI 命令"
          />
          <button type="submit">发送</button>
        </form>
      </div>
    </section>
  )
}
