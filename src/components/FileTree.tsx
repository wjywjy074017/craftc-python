import { useEffect, useState } from 'react'
import type { FileNode } from '../../shared/types'

interface FileTreeProps {
  root: string
  nodes: FileNode[]
  activePath: string
  onOpen: (node: FileNode) => void
  onCreate: (parentPath: string, isDirectory: boolean) => void
  onRename: (relativePath: string) => void
  onDelete: (relativePath: string) => void
  mobileOpen: boolean
  onMobileClose: () => void
}

interface ContextMenuState {
  x: number
  y: number
  node: FileNode | null
}

export function FileTree({
  root,
  nodes,
  activePath,
  onOpen,
  onCreate,
  onRename,
  onDelete,
  mobileOpen,
  onMobileClose,
}: FileTreeProps) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set(['src']))
  const [selectedDirectory, setSelectedDirectory] = useState('')
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)

  useEffect(() => {
    setSelectedDirectory('')
  }, [root])

  const toggleDirectory = (relativePath: string) => {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(relativePath)) next.delete(relativePath)
      else next.add(relativePath)
      return next
    })
  }

  const renderNodes = (items: FileNode[], depth: number) =>
    items.map((node) => {
      const isExpanded = expanded.has(node.relativePath)
      if (node.isDirectory) {
        return (
          <div key={node.relativePath}>
            <button
              className="tree-row"
              style={{ paddingLeft: 12 + depth * 16 }}
              onClick={() => {
                setSelectedDirectory(node.relativePath)
                toggleDirectory(node.relativePath)
              }}
              onContextMenu={(event) => {
                event.preventDefault()
                setContextMenu({
                  x: event.clientX,
                  y: event.clientY,
                  node,
                })
              }}
            >
              <span className="tree-chevron">{isExpanded ? '▾' : '▸'}</span>
              <span className="tree-folder">{isExpanded ? '📂' : '📁'}</span>
              <span>{node.name}</span>
            </button>
            {isExpanded && renderNodes(node.children, depth + 1)}
          </div>
        )
      }
      return (
        <button
          key={node.relativePath}
          className={`tree-row ${activePath === node.relativePath ? 'active' : ''}`}
          style={{ paddingLeft: 28 + depth * 16 }}
          onClick={() => {
            setSelectedDirectory(
              node.relativePath.split('/').slice(0, -1).join('/'),
            )
            onOpen(node)
          }}
          onContextMenu={(event) => {
            event.preventDefault()
            setContextMenu({
              x: event.clientX,
              y: event.clientY,
              node,
            })
          }}
          title={node.relativePath}
        >
          <FileGlyph name={node.name} />
          <span className="tree-name">{node.name}</span>
        </button>
      )
    })

  return (
    <aside
      className={`file-tree ${mobileOpen ? 'mobile-open' : ''}`}
      onClick={() => contextMenu && setContextMenu(null)}
    >
      <div className="panel-heading">
        <div>
          <span className="panel-kicker">EXPLORER</span>
          <div className="project-title">{root.split(/[\\/]/).at(-1)}</div>
        </div>
        <div className="tree-heading-actions">
          <button
            className="mobile-drawer-close"
            title="关闭资源管理器"
            onClick={onMobileClose}
          >
            ×
          </button>
          <button
            title="新建文件"
            onClick={() => onCreate(selectedDirectory, false)}
          >
            ＋
          </button>
          <button
            title="新建文件夹"
            onClick={() => onCreate(selectedDirectory, true)}
          >
            ▱
          </button>
        </div>
      </div>
      <div className="tree-scroll">{renderNodes(nodes, 0)}</div>

      {contextMenu && (
        <div
          className="context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            onClick={() => {
              onCreate(
                contextMenu.node?.isDirectory
                  ? contextMenu.node.relativePath
                  : contextMenu.node
                    ? contextMenu.node.relativePath
                        .split('/')
                        .slice(0, -1)
                        .join('/')
                    : selectedDirectory,
                false,
              )
              setContextMenu(null)
            }}
          >
            新建文件
          </button>
          <button
            onClick={() => {
              onCreate(
                contextMenu.node?.isDirectory
                  ? contextMenu.node.relativePath
                  : contextMenu.node
                    ? contextMenu.node.relativePath
                        .split('/')
                        .slice(0, -1)
                        .join('/')
                    : selectedDirectory,
                true,
              )
              setContextMenu(null)
            }}
          >
            新建文件夹
          </button>
          {contextMenu.node && (
            <>
              <button
                onClick={() => {
                  onRename(contextMenu.node!.relativePath)
                  setContextMenu(null)
                }}
              >
                重命名
              </button>
              <button
                className="danger"
                onClick={() => {
                  onDelete(contextMenu.node!.relativePath)
                  setContextMenu(null)
                }}
              >
                删除
              </button>
            </>
          )}
        </div>
      )}
    </aside>
  )
}

function FileGlyph({ name }: { name: string }) {
  const extension = name.split('.').at(-1)?.toLowerCase()
  const glyph =
    extension === 'c'
      ? 'C'
      : extension === 'cpp'
        ? 'C+'
        : extension === 'java'
          ? 'J'
          : extension === 'py'
            ? 'Py'
            : extension === 'h' || extension === 'hpp'
              ? '#'
              : '·'
  return <span className={`file-glyph glyph-${extension ?? 'other'}`}>{glyph}</span>
}
