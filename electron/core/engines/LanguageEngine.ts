import type {
  LanguageId,
  RunMode,
  RuntimeInfo,
} from '../../../shared/types'

export interface EngineContext {
  root: string
  relativePath: string
  filePath: string
  buildPath: string
  mode: RunMode
}

export interface CompileResult {
  success: boolean
  executable: string | null
  mainClass: string | null
  output: string
  durationMs: number
}

export interface RunningEngineProcess {
  exit: Promise<{ exitCode: number | null; signal: string | null }>
  stop: () => void
  write: (input: string) => boolean
  resize: (cols: number, rows: number) => void
}

export type EngineOutput = (stream: 'stdout' | 'stderr', text: string) => void

export interface LanguageEngine {
  readonly language: LanguageId
  readonly runtime: RuntimeInfo
  compile(
    context: EngineContext,
    output: EngineOutput,
    signal: AbortSignal,
  ): Promise<CompileResult>
  run(
    context: EngineContext,
    compiled: CompileResult,
    output: EngineOutput,
    signal: AbortSignal,
  ): Promise<RunningEngineProcess>
}

export function safeBuildName(relativePath: string): string {
  return relativePath.replace(/[^A-Za-z0-9_.-]/g, '_')
}
