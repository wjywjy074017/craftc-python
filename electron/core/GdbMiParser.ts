// 解析 gdb/MI 协议行：把一行原始 MI 输出转成结构化对象（纯函数，无副作用）。
// 设计参考：GDB MI 手册「Out-of-Band Records」与「Results」。
// 与 CompilerDiagnostics 一样保持纯函数、零依赖，便于单测覆盖。
import type {
  MiAsyncRecord,
  MiParsed,
  MiRecord,
  MiResultClass,
  MiResultRecord,
  MiStreamRecord,
  MiValue,
} from '../../shared/debug-types'

const STREAM_PREFIX: Record<string, MiStreamRecord['stream']> = {
  '~': 'console',
  '@': 'target',
  '&': 'log',
  $: 'output',
}

const RESULT_CLASSES = new Set(['done', 'running', 'connected', 'error'])

/**
 * 解析一行 MI 输出。
 * @param line 单行（不含换行符）
 * @returns 结构化结果；空行或未标记噪声返回 null。
 */
export function parseMiLine(line: string): MiParsed | null {
  const text = line.replace(/\r$/, '')
  if (text.length === 0) return null

  // 可选 token 前缀（如 "1^done"、"2=stopped"）
  let token: number | null = null
  let rest = text
  const tokenMatch = rest.match(/^(\d+)(.*)$/)
  if (tokenMatch) {
    token = Number(tokenMatch[1])
    rest = tokenMatch[2] ?? ''
    if (rest.length === 0) return null
  }

  const marker = rest[0] as string

  // 流记录：~console  @target  &log  $output
  if (Object.prototype.hasOwnProperty.call(STREAM_PREFIX, marker)) {
    const lexer = new Lexer(rest.slice(1))
    const raw = lexer.readQuoted()
    return {
      kind: 'stream',
      stream: STREAM_PREFIX[marker]!,
      payload: unescapeMi(raw),
    }
  }

  // 结果记录：^done / ^running / ^error,msg="..." / ^connected
  if (marker === '^') {
    return parseResult(rest.slice(1), token)
  }

  // 异步记录：+exec  =status  *notify
  if (marker === '+' || marker === '=' || marker === '*') {
    const kind: MiAsyncRecord['kind'] =
      marker === '+' ? 'exec' : marker === '=' ? 'status' : 'notify'
    return parseAsyncBody(kind, rest.slice(1), token)
  }

  // 未标记的控制输出（如 "(gdb)" 提示符），忽略
  return null
}

function parseResult(body: string, token: number | null): MiResultRecord | null {
  const splitIdx = body.indexOf(',')
  const clsRaw = splitIdx === -1 ? body : body.slice(0, splitIdx)
  const cls = clsRaw as MiResultClass
  if (!RESULT_CLASSES.has(cls)) return null
  const rest = splitIdx === -1 ? '' : body.slice(splitIdx + 1)

  if (cls === 'error') {
    const recs = rest.length > 0 ? parseValueList(rest) : []
    const msg = getStr(recs, 'msg')
    return {
      kind: 'result',
      token,
      cls: 'error',
      errorMessage: msg ?? rest,
      values: recs.length ? recs : undefined,
    }
  }

  const values = rest.length > 0 ? parseValueList(rest) : undefined
  return { kind: 'result', token, cls, values }
}

function parseAsyncBody(
  kind: MiAsyncRecord['kind'],
  body: string,
  token: number | null,
): MiAsyncRecord {
  const splitIdx = body.indexOf(',')
  const cls = splitIdx === -1 ? body : body.slice(0, splitIdx)
  const rest = splitIdx === -1 ? '' : body.slice(splitIdx + 1)
  const values = rest.length > 0 ? parseValueList(rest) : []
  return { kind, cls, values, token: token ?? undefined }
}

/** 解析逗号分隔结果列表：name=value,name2=value2,... */
function parseValueList(input: string): MiRecord[] {
  const records: MiRecord[] = []
  const lexer = new Lexer(input)
  while (!lexer.eof()) {
    const name = lexer.readName()
    if (name === null) break
    if (!lexer.expect('=')) break
    const value = lexer.readValue()
    records.push({ name, value })
    if (!lexer.expect(',')) break
  }
  return records
}

/** 递归下降词法/语法分析器，处理 MI 的转义字符串、tuple、list、数字。 */
class Lexer {
  private pos = 0
  constructor(private readonly src: string) {}

  eof(): boolean {
    return this.pos >= this.src.length
  }

  private peek(): string {
    return this.src[this.pos] ?? ''
  }

  private skipWs(): void {
    while (this.pos < this.src.length && /\s/.test(this.peek())) this.pos++
  }

  expect(ch: string): boolean {
    this.skipWs()
    if (this.peek() === ch) {
      this.pos++
      return true
    }
    return false
  }

  readName(): string | null {
    this.skipWs()
    const m = /^[A-Za-z0-9_.-]+/.exec(this.src.slice(this.pos))
    if (!m) return null
    this.pos += m[0].length
    return m[0]
  }

  readValue(): MiValue {
    this.skipWs()
    const c = this.peek()
    if (c === '"') return unescapeMi(this.readQuoted())
    if (c === '{') return this.readTuple()
    if (c === '[') return this.readList()
    const num = /^-?\d+/.exec(this.src.slice(this.pos))
    if (num) {
      this.pos += num[0].length
      return Number(num[0])
    }
    return ''
  }

  /** 读取引号包裹的原始字符串（不在此处反转义，交由调用方决定）。 */
  readQuoted(): string {
    if (this.peek() !== '"') return ''
    this.pos++
    let out = ''
    while (this.pos < this.src.length) {
      const ch = this.peek()
      if (ch === '"') {
        this.pos++
        return out
      }
      if (ch === '\\') {
        const nxt = this.src[this.pos + 1] ?? ''
        out += '\\' + nxt
        this.pos += 2
        continue
      }
      out += ch
      this.pos++
    }
    return out
  }

  private readTuple(): MiRecord[] {
    this.pos++ // {
    const recs: MiRecord[] = []
    this.skipWs()
    if (this.peek() === '}') {
      this.pos++
      return recs
    }
    while (!this.eof()) {
      const name = this.readName()
      if (name === null) break
      if (!this.expect('=')) break
      recs.push({ name, value: this.readValue() })
      if (this.expect(',')) continue
      if (this.peek() === '}') {
        this.pos++
        return recs
      }
      break
    }
    // 容错：吞掉收尾的 }
    if (this.peek() === '}') this.pos++
    return recs
  }

  private readList(): MiValue[] {
    this.pos++ // [
    const items: MiValue[] = []
    this.skipWs()
    if (this.peek() === ']') {
      this.pos++
      return items
    }
    while (!this.eof()) {
      // list 元素可能是 name=value（如 frame={...}）或裸值（如 {id=..} / "x"）
      const save = this.pos
      const name = this.readName()
      if (name !== null && this.peek() === '=') {
        this.pos++ // 消耗 =
        const value = this.readValue()
        // 以 [{name, value}] 形式返回，等价于单元素 tuple。
        items.push([{ name, value }])
      } else {
        this.pos = save
        items.push(this.readValue())
      }
      if (this.expect(',')) continue
      if (this.peek() === ']') {
        this.pos++
        return items
      }
      break
    }
    if (this.peek() === ']') this.pos++
    return items
  }
}

/** 把 MI 字符串中的 \n \t \r \\" \\ 等转义还原为真实字符。 */
export function unescapeMi(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (ch === '\\' && i + 1 < raw.length) {
      const nxt = raw[++i]
      if (nxt === 'n') out += '\n'
      else if (nxt === 'r') out += '\r'
      else if (nxt === 't') out += '\t'
      else if (nxt === '"') out += '"'
      else if (nxt === '\\') out += '\\'
      else out += nxt
      continue
    }
    out += ch
  }
  return out
}

// ---- 便捷读取器 ----

export function getRecord(
  values: MiRecord[] | undefined,
  name: string,
): MiRecord | undefined {
  return values?.find((v) => v.name === name)
}

/** 取一个名为 name 的 tuple（值形态为 MiRecord[]）。 */
export function getRecordTuple(
  values: MiRecord[] | undefined,
  name: string,
): MiRecord[] | null {
  const rec = getRecord(values, name)
  if (Array.isArray(rec?.value) && looksLikeTuple(rec.value as MiValue[])) {
    return rec!.value as unknown as MiRecord[]
  }
  return null
}

export function getArray(
  values: MiRecord[] | undefined,
  name: string,
): MiValue[] | null {
  const rec = getRecord(values, name)
  return Array.isArray(rec?.value) && !looksLikeTuple(rec.value as MiValue[])
    ? (rec!.value as MiValue[])
    : null
}

export function getStr(
  values: MiRecord[] | undefined,
  name: string,
): string | undefined {
  const rec = getRecord(values, name)
  return typeof rec?.value === 'string' ? rec.value : undefined
}

export function getNum(
  values: MiRecord[] | undefined,
  name: string,
): number | undefined {
  const rec = getRecord(values, name)
  if (typeof rec?.value === 'number') return rec.value
  if (typeof rec?.value === 'string' && /^-?\d+$/.test(rec.value))
    return Number(rec.value)
  return undefined
}

/** 数组元素若全部是 {name,value} 形态，则视为 tuple 而非 list。 */
function looksLikeTuple(items: MiValue[]): boolean {
  if (items.length === 0) return false
  return items.every(
    (it) =>
      typeof it === 'object' &&
      !Array.isArray(it) &&
      'name' in (it as MiRecord) &&
      'value' in (it as MiRecord),
  )
}

/** 若一个 MiValue 实际是 tuple（键值对数组），返回其记录数组，否则 null。 */
export function asTuple(value: MiValue | undefined): MiRecord[] | null {
  if (Array.isArray(value) && looksLikeTuple(value as MiValue[])) {
    return value as unknown as MiRecord[]
  }
  return null
}
