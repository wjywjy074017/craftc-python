import { promises as fs } from 'node:fs'
import path from 'node:path'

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

async function walk(
  root: string,
  directory: string,
  extensions: ReadonlySet<string>,
  output: string[],
): Promise<void> {
  const entries = await fs.readdir(directory, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue
    if (
      entry.isDirectory() &&
      IGNORED_DIRECTORIES.has(entry.name.toLowerCase())
    ) {
      continue
    }
    const absolutePath = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      await walk(root, absolutePath, extensions, output)
    } else if (
      entry.isFile() &&
      extensions.has(path.extname(entry.name).toLowerCase())
    ) {
      output.push(path.resolve(absolutePath))
    }
  }
}

export async function discoverSources(
  root: string,
  extensions: readonly string[],
): Promise<string[]> {
  const output: string[] = []
  const normalized = new Set(
    extensions.map((extension) => extension.toLowerCase()),
  )
  await walk(path.resolve(root), path.resolve(root), normalized, output)
  return output.sort((left, right) =>
    left.localeCompare(right, 'en', { sensitivity: 'base' }),
  )
}

async function hasMainFunction(filePath: string): Promise<boolean> {
  try {
    const source = await fs.readFile(filePath, 'utf8')
    return /\bmain\s*\(/.test(source)
  } catch {
    return false
  }
}

export async function selectNativeSources(
  root: string,
  activeFile: string,
  extensions: readonly string[],
): Promise<string[]> {
  const allSources = await discoverSources(root, extensions)
  const active = path.resolve(activeFile)
  const mainFiles: string[] = []
  for (const source of allSources) {
    if (await hasMainFunction(source)) mainFiles.push(source)
  }
  const activeHasMain = mainFiles.includes(active)
  const selectedEntry = activeHasMain ? active : mainFiles[0]
  const selected: string[] = []

  if (activeHasMain) selected.push(active)
  if (selectedEntry && selectedEntry !== active) selected.push(selectedEntry)
  for (const source of allSources) {
    if (mainFiles.includes(source)) continue
    if (!selected.includes(source)) selected.push(source)
  }
  if (selected.length === 0 && allSources.includes(active)) {
    selected.push(active)
  }
  return selected
}

export async function writeArgumentFile(
  filePath: string,
  args: readonly string[],
): Promise<string> {
  const content = args.map((arg) => `"${arg.replaceAll('"', '')}"`).join('\n')
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, `${content}\n`, 'utf8')
  return filePath
}
