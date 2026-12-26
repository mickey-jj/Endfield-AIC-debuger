import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react'

export type ToastLevel = 'info' | 'success' | 'warn' | 'error'

export type ToastItem = {
  id: number
  message: string
  level: ToastLevel
}

export type ConfirmOptions = {
  title?: string
  message: string
  confirmText?: string
  cancelText?: string
  danger?: boolean
}

export type PromptOptions = {
  title?: string
  message?: string
  defaultValue?: string
  placeholder?: string
  label?: string
  confirmText?: string
  cancelText?: string
  required?: boolean
  validate?: (value: string) => string | null
}

export type AlertOptions = {
  title?: string
  message: string
  confirmText?: string
}

export type DialogContextValue = {
  confirm: (opts: ConfirmOptions) => Promise<boolean>
  prompt: (opts: PromptOptions) => Promise<string | null>
  alert: (opts: AlertOptions) => Promise<void>
  toast: (message: string, level?: ToastLevel) => void
}

type ModalRequest =
  | {
      id: number
      kind: 'confirm'
      options: ConfirmOptions
      resolve: (value: boolean) => void
    }
  | {
      id: number
      kind: 'prompt'
      options: PromptOptions
      resolve: (value: string | null) => void
    }
  | {
      id: number
      kind: 'alert'
      options: AlertOptions
      resolve: () => void
    }

const DialogContext = createContext<DialogContextValue | null>(null)

const TOAST_TTL_MS: Record<ToastLevel, number> = {
  info: 3200,
  success: 3200,
  warn: 4600,
  error: 6200,
}

const MAX_TOASTS = 5

const TOAST_TONES: Record<
  ToastLevel,
  {
    wrapper: string
    iconClass: string
    label: string
  }
> = {
  info: {
    wrapper: 'border-[#51dcf1]/55 bg-[#111821]/95 text-[#edf3f7]',
    iconClass: 'text-[#51dcf1]',
    label: '提示',
  },
  success: {
    wrapper: 'border-[#5ee0aa]/55 bg-[#111821]/95 text-[#edf3f7]',
    iconClass: 'text-[#5ee0aa]',
    label: '完成',
  },
  warn: {
    wrapper: 'border-[#ffa847]/65 bg-[#17212b]/95 text-[#edf3f7]',
    iconClass: 'text-[#ffa847]',
    label: '警告',
  },
  error: {
    wrapper: 'border-[#ff7864]/75 bg-[#231416]/95 text-[#ffe6e2]',
    iconClass: 'text-[#ff7864]',
    label: '错误',
  },
}

function ToastIcon({ level }: { level: ToastLevel }) {
  const cls = `h-5 w-5 shrink-0 ${TOAST_TONES[level].iconClass}`
  if (level === 'success') return <CheckCircle2 className={cls} aria-hidden="true" />
  if (level === 'warn') return <AlertTriangle className={cls} aria-hidden="true" />
  if (level === 'error') return <XCircle className={cls} aria-hidden="true" />
  return <Info className={cls} aria-hidden="true" />
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[]
  onDismiss: (id: number) => void
}) {
  if (!toasts.length) return null
  return (
    <div
      className="pointer-events-none fixed right-5 bottom-5 z-[1200] flex max-w-[440px] flex-col gap-2"
      aria-label="系统通知"
    >
      {toasts.map((item) => {
        const tone = TOAST_TONES[item.level]
        const isError = item.level === 'error'
        return (
          <div
            key={item.id}
            role={isError ? 'alert' : 'status'}
            aria-live={isError ? 'assertive' : 'polite'}
            className={`pointer-events-auto flex items-start gap-2.5 rounded-sm border px-3.5 py-2.5 text-[15px] leading-snug shadow-[0_14px_32px_#00000070] backdrop-blur-sm transition-opacity duration-150 motion-reduce:transition-none ${tone.wrapper}`}
          >
            <ToastIcon level={item.level} />
            <div className="min-w-0 flex-1 break-words">
              <span className="sr-only">{tone.label}：</span>
              {item.message}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(item.id)}
              aria-label="关闭提示"
              className="ml-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm !p-0 text-[#889cab] hover:bg-[#2a3744]/80 hover:text-[#edf3f7] motion-reduce:transition-none"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )
      })}
    </div>
  )
}

function ModalDialog({
  request,
  onResolveConfirm,
  onResolvePrompt,
  onResolveAlert,
}: {
  request: ModalRequest
  onResolveConfirm: (value: boolean) => void
  onResolvePrompt: (value: string | null) => void
  onResolveAlert: () => void
}) {
  const titleId = useId()
  const descId = useId()
  const inputId = useId()
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const settledRef = useRef(false)

  const [value, setValue] = useState(
    request.kind === 'prompt' ? (request.options.defaultValue ?? '') : '',
  )
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open && dialog.isConnected) dialog.showModal()
    } else {
      dialog.style.position = 'fixed'
      dialog.style.inset = '0'
      dialog.style.zIndex = '1300'
      dialog.setAttribute('open', '')
    }
    return () => {
      if (dialog.open) {
        if (typeof dialog.close === 'function') dialog.close()
        else dialog.removeAttribute('open')
      }
    }
  }, [])

  useEffect(() => {
    settledRef.current = false
    setValue(request.kind === 'prompt' ? (request.options.defaultValue ?? '') : '')
    setError(null)
    const frame = window.requestAnimationFrame(() => {
      if (request.kind === 'prompt' && inputRef.current) {
        inputRef.current.focus()
        inputRef.current.select()
      } else {
        confirmBtnRef.current?.focus()
      }
    })
    return () => window.cancelAnimationFrame(frame)
  }, [request])

  const validatePrompt = useCallback(
    (raw: string): string | null => {
      if (request.kind !== 'prompt') return null
      if (request.options.required && !raw.trim()) return '请输入有效内容'
      return request.options.validate ? request.options.validate(raw) : null
    },
    [request],
  )

  const handleCancel = useCallback(() => {
    if (settledRef.current) return
    settledRef.current = true
    if (request.kind === 'confirm') onResolveConfirm(false)
    else if (request.kind === 'prompt') onResolvePrompt(null)
    else onResolveAlert()
  }, [request, onResolveAlert, onResolveConfirm, onResolvePrompt])

  const handleConfirm = useCallback(() => {
    if (settledRef.current) return
    if (request.kind === 'confirm') {
      settledRef.current = true
      onResolveConfirm(true)
      return
    }
    if (request.kind === 'alert') {
      settledRef.current = true
      onResolveAlert()
      return
    }
    const validationError = validatePrompt(value)
    if (validationError) {
      setError(validationError)
      inputRef.current?.focus()
      return
    }
    settledRef.current = true
    onResolvePrompt(value)
  }, [onResolveAlert, onResolveConfirm, onResolvePrompt, request, validatePrompt, value])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        handleCancel()
        return
      }
      if (event.key === 'Enter' && request.kind !== 'prompt') {
        const target = event.target as HTMLElement | null
        if (target?.tagName === 'BUTTON' && target !== confirmBtnRef.current) return
        if (target?.tagName === 'TEXTAREA') return
        event.preventDefault()
        event.stopPropagation()
        handleConfirm()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [handleCancel, handleConfirm, request.kind])

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    handleConfirm()
  }

  const title =
    request.options.title ??
    (request.kind === 'confirm' ? '确认操作' : request.kind === 'prompt' ? '输入信息' : '系统提示')
  const danger = request.kind === 'confirm' && Boolean(request.options.danger)
  const confirmText = request.options.confirmText ?? '确认'
  const cancelText =
    request.kind === 'alert' ? null : (request.options.cancelText ?? '取消')

  return (
    <dialog
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={request.options.message ? descId : undefined}
      onCancel={(event) => {
        event.preventDefault()
        handleCancel()
      }}
      onKeyDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) handleCancel()
      }}
      className="m-auto w-[calc(100vw-2rem)] max-w-[460px] overflow-visible border-0 bg-transparent p-0 text-[#edf3f7] outline-none backdrop:bg-black/60 backdrop:backdrop-blur-[2px] open:block"
    >
      <div
        className="w-full overflow-hidden rounded-sm border border-[#2a3744] bg-[#111821] text-[#edf3f7] shadow-[0_24px_64px_#000000a0]"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#2a3744] bg-[#17212b] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            {danger ? (
              <AlertTriangle className="h-5 w-5 shrink-0 text-[#ff7864]" aria-hidden="true" />
            ) : request.kind === 'alert' ? (
              <Info className="h-5 w-5 shrink-0 text-[#51dcf1]" aria-hidden="true" />
            ) : (
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-[2px] bg-[#ffe43b]"
                aria-hidden="true"
              />
            )}
            <h2 id={titleId} className="truncate text-[17px] font-semibold tracking-wide text-[#edf3f7]">
              {title}
            </h2>
          </div>
          <button
            type="button"
            onClick={handleCancel}
            aria-label="关闭对话框"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-sm !p-0 text-[#889cab] hover:bg-[#2a3744] hover:text-[#edf3f7] motion-reduce:transition-none"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4 px-5 py-4">
          {request.options.message && (
            <p id={descId} className="whitespace-pre-wrap text-[15px] leading-relaxed text-[#c0ced8]">
              {request.options.message}
            </p>
          )}

          {request.kind === 'prompt' && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={inputId} className="text-[13.5px] font-medium text-[#c0ced8]">
                {request.options.label ?? '输入内容'}
              </label>
              <input
                ref={inputRef}
                id={inputId}
                type="text"
                aria-label={request.options.label ?? '输入内容'}
                value={value}
                placeholder={request.options.placeholder}
                onChange={(event) => {
                  const next = event.target.value
                  setValue(next)
                  if (error) setError(validatePrompt(next))
                }}
                aria-invalid={error ? 'true' : undefined}
                className={`w-full rounded-sm border bg-[#0d1319] px-3 py-2 text-[15px] text-[#edf3f7] placeholder:text-[#667887] focus:outline-none ${
                  error
                    ? 'border-[#ff7864] focus:border-[#ff7864]'
                    : 'border-[#2a3744] focus:border-[#ffe43b]'
                }`}
              />
              {error && (
                <p role="alert" className="text-[13px] text-[#ff7864]">
                  {error}
                </p>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 border-t border-[#2a3744] pt-3.5">
            {cancelText && (
              <button
                type="button"
                onClick={handleCancel}
                className="rounded-sm border border-[#2a3744] bg-[#17212b] px-4 py-1.5 text-[14.5px] font-medium text-[#c0ced8] hover:border-[#3e5060] hover:bg-[#1e2b37] hover:text-[#edf3f7] motion-reduce:transition-none"
              >
                {cancelText}
              </button>
            )}
            <button
              ref={confirmBtnRef}
              type="submit"
              className={`rounded-sm border px-4 py-1.5 text-[14.5px] font-semibold motion-reduce:transition-none ${
                danger
                  ? 'border-[#ff7864] bg-[#ff7864] text-[#0d1319] hover:bg-[#ff9180]'
                  : 'border-[#ffe43b] bg-[#ffe43b] text-[#0d1319] hover:bg-[#ffec6b]'
              }`}
            >
              {confirmText}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  )
}

export function DialogProvider({ children }: { children: ReactNode }) {
  const [queue, setQueue] = useState<ModalRequest[]>([])
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const nextIdRef = useRef(1)
  const timersRef = useRef<Map<number, number>>(new Map())
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const activeModal = queue[0] ?? null

  useEffect(() => {
    const timers = timersRef.current
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer)
      timers.clear()
    }
  }, [])

  useEffect(() => {
    if (activeModal && !previousFocusRef.current && document.activeElement instanceof HTMLElement) {
      previousFocusRef.current = document.activeElement
    } else if (!activeModal && previousFocusRef.current) {
      const target = previousFocusRef.current
      previousFocusRef.current = null
      if (target.isConnected) target.focus()
    }
  }, [activeModal])

  const dismissToast = useCallback((id: number) => {
    const timer = timersRef.current.get(id)
    if (timer !== undefined) {
      window.clearTimeout(timer)
      timersRef.current.delete(id)
    }
    setToasts((prev) => prev.filter((item) => item.id !== id))
  }, [])

  const toast = useCallback(
    (message: string, level: ToastLevel = 'info') => {
      const id = nextIdRef.current++
      setToasts((prev) => {
        const next = [...prev, { id, message, level }]
        if (next.length > MAX_TOASTS) {
          const dropped = next.shift()
          if (dropped) {
            const oldTimer = timersRef.current.get(dropped.id)
            if (oldTimer !== undefined) {
              window.clearTimeout(oldTimer)
              timersRef.current.delete(dropped.id)
            }
          }
        }
        return next
      })
      const timer = window.setTimeout(() => {
        timersRef.current.delete(id)
        setToasts((prev) => prev.filter((item) => item.id !== id))
      }, TOAST_TTL_MS[level])
      timersRef.current.set(id, timer)
    },
    [],
  )

  const confirm = useCallback((options: ConfirmOptions) => {
    const id = nextIdRef.current++
    return new Promise<boolean>((resolve) => {
      setQueue((prev) => [...prev, { id, kind: 'confirm', options, resolve }])
    })
  }, [])

  const prompt = useCallback((options: PromptOptions) => {
    const id = nextIdRef.current++
    return new Promise<string | null>((resolve) => {
      setQueue((prev) => [...prev, { id, kind: 'prompt', options, resolve }])
    })
  }, [])

  const alert = useCallback((options: AlertOptions) => {
    const id = nextIdRef.current++
    return new Promise<void>((resolve) => {
      setQueue((prev) => [...prev, { id, kind: 'alert', options, resolve }])
    })
  }, [])

  const popAndResolve = useCallback(
    (fn: (req: ModalRequest) => void) => {
      setQueue((prev) => {
        const [current, ...rest] = prev
        if (current) fn(current)
        return rest
      })
    },
    [],
  )

  const handleResolveConfirm = useCallback(
    (value: boolean) => {
      popAndResolve((req) => {
        if (req.kind === 'confirm') req.resolve(value)
      })
    },
    [popAndResolve],
  )

  const handleResolvePrompt = useCallback(
    (value: string | null) => {
      popAndResolve((req) => {
        if (req.kind === 'prompt') req.resolve(value)
      })
    },
    [popAndResolve],
  )

  const handleResolveAlert = useCallback(() => {
    popAndResolve((req) => {
      if (req.kind === 'alert') req.resolve()
    })
  }, [popAndResolve])

  const value = useMemo<DialogContextValue>(
    () => ({ confirm, prompt, alert, toast }),
    [alert, confirm, prompt, toast],
  )

  return (
    <DialogContext.Provider value={value}>
      {children}
      {activeModal && (
        <ModalDialog
          key={activeModal.id}
          request={activeModal}
          onResolveConfirm={handleResolveConfirm}
          onResolvePrompt={handleResolvePrompt}
          onResolveAlert={handleResolveAlert}
        />
      )}
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </DialogContext.Provider>
  )
}

export function useDialog(): DialogContextValue {
  const ctx = useContext(DialogContext)
  if (!ctx) throw new Error('useDialog 必须在 DialogProvider 内使用')
  return ctx
}
