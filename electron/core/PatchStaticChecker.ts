import type { ParsedAiPatch } from './AiPatchParser'

export interface StaticPatchCheckResult {
  valid: boolean
  error: string | null
}

function checkBalancedDelimiters(
  code: string,
  hashLineComments: boolean,
): string | null {
  const stack: string[] = []
  const pairs: Record<string, string> = {
    ')': '(',
    ']': '[',
    '}': '{',
  }
  let quote: "'" | '"' | '`' | null = null
  let lineComment = false
  let blockComment = false
  let escaped = false

  for (let index = 0; index < code.length; index += 1) {
    const current = code[index]!
    const next = code[index + 1]

    if (lineComment) {
      if (current === '\n') lineComment = false
      continue
    }
    if (blockComment) {
      if (current === '*' && next === '/') {
        blockComment = false
        index += 1
      }
      continue
    }
    if (quote) {
      if (escaped) {
        escaped = false
      } else if (current === '\\') {
        escaped = true
      } else if (current === quote) {
        quote = null
      }
      continue
    }
    if (current === '/' && next === '/') {
      lineComment = true
      index += 1
      continue
    }
    if (hashLineComments && current === '#') {
      lineComment = true
      continue
    }
    if (current === '/' && next === '*') {
      blockComment = true
      index += 1
      continue
    }
    if (current === "'" || current === '"' || current === '`') {
      quote = current
      continue
    }
    if (current === '(' || current === '[' || current === '{') {
      stack.push(current)
    } else if (current === ')' || current === ']' || current === '}') {
      if (stack.pop() !== pairs[current]) {
        return `出现未配对的 ${current}`
      }
    }
  }

  if (quote) return '字符串引号未闭合'
  if (blockComment) return '块注释未闭合'
  if (stack.length > 0) {
    return `缺少与 ${stack.at(-1)} 对应的闭合符号`
  }
  return null
}

function checkPythonIndentation(code: string): string | null {
  const lines = code.split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!
    const indentation = line.match(/^[ \t]*/)?.[0] ?? ''
    if (indentation.includes('\t')) {
      return `第 ${index + 1} 行缩进包含 Tab`
    }
  }
  return null
}

/**
 * Python 专用分隔符/引号检查：正确识别三引号文档字符串与单行字符串，
 * 避免 turtle / tkinter 脚本中的文档字符串被误判为未闭合引号。
 */
function checkPythonDelimiters(code: string): string | null {
  const stack: string[] = []
  const pairs: Record<string, string> = {
    ')': '(',
    ']': '[',
    '}': '{',
  }
  let index = 0
  while (index < code.length) {
    const current = code[index]!
    if (current === '#') {
      while (index < code.length && code[index] !== '\n') index += 1
      continue
    }
    if (current === '"' || current === "'") {
      const triple = code.startsWith(current.repeat(3), index)
      const quote = triple ? current.repeat(3) : current
      index += quote.length
      let closed = false
      while (index < code.length) {
        if (code[index] === '\\') {
          index += 2
          continue
        }
        if (code.startsWith(quote, index)) {
          index += quote.length
          closed = true
          break
        }
        if (!triple && (code[index] === '\n' || code[index] === '\r')) {
          return '字符串引号未闭合'
        }
        index += 1
      }
      if (!closed) {
        return triple ? '三引号字符串未闭合' : '字符串引号未闭合'
      }
      continue
    }
    if (current === '(' || current === '[' || current === '{') {
      stack.push(current)
    } else if (current === ')' || current === ']' || current === '}') {
      if (stack.pop() !== pairs[current]) {
        return `出现未配对的 ${current}`
      }
    }
    index += 1
  }
  if (stack.length > 0) {
    return `缺少与 ${stack.at(-1)} 对应的闭合符号`
  }
  return null
}

export function checkPatchStatics(
  patches: ParsedAiPatch[],
): StaticPatchCheckResult {
  for (const patch of patches) {
    if (!patch.code.trim()) {
      return { valid: false, error: `${patch.relativePath} 内容为空。` }
    }
    if (
      patch.code.includes('\ufffd') ||
      patch.code.includes('\0') ||
      patch.code.includes('```')
    ) {
      return {
        valid: false,
        error: `${patch.relativePath} 包含损坏字符或未清理的代码围栏。`,
      }
    }
    if (patch.language === 'python') {
      const indentationError = checkPythonIndentation(patch.code)
      if (indentationError) {
        return {
          valid: false,
          error: `${patch.relativePath}：${indentationError}。`,
        }
      }
    }
    const balanceError =
      patch.language === 'python'
        ? checkPythonDelimiters(patch.code)
        : checkBalancedDelimiters(patch.code, false)
    if (balanceError) {
      return {
        valid: false,
        error: `${patch.relativePath}：${balanceError}，已阻止覆盖。`,
      }
    }
  }
  return { valid: true, error: null }
}
