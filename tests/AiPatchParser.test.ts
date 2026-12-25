import { describe, expect, it } from 'vitest'
import { parseAiPatches } from '../electron/core/AiPatchParser'

describe('parseAiPatches', () => {
  it('只接受带语言标记的代码块', () => {
    const result = parseAiPatches(
      '说明\n\n```c\nint main(void) { return 0; }\n```',
      'main.c',
    )
    expect(result.patches).toHaveLength(1)
    expect(result.patches[0]?.relativePath).toBe('main.c')
    expect(result.patches[0]?.language).toBe('c')
  })

  it('丢弃缺失语言标记的覆盖内容', () => {
    const result = parseAiPatches(
      '```\nint main(void) { return 0; }\n```',
      'main.c',
    )
    expect(result.patches).toEqual([])
    expect(result.warning).toContain('未找到带语言标记')
  })

  it('拒绝与激活文件语言不匹配的代码', () => {
    const result = parseAiPatches(
      '```python\nprint("wrong")\n```',
      'main.cpp',
    )
    expect(result.patches).toEqual([])
    expect(result.warning).toContain('不匹配')
  })

  it('支持带目录的多文件补丁', () => {
    const result = parseAiPatches(
      [
        '### FILE: src/main.c',
        '```c',
        '#include "calc.h"',
        'int main(void) { return add(1, 2); }',
        '```',
        '',
        '### FILE: src/calc.h',
        '```c',
        'int add(int a, int b);',
        '```',
      ].join('\n'),
      'src/main.c',
    )
    expect(result.patches.map((patch) => patch.relativePath)).toEqual([
      'src/main.c',
      'src/calc.h',
    ])
  })

  it('生成任务允许显式多语言文件', () => {
    const result = parseAiPatches(
      [
        '### FILE: src/App.java',
        '```java',
        'public class App {}',
        '```',
        '### FILE: client.py',
        '```python',
        'print("client")',
        '```',
      ].join('\n'),
      'main.c',
      true,
    )
    expect(result.patches.map((patch) => patch.relativePath)).toEqual([
      'src/App.java',
      'client.py',
    ])
  })
})
