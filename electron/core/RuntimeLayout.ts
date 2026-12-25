import path from 'node:path'

export type CraftcArchitecture = 'x64' | 'arm64'

export function currentArchitecture(): CraftcArchitecture {
  return process.arch === 'arm64' ? 'arm64' : 'x64'
}

export function runtimeRoots(
  resourcesPath: string,
  appPath?: string,
): string[] {
  const architecture = currentArchitecture()
  const roots = [
    path.join(resourcesPath, 'runtime', architecture),
    appPath ? path.join(appPath, 'runtime', architecture) : null,
    path.join(resourcesPath, 'runtime'),
    appPath ? path.join(appPath, 'runtime') : null,
  ]
  return roots.filter((root): root is string => Boolean(root))
}
