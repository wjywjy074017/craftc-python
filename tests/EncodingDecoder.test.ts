import { describe, expect, it } from 'vitest'
import {
  EncodingDecoder,
  decodeCompleteBuffer,
} from '../electron/core/EncodingDecoder'

describe('EncodingDecoder', () => {
  it('保留跨 Buffer 边界的 UTF-8 中文', () => {
    const bytes = Buffer.from('你好，CraftC', 'utf8')
    const decoder = new EncodingDecoder()
    const output = [
      decoder.push(bytes.subarray(0, 2)),
      decoder.push(bytes.subarray(2, 9)),
      decoder.push(bytes.subarray(9)),
      decoder.flush(),
    ].join('')

    expect(output).toBe('你好，CraftC')
    expect(decoder.detectedEncoding).toBe('UTF-8')
  })

  it('在遇到旧工具链输出时回退 GB18030', () => {
    const gbkChinese = Buffer.from([0xd6, 0xd0, 0xce, 0xc4])
    expect(decodeCompleteBuffer(gbkChinese)).toBe('中文')

    const decoder = new EncodingDecoder()
    expect(decoder.push(gbkChinese.subarray(0, 2))).toBe('中')
    expect(decoder.push(gbkChinese.subarray(2))).toBe('文')
    expect(decoder.detectedEncoding).toBe('GB18030')
  })
})
