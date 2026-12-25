const utf8Strict = new TextDecoder('utf-8', { fatal: true })
const utf8Streaming = new TextDecoder('utf-8')
const gb18030Streaming = new TextDecoder('gb18030')
const gb18030Strict = new TextDecoder('gb18030')

function containsCjk(text: string): boolean {
  return /[\u3400-\u9fff]/u.test(text)
}

function decodeUtf8WithFallback(buffer: Buffer): {
  text: string
  encoding: 'utf8' | 'gb18030'
} {
  try {
    const utf8Text = utf8Strict.decode(buffer)
    if (!buffer.some((byte) => byte >= 0x80)) {
      return { text: utf8Text, encoding: 'utf8' }
    }
    const gbText = gb18030Strict.decode(buffer)
    if (containsCjk(gbText) && !containsCjk(utf8Text)) {
      return { text: gbText, encoding: 'gb18030' }
    }
    return { text: utf8Text, encoding: 'utf8' }
  } catch {
    return {
      text: gb18030Strict.decode(buffer),
      encoding: 'gb18030',
    }
  }
}

function incompleteUtf8SuffixLength(buffer: Buffer): number {
  if (buffer.length === 0) return 0

  let continuationCount = 0
  for (
    let index = buffer.length - 1;
    index >= 0 && continuationCount < 3;
    index -= 1
  ) {
    const byte = buffer[index]!
    if ((byte & 0b1100_0000) !== 0b1000_0000) {
      const requiredLength =
        (byte & 0b1110_0000) === 0b1100_0000
          ? 2
          : (byte & 0b1111_0000) === 0b1110_0000
            ? 3
            : (byte & 0b1111_1000) === 0b1111_0000
              ? 4
              : 1
      const available = buffer.length - index
      return requiredLength > available ? available : 0
    }
    continuationCount += 1
  }
  return continuationCount > 0 ? continuationCount : 0
}

export class EncodingDecoder {
  private mode: 'unknown' | 'utf8' | 'gb18030' = 'unknown'
  private pending = Buffer.alloc(0)

  push(chunk: Buffer | Uint8Array): string {
    const incoming = Buffer.from(chunk)
    this.pending = Buffer.concat([this.pending, incoming])
    if (this.pending.length === 0) return ''

    if (this.mode === 'gb18030') {
      const data = this.pending
      this.pending = Buffer.alloc(0)
      return gb18030Streaming.decode(data, { stream: true })
    }

    try {
      utf8Strict.decode(this.pending)
      const selected = decodeUtf8WithFallback(this.pending)
      this.mode = selected.encoding
      this.pending = Buffer.alloc(0)
      return selected.text
    } catch {
      const incompleteLength = incompleteUtf8SuffixLength(this.pending)
      if (incompleteLength > 0) {
        const candidate = this.pending.subarray(
          0,
          this.pending.length - incompleteLength,
        )
        try {
          const completePrefix = utf8Strict.decode(candidate)
          this.mode = 'utf8'
          this.pending = Buffer.from(
            this.pending.subarray(this.pending.length - incompleteLength),
          )
          return completePrefix
        } catch {
          // 可能只是恰好符合 UTF-8 尾部形态的 GBK 数据，继续尝试回退。
        }
      }
      const fallbackText = gb18030Strict.decode(this.pending)
      if (
        containsCjk(fallbackText) &&
        !fallbackText.includes('\ufffd')
      ) {
        this.mode = 'gb18030'
        this.pending = Buffer.alloc(0)
        return fallbackText
      }
    }

    const suffixLength = incompleteUtf8SuffixLength(this.pending)
    const decodeEnd = this.pending.length - suffixLength
    const candidate = this.pending.subarray(0, decodeEnd)
    const suffix = this.pending.subarray(decodeEnd)

    if (candidate.length === 0) return ''

    const selected = decodeUtf8WithFallback(candidate)
    this.mode = selected.encoding
    this.pending = Buffer.from(suffix)
    return selected.text
  }

  flush(): string {
    if (this.pending.length === 0) {
      return this.mode === 'gb18030'
        ? gb18030Streaming.decode()
        : utf8Streaming.decode()
    }

    const data = this.pending
    this.pending = Buffer.alloc(0)
    if (this.mode === 'gb18030') {
      return gb18030Streaming.decode(data)
    }

    try {
      return utf8Strict.decode(data)
    } catch {
      return new TextDecoder('gb18030').decode(data)
    }
  }

  get detectedEncoding(): string {
    return this.mode === 'gb18030' ? 'GB18030' : 'UTF-8'
  }
}

export function decodeCompleteBuffer(chunk: Buffer | Uint8Array): string {
  const buffer = Buffer.from(chunk)
  return decodeUtf8WithFallback(buffer).text
}
