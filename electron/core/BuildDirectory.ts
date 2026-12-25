import { promises as fs } from 'node:fs'

export async function resetBuildDirectory(buildPath: string): Promise<void> {
  await fs.rm(buildPath, { recursive: true, force: true })
  await fs.mkdir(buildPath, { recursive: true })
}
