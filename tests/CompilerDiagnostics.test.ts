import { describe, expect, it } from 'vitest'
import { parseCompilerDiagnostics } from '../electron/core/CompilerDiagnostics'

describe('parseCompilerDiagnostics', () => {
  it('解析 GCC Windows 绝对路径与列号', () => {
    const result = parseCompilerDiagnostics(
      "C:\\project\\main.c:4:29: error: expected ';' before 'return'",
      'c',
      'C:\\project',
    )
    expect(result).toEqual([
      {
        file: 'main.c',
        line: 4,
        column: 29,
        severity: 'error',
        message: "expected ';' before 'return'",
      },
    ])
  })

  it('解析 Java 无列号诊断', () => {
    const result = parseCompilerDiagnostics(
      'D:\\App\\src\\Main.java:8: error: cannot find symbol',
      'java',
      'D:\\App',
    )
    expect(result[0]).toMatchObject({
      file: 'src/Main.java',
      line: 8,
      column: null,
      severity: 'error',
    })
  })

  it('解析 Python 文件和语法错误', () => {
    const result = parseCompilerDiagnostics(
      [
        '  File "D:\\App\\main.py", line 3',
        '    print("x"',
        '         ^',
        'SyntaxError: \'(\' was never closed',
      ].join('\n'),
      'python',
      'D:\\App',
    )
    expect(result[0]).toMatchObject({
      file: 'main.py',
      line: 3,
      severity: 'error',
    })
    expect(result[0]?.message).toContain('SyntaxError')
  })
})
