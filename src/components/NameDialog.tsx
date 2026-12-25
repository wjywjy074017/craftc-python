import { useEffect, useState } from 'react'
import { Icon } from './Icon'

interface NameDialogProps {
  title: string
  description: string
  initialValue?: string
  placeholder: string
  confirmLabel: string
  busy: boolean
  error: string | null
  onCancel: () => void
  onSubmit: (value: string) => void
}

export function NameDialog({
  title,
  description,
  initialValue = '',
  placeholder,
  confirmLabel,
  busy,
  error,
  onCancel,
  onSubmit,
}: NameDialogProps) {
  const [value, setValue] = useState(initialValue)

  useEffect(() => {
    setValue(initialValue)
  }, [initialValue])

  return (
    <div className="modal-backdrop">
      <form
        className="name-dialog"
        onSubmit={(event) => {
          event.preventDefault()
          if (value.trim()) onSubmit(value.trim())
        }}
      >
        <header className="modal-header">
          <div>
            <span className="panel-kicker">PROJECT ITEM</span>
            <h2>{title}</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onCancel}
            disabled={busy}
            aria-label={'关闭'}
          >
            <Icon name="close" size={18} />
          </button>
        </header>
        <div className="name-dialog-body">
          <p className="modal-copy">{description}</p>
          <label className="settings-field">
            <span>名称</span>
            <input
              autoFocus
              value={value}
              onChange={(event) => setValue(event.target.value)}
              placeholder={placeholder}
              disabled={busy}
              onFocus={(event) => event.currentTarget.select()}
            />
          </label>
          {error && <div className="field-error">{error}</div>}
        </div>
        <footer className="modal-footer">
          <button
            type="button"
            className="secondary-button"
            onClick={onCancel}
            disabled={busy}
          >
            取消
          </button>
          <button
            type="submit"
            className="primary-button"
            disabled={busy || !value.trim()}
          >
            {busy ? '处理中…' : confirmLabel}
          </button>
        </footer>
      </form>
    </div>
  )
}
