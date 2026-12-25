interface ConfirmDialogProps {
  title: string
  message: string
  confirmLabel: string
  danger?: boolean
  onCancel: () => void
  onConfirm: () => void
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  danger = false,
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  return (
    <div className="modal-backdrop">
      <section className="confirm-dialog" role="alertdialog">
        <header className="modal-header">
          <div>
            <span className="panel-kicker">CONFIRM ACTION</span>
            <h2>{title}</h2>
          </div>
        </header>
        <div className="name-dialog-body">
          <p className="modal-copy">{message}</p>
        </div>
        <footer className="modal-footer">
          <button className="secondary-button" onClick={onCancel}>
            取消
          </button>
          <button
            className={danger ? 'danger-button' : 'primary-button'}
            onClick={onConfirm}
            autoFocus
          >
            {confirmLabel}
          </button>
        </footer>
      </section>
    </div>
  )
}
