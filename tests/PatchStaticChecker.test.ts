import { describe, expect, it } from 'vitest'
import { checkPatchStatics } from '../electron/core/PatchStaticChecker'

describe('checkPatchStatics', () => {
  it('接受结构完整的 C 补丁', () => {
    expect(
      checkPatchStatics([
        {
          relativePath: 'main.c',
          language: 'c',
          code: 'int main(void) { return 0; }\n',
        },
      ]).valid,
    ).toBe(true)
  })

  it('阻止缺失大括号的覆盖', () => {
    const result = checkPatchStatics([
      {
        relativePath: 'main.cpp',
        language: 'cpp',
        code: 'int main() { return 0;\n',
      },
    ])
    expect(result.valid).toBe(false)
    expect(result.error).toContain('闭合')
  })

  it('阻止 Python 使用 Tab 混合缩进', () => {
    const result = checkPatchStatics([
      {
        relativePath: 'main.py',
        language: 'python',
        code: 'def main():\n\tprint("bad")\n',
      },
    ])
    expect(result.valid).toBe(false)
    expect(result.error).toContain('Tab')
  })

  it('接受包含三引号文档字符串和 turtle 调用的 Python 补丁', () => {
    const code = [
      '"""用 turtle 画一个带 "引号" 和 (括号) 的图形。"""',
      'import turtle',
      '',
      'def draw():',
      '    turtle.forward(100)',
      '    turtle.done()',
      '',
      'if __name__ == "__main__":',
      '    draw()',
      '',
    ].join('\n')
    expect(
      checkPatchStatics([
        {
          relativePath: 'main.py',
          language: 'python',
          code,
        },
      ]).valid,
    ).toBe(true)
  })

  it('阻止未闭合的 Python 三引号字符串', () => {
    const result = checkPatchStatics([
      {
        relativePath: 'main.py',
        language: 'python',
        code: '"""未闭合\nprint("bad")\n',
      },
    ])
    expect(result.valid).toBe(false)
    expect(result.error).toContain('三引号')
  })
})
