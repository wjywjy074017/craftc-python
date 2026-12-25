import { describe, expect, it } from 'vitest'
import {
  asTuple,
  getArray,
  getNum,
  getRecordTuple,
  getStr,
  parseMiLine,
  unescapeMi,
} from '../electron/core/GdbMiParser'

describe('parseMiLine', () => {
  it('解析结果记录 ^done', () => {
    const rec = parseMiLine('^done')
    expect(rec).toMatchObject({ kind: 'result', cls: 'done', token: null })
  })

  it('解析带 token 的结果记录 3^done', () => {
    const rec = parseMiLine('3^done,value="42"')
    expect(rec).toMatchObject({ kind: 'result', cls: 'done', token: 3 })
    if (rec?.kind === 'result') {
      expect(getStr(rec.values, 'value')).toBe('42')
    }
  })

  it('解析错误结果 ^error 并提取 msg', () => {
    const rec = parseMiLine('^error,msg="No symbol \\"x\\" in current context."')
    expect(rec).toMatchObject({ kind: 'result', cls: 'error' })
    if (rec?.kind === 'result') {
      expect(rec.errorMessage).toBe('No symbol "x" in current context.')
    }
  })

  it('解析异步 *stopped 断点命中并读取 frame', () => {
    const line =
      '*stopped,reason="breakpoint-hit",disp="keep",bkptno="1",frame={level="0",func="main",file="main.c",fullname="/p/main.c",line="7",addr="0x40154a"},signal-name="SIGTRAP"'
    const rec = parseMiLine(line)
    expect(rec).toMatchObject({ kind: 'notify', cls: 'stopped' })
    if (rec?.kind === 'notify') {
      expect(getStr(rec.values, 'reason')).toBe('breakpoint-hit')
      const frame = getRecordTuple(rec.values, 'frame')
      expect(frame).not.toBeNull()
      expect(getStr(frame ?? undefined, 'func')).toBe('main')
      expect(getNum(frame ?? undefined, 'line')).toBe(7)
    }
  })

  it('解析 +running 异步记录', () => {
    const rec = parseMiLine('+running')
    expect(rec).toMatchObject({ kind: 'exec', cls: 'running' })
  })

  it('解析 =thread-created 状态记录', () => {
    const rec = parseMiLine('=thread-created,id="1",group-id="i1"')
    expect(rec).toMatchObject({ kind: 'status', cls: 'thread-created' })
    if (rec?.kind === 'status') {
      expect(getStr(rec.values, 'id')).toBe('1')
    }
  })

  it('解析流记录 ~ 与 @', () => {
    const console1 = parseMiLine('~"Breakpoint 1 at 0x40154a: file main.c, line 7.\\n"')
    expect(console1).toMatchObject({ kind: 'stream', stream: 'console' })
    if (console1?.kind === 'stream') {
      expect(console1.payload).toBe('Breakpoint 1 at 0x40154a: file main.c, line 7.\n')
    }
    const target = parseMiLine('@"/home/p/\\u00e4\\u00f6\\u00fc\\n"')
    expect(target).toMatchObject({ kind: 'stream', stream: 'target' })
  })

  it('解析嵌套 list 与 tuple（thread-info）', () => {
    const line =
      '^done,threads=[{id="1",target-id="Thread 1",frame={level="0",func="main",line="7"},state="stopped"},{id="2",target-id="Thread 2",state="running"}],current-thread-id="1"'
    const rec = parseMiLine(line)
    expect(rec?.kind).toBe('result')
    if (rec?.kind === 'result') {
      const threads = getArray(rec.values, 'threads')
      expect(threads).not.toBeNull()
      expect(threads?.length).toBe(2)
      const first = threads?.[0]
      expect(getStr(first as never, 'id')).toBe('1')
      const frame = getRecordTuple(first as never, 'frame')
      expect(getNum(frame ?? undefined, 'line')).toBe(7)
      expect(getStr(rec.values, 'current-thread-id')).toBe('1')
    }
  })

  it('解析 -stack-list-frames 的 name=value 形式 list', () => {
    const line =
      '^done,stack=[frame={level="0",addr="0x40154a",func="main",file="t.c",line="5"},frame={level="1",func="__libc_start_main",file="libc.c",line="240"}]'
    const rec = parseMiLine(line)
    expect(rec?.kind).toBe('result')
    if (rec?.kind === 'result') {
      const stack = getArray(rec.values, 'stack')
      expect(stack?.length).toBe(2)
      // 每个 stack 元素是 [{name:'frame', value: tuple}]；取出内层 tuple。
      const frameTuple = getRecordTuple(asTuple(stack?.[0]) ?? undefined, 'frame')
      expect(getNum(frameTuple ?? undefined, 'level')).toBe(0)
      expect(getStr(frameTuple ?? undefined, 'func')).toBe('main')
      expect(getNum(frameTuple ?? undefined, 'line')).toBe(5)
    }
  })

  it('解析空 list ^done,bkpts=[]', () => {
    const rec = parseMiLine('^done,bkpts=[]')
    expect(rec?.kind).toBe('result')
    if (rec?.kind === 'result') {
      expect(getArray(rec.values, 'bkpts')).toEqual([])
    }
  })

  it('忽略空行与未标记噪声', () => {
    expect(parseMiLine('')).toBeNull()
    expect(parseMiLine('(gdb) ')).toBeNull()
  })

  it('数字值直接解析为 number', () => {
    const rec = parseMiLine('^done,argc="2",numchild=3')
    if (rec?.kind === 'result') {
      expect(getNum(rec.values, 'numchild')).toBe(3)
    }
  })

  it('字符串数字也能被 getNum 转换', () => {
    const rec = parseMiLine('^done,line="42"')
    if (rec?.kind === 'result') {
      expect(getNum(rec.values, 'line')).toBe(42)
    }
  })
})

describe('unescapeMi', () => {
  it('还原常见转义序列', () => {
    expect(unescapeMi('a\\nb')).toBe('a\nb')
    expect(unescapeMi('tab\\there')).toBe('tab\there')
    expect(unescapeMi('quote\\"x')).toBe('quote"x')
    expect(unescapeMi('back\\\\slash')).toBe('back\\slash')
  })
})
