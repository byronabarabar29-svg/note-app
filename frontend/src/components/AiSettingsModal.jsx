import { useEffect, useState } from 'react'
import Icon from './Icon.jsx'

const STATUS_COPY = {
  checking: {
    box: 'border-amber-200 bg-amber-50 text-amber-700',
    dot: 'bg-amber-400 animate-pulse',
    title: 'Checking Ollama…',
  },
  online: {
    box: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    dot: 'bg-emerald-500',
    title: 'Connected',
  },
  'no-models': {
    box: 'border-amber-200 bg-amber-50 text-amber-700',
    dot: 'bg-amber-400',
    title: 'Connected, but no models are installed',
  },
  offline: {
    box: 'border-rose-200 bg-rose-50 text-rose-700',
    dot: 'bg-rose-400',
    title: "Can't reach Ollama",
  },
}

function formatSize(bytes) {
  if (!bytes) return ''
  const gigabytes = bytes / 1024 ** 3
  if (gigabytes >= 1) return `${gigabytes.toFixed(1)} GB`
  return `${Math.round(bytes / 1024 ** 2)} MB`
}

export default function AiSettingsModal({ settings, models, status, onRefresh, onSave, onClose }) {
  const [url, setUrl] = useState(settings.url)
  const [model, setModel] = useState(settings.model)

  useEffect(() => {
    function handleKey(event) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [onClose])

  const statusCopy = STATUS_COPY[status] || STATUS_COPY.offline
  const modelNames = models.map((entry) => entry.name).filter(Boolean)

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-4 backdrop-blur-sm sm:items-center"
      onMouseDown={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-settings-title"
        className="w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-violet-500 to-indigo-600 text-white shadow-sm shadow-violet-200">
              <Icon name="sparkles" className="h-4 w-4" />
            </span>
            <div>
              <h2 id="ai-settings-title" className="text-sm font-semibold text-slate-900">
                AI settings
              </h2>
              <p className="text-xs text-slate-400">Connect a local Ollama model</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI settings"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <Icon name="x" className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          <div className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-xs ${statusCopy.box}`}>
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${statusCopy.dot}`} />
            <div>
              <p className="font-semibold">{statusCopy.title}</p>
              <p className="mt-0.5 leading-5 opacity-80">
                {status === 'online'
                  ? `${models.length} model${models.length === 1 ? '' : 's'} available: ${modelNames
                      .slice(0, 3)
                      .join(', ')}${models.length > 3 ? '…' : ''}`
                  : status === 'no-models'
                    ? 'Pull a model first, then refresh this panel.'
                    : status === 'checking'
                      ? `Looking for a server at ${url}`
                      : 'Start Ollama and check the address below.'}
              </p>
            </div>
          </div>

          <div>
            <label htmlFor="ollama-url" className="text-xs font-semibold text-slate-700">
              Ollama server
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                id="ollama-url"
                type="text"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="http://localhost:11434"
                spellCheck={false}
                className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none transition placeholder:text-slate-300 focus:border-violet-300 focus:ring-4 focus:ring-violet-100"
              />
              <button
                type="button"
                onClick={() => onRefresh(url)}
                disabled={status === 'checking'}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 transition hover:border-violet-200 hover:text-violet-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Icon name="refresh" className={status === 'checking' ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} />
                Refresh
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="ollama-model" className="text-xs font-semibold text-slate-700">
              Model
            </label>
            <input
              id="ollama-model"
              type="text"
              list="ollama-model-options"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              placeholder="llama3.2:3b"
              spellCheck={false}
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none transition placeholder:text-slate-300 focus:border-violet-300 focus:ring-4 focus:ring-violet-100"
            />
            <datalist id="ollama-model-options">
              {models.map((entry) => (
                <option key={entry.name} value={entry.name}>
                  {formatSize(entry.size)}
                </option>
              ))}
            </datalist>
            <p className="mt-1.5 text-[11px] leading-5 text-slate-400">
              {models.length
                ? 'Pick a detected model or type any model name installed on your server.'
                : 'No models detected yet. Type a model name or pull one below.'}
            </p>
          </div>

          <div className="rounded-xl bg-slate-50 p-3 text-[11px] leading-5 text-slate-500">
            <p className="flex items-center gap-1.5 font-semibold text-slate-700">
              <Icon name="server" className="h-3.5 w-3.5" />
              First time here?
            </p>
            <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-900 px-3 py-2 font-mono text-[11px] leading-5 text-slate-100">
              {'winget install Ollama.Ollama\nollama pull llama3.2:3b'}
            </pre>
            <p className="mt-2">
              Ollama must be running at the address above. If the browser blocks the request, start it with{' '}
              <code className="rounded bg-white px-1 py-0.5 text-slate-600">OLLAMA_ORIGINS=*</code>. Notes never
              leave your computer.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-3 py-2 text-xs font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-slate-700"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onSave({ url, model })}
            className="rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm shadow-violet-200 transition hover:from-violet-500 hover:to-indigo-500"
          >
            Save & use
          </button>
        </div>
      </div>
    </div>
  )
}
