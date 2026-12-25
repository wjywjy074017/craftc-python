import { createHash, randomUUID } from 'node:crypto'
import {
  constants as fsConstants,
  promises as fs,
  type Stats,
} from 'node:fs'
import path from 'node:path'
import type {
  CreateEntryRequest,
  FileNode,
  ProjectState,
  RenameEntryRequest,
  SaveFileInput,
  SaveResult,
} from '../../shared/types'

const IGNORED_DIRECTORIES = new Set([
  '.craftc',
  '.git',
  '.gradle',
  '.idea',
  '.vscode',
  'node_modules',
  'build',
  'dist',
  'dist-electron',
  'release',
])

const MAX_SOURCE_FILE_BYTES = 5 * 1024 * 1024
const MAX_INTERNAL_FILE_BYTES = 32 * 1024 * 1024

function maxWritableBytes(relativePath: string): number {
  // `.craftc` 内部历史会持续增长，但普通工程文件仍保持 5 MB 限制。
  return relativePath.split('/')[0] === '.craftc'
    ? MAX_INTERNAL_FILE_BYTES
    : MAX_SOURCE_FILE_BYTES
}

function hashContent(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex')
}

function normalizeRelativePath(relativePath: string): string {
  const withForwardSlashes = relativePath.replaceAll('\\', '/')
  const normalized = path.posix.normalize(withForwardSlashes)
  if (
    !normalized ||
    normalized === '.' ||
    normalized.startsWith('../') ||
    path.posix.isAbsolute(normalized) ||
    normalized.includes('\0')
  ) {
    throw new Error('非法工程路径。')
  }
  return normalized
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target, fsConstants.F_OK)
    return true
  } catch {
    return false
  }
}

export class ProjectService {
  readonly root: string

  constructor(root: string) {
    this.root = path.resolve(root)
  }

  resolve(relativePath: string): string {
    const normalized = normalizeRelativePath(relativePath)
    const resolved = path.resolve(this.root, ...normalized.split('/'))
    const relative = path.relative(this.root, resolved)
    if (
      relative.startsWith('..') ||
      path.isAbsolute(relative) ||
      relative === ''
    ) {
      throw new Error('路径超出当前工程范围。')
    }
    return resolved
  }

  async ensureRoot(): Promise<void> {
    await fs.mkdir(this.root, { recursive: true })
  }

  async getState(): Promise<ProjectState> {
    await this.ensureRoot()
    return {
      root: this.root,
      tree: await this.buildTree(this.root, ''),
    }
  }

  async readFile(relativePath: string): Promise<string> {
    const target = this.resolve(relativePath)
    const stats = await fs.stat(target)
    if (!stats.isFile()) throw new Error('目标不是文件。')
    if (stats.size > MAX_SOURCE_FILE_BYTES) {
      throw new Error('文件超过 5 MB 限制。')
    }
    return fs.readFile(target, 'utf8')
  }

  async exists(relativePath: string): Promise<boolean> {
    return pathExists(this.resolve(relativePath))
  }

  async save(files: SaveFileInput[]): Promise<SaveResult> {
    const changed: Array<SaveFileInput & { hash: string; target: string }> = []
    const skipped: string[] = []
    const seen = new Set<string>()

    for (const file of files) {
      const relativePath = normalizeRelativePath(file.relativePath)
      if (seen.has(relativePath.toLowerCase())) continue
      seen.add(relativePath.toLowerCase())

      const bytes = Buffer.from(file.content, 'utf8')
      const maxBytes = maxWritableBytes(relativePath)
      if (bytes.length > maxBytes) {
        throw new Error(
          `${relativePath} 超过 ${Math.floor(maxBytes / 1024 / 1024)} MB 限制。`,
        )
      }
      const target = this.resolve(relativePath)
      let currentHash: string | null = null
      try {
        currentHash = hashContent(await fs.readFile(target))
      } catch {
        currentHash = null
      }
      const nextHash = hashContent(bytes)
      if (currentHash === nextHash) {
        skipped.push(relativePath)
        continue
      }
      changed.push({
        ...file,
        relativePath,
        target,
        hash: nextHash,
      })
    }

    if (changed.length === 0) {
      return { changed: [], skipped }
    }

    const transactionId = randomUUID()
    const prepared: Array<{
      relativePath: string
      target: string
      temporary: string
      backup: string
      existed: boolean
      hash: string
    }> = []

    try {
      for (const file of changed) {
        await fs.mkdir(path.dirname(file.target), { recursive: true })
        const temporary = path.join(
          path.dirname(file.target),
          `.${path.basename(file.target)}.${transactionId}.tmp`,
        )
        const backup = `${temporary}.bak`
        const handle = await fs.open(temporary, 'w')
        try {
          await handle.writeFile(file.content, 'utf8')
          await handle.sync()
        } finally {
          await handle.close()
        }
        const existed = await pathExists(file.target)
        if (existed) {
          await fs.copyFile(file.target, backup)
        }
        prepared.push({
          relativePath: file.relativePath,
          target: file.target,
          temporary,
          backup,
          existed,
          hash: file.hash,
        })
      }

      const committed: typeof prepared = []
      try {
        for (const item of prepared) {
          await fs.rename(item.temporary, item.target)
          committed.push(item)
        }
        for (const item of prepared) {
          const actual = hashContent(await fs.readFile(item.target))
          if (actual !== item.hash) {
            throw new Error(`${item.relativePath} 写入校验失败。`)
          }
        }
      } catch (error) {
        for (const item of committed.reverse()) {
          if (item.existed) {
            await fs.copyFile(item.backup, item.target).catch(() => undefined)
          } else {
            await fs.unlink(item.target).catch(() => undefined)
          }
        }
        throw error
      } finally {
        await Promise.all(
          prepared.flatMap((item) => [
            fs.unlink(item.temporary).catch(() => undefined),
            fs.unlink(item.backup).catch(() => undefined),
          ]),
        )
      }
    } catch (error) {
      await Promise.all(
        prepared.flatMap((item) => [
          fs.unlink(item.temporary).catch(() => undefined),
          fs.unlink(item.backup).catch(() => undefined),
        ]),
      )
      throw error
    }

    return {
      changed: changed.map((file) => file.relativePath),
      skipped,
    }
  }

  async create(request: CreateEntryRequest): Promise<ProjectState> {
    const relativePath = normalizeRelativePath(request.relativePath)
    this.rejectInternalPath(relativePath)
    const target = this.resolve(relativePath)
    if (await pathExists(target)) throw new Error('同名文件或文件夹已存在。')
    if (request.isDirectory) {
      await fs.mkdir(target, { recursive: true })
    } else {
      await fs.mkdir(path.dirname(target), { recursive: true })
      const handle = await fs.open(target, 'wx')
      await handle.close()
    }
    return this.getState()
  }

  async rename(request: RenameEntryRequest): Promise<ProjectState> {
    const from = normalizeRelativePath(request.from)
    const to = normalizeRelativePath(request.to)
    this.rejectInternalPath(from)
    this.rejectInternalPath(to)
    if (await pathExists(this.resolve(to))) {
      throw new Error('目标名称已存在。')
    }
    await fs.mkdir(path.dirname(this.resolve(to)), { recursive: true })
    await fs.rename(this.resolve(from), this.resolve(to))
    return this.getState()
  }

  async remove(relativePath: string): Promise<ProjectState> {
    const normalized = normalizeRelativePath(relativePath)
    this.rejectInternalPath(normalized)
    const target = this.resolve(normalized)
    await fs.rm(target, { recursive: true, force: false })
    let parent = path.dirname(target)
    while (parent !== this.root) {
      try {
        await fs.rmdir(parent)
      } catch {
        break
      }
      parent = path.dirname(parent)
    }
    return this.getState()
  }

  private rejectInternalPath(relativePath: string): void {
    const first = relativePath.split('/')[0]
    if (first && IGNORED_DIRECTORIES.has(first.toLowerCase())) {
      throw new Error('不能修改 CraftC 内部目录。')
    }
  }

  private async buildTree(directory: string, relativeParent: string): Promise<FileNode[]> {
    const entries = await fs.readdir(directory, { withFileTypes: true })
    const nodes: FileNode[] = []

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory() && IGNORED_DIRECTORIES.has(entry.name.toLowerCase())) {
        continue
      }
      const relativePath = relativeParent
        ? `${relativeParent}/${entry.name}`
        : entry.name
      const absolutePath = path.join(directory, entry.name)
      if (entry.isDirectory()) {
        nodes.push({
          name: entry.name,
          relativePath,
          absolutePath,
          isDirectory: true,
          children: await this.buildTree(absolutePath, relativePath),
        })
      } else if (entry.isFile()) {
        const stats = await fs.stat(absolutePath)
        if (stats.size > MAX_SOURCE_FILE_BYTES) continue
        nodes.push({
          name: entry.name,
          relativePath,
          absolutePath,
          isDirectory: false,
          children: [],
        })
      }
    }

    return nodes.sort((left, right) => {
      if (left.isDirectory !== right.isDirectory) {
        return left.isDirectory ? -1 : 1
      }
      return left.name.localeCompare(right.name, 'zh-CN', {
        numeric: true,
        sensitivity: 'base',
      })
    })
  }
}
