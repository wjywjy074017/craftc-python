import { describe, expect, it } from 'vitest'
import {
  debugBreakpointsStorageKey,
  errorMessage,
  extractPythonTraceback,
  isCompilationEntryPath,
  parseStoredDebugBreakpoints,
  parseWorkspaceTabSnapshot,
  pathMatchesRelativePath,
  truncateStderrForAi,
} from '../src/utils'

describe('errorMessage', () => {
  it('清理 Electron IPC 错误包装', () => {
    expect(
      errorMessage(
        new Error(
          "Error invoking remote method 'workspace:create': Error: 同名文件或文件夹已存在。",
        ),
      ),
    ).toBe('同名文件或文件夹已存在。')
  })

  it('保留普通错误文本', () => {
    expect(errorMessage(new Error('普通错误'))).toBe('普通错误')
  })
})

describe('isCompilationEntryPath', () => {
  it('只把可运行的 C/C++ 源文件识别为编译入口', () => {
    expect(isCompilationEntryPath('main.c')).toBe(true)
    expect(isCompilationEntryPath('src/main.cpp')).toBe(true)
    expect(isCompilationEntryPath('include/main.h')).toBe(false)
    expect(isCompilationEntryPath('Main.java')).toBe(false)
    expect(isCompilationEntryPath('main.py')).toBe(false)
  })
})

describe('truncateStderrForAi', () => {
  it('超过三千字符时保留首尾各一千五百字符', () => {
    const stderr =
      'A'.repeat(1_500) + 'M'.repeat(500) + 'Z'.repeat(1_500)
    const result = truncateStderrForAi(stderr)

    expect(result.startsWith('A'.repeat(1_500))).toBe(true)
    expect(result.endsWith('Z'.repeat(1_500))).toBe(true)
    expect(result).toContain('中间已省略 500 个字符')
    expect(result).not.toContain('M'.repeat(500))
  })

  it('不超过三千字符时保持原样', () => {
    const stderr = 'error: ' + 'x'.repeat(2_993)
    expect(truncateStderrForAi(stderr)).toBe(stderr)
  })
})

describe('extractPythonTraceback', () => {
  it('从 PTY 混合输出中提取 Python 回溯并清理 ANSI 控制符', () => {
    const output = [
      '\x1b[32m程序开始\x1b[0m',
      'Traceback (most recent call last):',
      '  File "main.py", line 3, in <module>',
      '    turtle.forward(10)',
      "NameError: name 'turtle' is not defined",
      '',
    ].join('\n')
    const result = extractPythonTraceback(output)
    expect(result).toContain('Traceback (most recent call last):')
    expect(result).toContain("NameError: name 'turtle' is not defined")
    expect(result).not.toContain('\x1b[')
  })

  it('回退提取最后一行异常', () => {
    expect(
      extractPythonTraceback('程序开始\nZeroDivisionError: division by zero\n'),
    ).toBe('ZeroDivisionError: division by zero')
  })
})

describe('parseWorkspaceTabSnapshot', () => {
  it('过滤已删除文件并修正失效的活动 Tab', () => {
    const snapshot = parseWorkspaceTabSnapshot(
      JSON.stringify({
        tabs: ['main.c', 'deleted.c', 'main.c', 'README.md'],
        activePath: 'deleted.c',
      }),
      ['main.c', 'README.md'],
    )

    expect(snapshot).toEqual({
      tabs: ['main.c', 'README.md'],
      activePath: 'main.c',
    })
  })

  it('拒绝损坏或空快照', () => {
    expect(parseWorkspaceTabSnapshot('{bad', ['main.c'])).toBeNull()
    expect(
      parseWorkspaceTabSnapshot(
        JSON.stringify({ tabs: ['deleted.c'], activePath: 'deleted.c' }),
        ['main.c'],
      ),
    ).toBeNull()
  })
})

describe('pathMatchesRelativePath', () => {
  it('匹配调试器返回的 Windows 绝对路径', () => {
    expect(
      pathMatchesRelativePath(
        'src/main.c',
        'D:\\Projects\\Demo\\src\\main.c',
      ),
    ).toBe(true)
    expect(pathMatchesRelativePath('src/main.c', 'src/other.c')).toBe(false)
  })
})

describe('parseStoredDebugBreakpoints', () => {
  it('只恢复当前工程存在的 C/C++ 断点并去重排序', () => {
    const result = parseStoredDebugBreakpoints(
      JSON.stringify([
        { relativePath: 'src/main.c', line: 9, enabled: true },
        { relativePath: 'src/main.c', line: 9, enabled: true },
        { relativePath: 'Main.java', line: 4, enabled: true },
        { relativePath: 'deleted.cpp', line: 2, enabled: true },
        { relativePath: 'src/util.h', line: 3, enabled: false },
      ]),
      ['src/main.c', 'Main.java', 'src/util.h'],
    )

    expect(result).toEqual([
      { relativePath: 'src/main.c', line: 9, enabled: true },
      { relativePath: 'src/util.h', line: 3, enabled: false },
    ])
  })

  it('缓存键按工程隔离', () => {
    expect(debugBreakpointsStorageKey('A')).not.toBe(
      debugBreakpointsStorageKey('B'),
    )
  })
})
