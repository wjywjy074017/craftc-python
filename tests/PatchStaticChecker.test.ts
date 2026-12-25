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
})
