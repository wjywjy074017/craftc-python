import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'

const MAX_SNAPSHOTS = 20
const IGNORED = new Set([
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

export interface SnapshotResult {
  path: string
  createdAt: string
  fileCount: number
}

export class SnapshotService {
  private readonly snapshotRoot: string

  constructor(private readonly projectRoot: string) {
    this.snapshotRoot = path.join(projectRoot, '.craftc', 'snapshots')
  }

  async create(reason: string): Promise<SnapshotResult> {
    await fs.mkdir(this.snapshotRoot, { recursive: true })
    const createdAt = new Date().toISOString()
    const safeTimestamp = createdAt.replaceAll(':', '-').replaceAll('.', '-')
    const snapshotPath = path.join(
      this.snapshotRoot,
      `${safeTimestamp}-${randomUUID().slice(0, 8)}`,
    )
    const filesPath = path.join(snapshotPath, 'files')
    await fs.mkdir(filesPath, { recursive: true })

    let fileCount = 0
    const copyTree = async (
      sourceDirectory: string,
      targetDirectory: string,
    ): Promise<void> => {
      await fs.mkdir(targetDirectory, { recursive: true })
      const entries = await fs.readdir(sourceDirectory, { withFileTypes: true })
      for (const entry of entries) {
        if (IGNORED.has(entry.name.toLowerCase()) || entry.isSymbolicLink()) {
          continue
        }
        const source = path.join(sourceDirectory, entry.name)
        const target = path.join(targetDirectory, entry.name)
        if (entry.isDirectory()) {
          await copyTree(source, target)
        } else if (entry.isFile()) {
          await fs.copyFile(source, target)
          fileCount += 1
        }
      }
    }
    await copyTree(this.projectRoot, filesPath)

    await fs.writeFile(
      path.join(snapshotPath, 'manifest.json'),
      JSON.stringify(
        {
          version: 1,
          reason,
          createdAt,
          fileCount,
        },
        null,
        2,
      ),
      'utf8',
    )
    await this.prune()
    return { path: snapshotPath, createdAt, fileCount }
  }

  private async prune(): Promise<void> {
    const entries = (await fs.readdir(this.snapshotRoot, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
      .reverse()
    for (const oldEntry of entries.slice(MAX_SNAPSHOTS)) {
      await fs.rm(path.join(this.snapshotRoot, oldEntry), {
        recursive: true,
        force: true,
      })
    }
  }
}
