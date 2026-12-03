import { useEffect, useMemo, useRef, useState } from 'react'
import { summarizeText, wordCount } from '../utils/summarize.js'
import {
  listModels,
  loadAiSettings,
  normalizeOllamaUrl,
  pickRecommendedModel,
  saveAiSettings,
  summarizeWithOllama,
} from '../lib/ollama.js'
import AiSettingsModal from '../components/AiSettingsModal.jsx'
import Icon from '../components/Icon.jsx'

const STORAGE_KEY = 'notely.workspace.v1'

const DEMO_TEXT =
  'Active recall is one of the most effective ways to study. Instead of rereading a chapter, close the book and try to explain the idea from memory. This feels harder, and that difficulty is exactly what strengthens the memory. Spaced repetition works in a similar way: review material just as you are about to forget it. A simple schedule of one day, three days, and one week can make the information stick much longer. Keep your notes short, write them in your own words, and test yourself before every review session. The goal is not to collect more notes, but to recall more ideas without looking.'

function makeId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function createNote(fields = {}) {
  const now = Date.now()
  return {
    id: makeId(),
    title: 'Untitled note',
    content: '',
    summary: '',
    keyPoints: [],
    summarizedContent: '',
    aiModel: '',
    createdAt: now,
    updatedAt: now,
    ...fields,
  }
}

function initialWorkspace() {
  const { summary, keyPoints } = summarizeText(DEMO_TEXT)
  const note = createNote({
    title: 'Study habits that actually work',
    content: DEMO_TEXT,
    summary,
    keyPoints,
    summarizedContent: DEMO_TEXT,
    aiModel: 'Built-in summarizer',
  })
  return { notes: [note], activeId: note.id }
}

function loadWorkspace() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return initialWorkspace()

    const data = JSON.parse(raw)
    const notes = Array.isArray(data?.notes)
      ? data.notes
          .filter((note) => note && typeof note.id === 'string')
          .map((note) => ({
            ...createNote(),
            ...note,
            keyPoints: Array.isArray(note.keyPoints) ? note.keyPoints : [],
          }))
      : []

    if (!notes.length) return initialWorkspace()

    return {
      notes,
      activeId: notes.some((note) => note.id === data.activeId) ? data.activeId : notes[0].id,
    }
  } catch {
    return initialWorkspace()
  }
}

function formatUpdated(timestamp) {
  const elapsed = Date.now() - Number(timestamp || 0)
  if (elapsed < 60_000) return 'just now'
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m ago`
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h ago`
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

const iconButton =
  'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 disabled:cursor-not-allowed disabled:opacity-40'

const AI_ERROR_COPY = {
  unreachable: {
    title: 'Ollama is not reachable',
    message: 'Start Ollama and try again. The default address is http://localhost:11434.',
  },
  'no-models': {
    title: 'No models installed',
    message: 'Ollama is running, but it has no models. Run "ollama pull llama3.2:3b" in a terminal.',
  },
  'model-missing': {
    title: 'Model not found',
    message: 'The selected model is not installed. Choose another model or pull it with Ollama.',
  },
  timeout: {
    title: 'The model took too long',
    message: 'Generation timed out. Try a smaller model or a shorter note.',
  },
  http: {
    title: 'Ollama returned an error',
    message: 'Check that Ollama is up to date and that the selected model supports chat.',
  },
  'bad-response': {
    title: 'Unexpected model output',
    message: 'The model did not return a usable summary. Try a different model.',
  },
  empty: {
    title: 'Nothing to summarize',
    message: 'Paste some text first.',
  },
}

function describeAiError(error) {
  const code = error?.code || 'http'
  const copy = AI_ERROR_COPY[code] || AI_ERROR_COPY.http
  return { code, title: copy.title, message: error?.message || copy.message }
}

export default function Index() {
  const [workspace, setWorkspace] = useState(loadWorkspace)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [saveStatus, setSaveStatus] = useState('saved')
  const [toast, setToast] = useState('')
  const [aiSettings, setAiSettings] = useState(loadAiSettings)
  const [aiModels, setAiModels] = useState([])
  const [aiStatus, setAiStatus] = useState('checking')
  const [aiError, setAiError] = useState(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const summaryController = useRef(null)
  const toastTimer = useRef(null)
  const titleRef = useRef(null)

  const activeNote = workspace.notes.find((note) => note.id === workspace.activeId) || workspace.notes[0]
  const originalWords = wordCount(activeNote.content)
  const summaryWords = wordCount(activeNote.summary)
  const reduction = originalWords ? Math.max(0, Math.round((1 - summaryWords / originalWords) * 100)) : 0
  const isStale = Boolean(activeNote.summary && activeNote.summarizedContent !== activeNote.content)

  const visibleNotes = useMemo(() => {
    const search = query.trim().toLowerCase()
    if (!search) return workspace.notes
    return workspace.notes.filter((note) =>
      `${note.title} ${note.content} ${note.summary}`.toLowerCase().includes(search),
    )
  }, [workspace.notes, query])

  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(workspace))
        setSaveStatus('saved')
      } catch {
        setSaveStatus('error')
      }
    }, 400)
    return () => clearTimeout(timer)
  }, [workspace])

  useEffect(() => {
    let cancelled = false

    listModels(aiSettings.url)
      .then((models) => {
        if (cancelled) return
        setAiModels(models)
        setAiStatus(models.length ? 'online' : 'no-models')
        if (models.length) {
          setAiSettings((previous) => {
            if (previous.model && models.some((entry) => entry.name === previous.model)) return previous
            const next = { ...previous, model: pickRecommendedModel(models) }
            saveAiSettings(next)
            return next
          })
        }
      })
      .catch(() => {
        if (cancelled) return
        setAiModels([])
        setAiStatus('offline')
      })

    return () => {
      cancelled = true
    }
  }, [aiSettings.url])

  useEffect(() => {
    return () => {
      summaryController.current?.abort()
      clearTimeout(toastTimer.current)
    }
  }, [])

  function showToast(message) {
    setToast(message)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 2600)
  }

  function updateNote(patch, id = activeNote.id) {
    setSaveStatus('saving')
    setWorkspace((previous) => ({
      ...previous,
      notes: previous.notes.map((note) =>
        note.id === id ? { ...note, ...patch, updatedAt: Date.now() } : note,
      ),
    }))
  }

  async function refreshModels(url = aiSettings.url) {
    setAiStatus('checking')
    try {
      const models = await listModels(url)
      setAiModels(models)
      setAiStatus(models.length ? 'online' : 'no-models')
      if (models.length) {
        setAiSettings((previous) => {
          if (previous.model && models.some((entry) => entry.name === previous.model)) return previous
          const next = { ...previous, model: pickRecommendedModel(models) }
          saveAiSettings(next)
          return next
        })
      }
      return models
    } catch {
      setAiModels([])
      setAiStatus('offline')
      return []
    }
  }

  function openAiSettings() {
    setSettingsOpen(true)
    refreshModels(aiSettings.url)
  }

  function handleSaveAiSettings(next) {
    const clean = { url: normalizeOllamaUrl(next.url), model: String(next.model || '').trim() }
    saveAiSettings(clean)
    setAiSettings(clean)
    setSettingsOpen(false)
    setAiError(null)
    showToast('AI settings saved')
    refreshModels(clean.url)
  }

  async function handleSummarize() {
    const text = activeNote.content.trim()
    if (!text || busy) return

    const noteId = activeNote.id
    summaryController.current?.abort()
    const controller = new AbortController()
    summaryController.current = controller

    setAiError(null)
    setBusy(true)

    try {
      const result = await summarizeWithOllama({
        text,
        url: aiSettings.url,
        model: aiSettings.model,
        signal: controller.signal,
      })

      updateNote(
        {
          summary: result.summary,
          keyPoints: result.keyPoints,
          summarizedContent: text,
          aiModel: result.model,
        },
        noteId,
      )
      setAiStatus('online')

      if (!aiSettings.model && result.model) {
        const next = { ...aiSettings, model: result.model }
        saveAiSettings(next)
        setAiSettings(next)
      }

      showToast(result.truncated ? 'Summary ready (long note was trimmed)' : 'Summary ready')
    } catch (error) {
      if (error?.name === 'AbortError') {
        showToast('Summarization cancelled')
        return
      }

      const info = describeAiError(error)
      setAiError(info)

      if (info.code === 'unreachable') setAiStatus('offline')
      if (info.code === 'no-models' || info.code === 'model-missing') {
        setAiStatus('no-models')
        setSettingsOpen(true)
      }
    } finally {
      if (summaryController.current === controller) summaryController.current = null
      setBusy(false)
    }
  }

  function handleCancelSummarize() {
    summaryController.current?.abort()
  }

  function handleOfflineSummary() {
    const text = activeNote.content.trim()
    if (!text) return

    const result = summarizeText(text)
    setAiError(null)
    updateNote(
      {
        summary: result.summary,
        keyPoints: result.keyPoints,
        summarizedContent: activeNote.content,
        aiModel: 'Built-in summarizer',
      },
      activeNote.id,
    )
    showToast('Used the built-in offline summarizer')
  }

  async function handlePaste() {
    try {
      if (!navigator.clipboard?.readText) throw new Error('Clipboard unavailable')
      const text = (await navigator.clipboard.readText()).trim()
      if (!text) {
        showToast('Clipboard is empty')
        return
      }
      const content = activeNote.content.trim() ? `${activeNote.content.trimEnd()}\n${text}` : text
      updateNote({ content })
      showToast('Pasted from clipboard')
    } catch {
      showToast('Clipboard blocked — click the editor and press Ctrl+V')
    }
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(activeNote.summary)
      showToast('Summary copied')
    } catch {
      showToast('Could not copy the summary')
    }
  }

  function handleNew() {
    const note = createNote()
    setSaveStatus('saving')
    setWorkspace((previous) => ({ notes: [note, ...previous.notes], activeId: note.id }))
    setQuery('')
    showToast('New note created')
    titleRef.current?.focus()
  }

  function handleDelete(id) {
    const note = workspace.notes.find((item) => item.id === id)
    if (!note || !window.confirm(`Delete "${note.title || 'Untitled note'}"?`)) return

    setSaveStatus('saving')
    setWorkspace((previous) => {
      const notes = previous.notes.filter((item) => item.id !== id)
      const remaining = notes.length ? notes : [createNote()]
      return {
        notes: remaining,
        activeId: previous.activeId === id ? remaining[0].id : previous.activeId,
      }
    })
    showToast('Note deleted')
  }

  const status =
    saveStatus === 'saving'
      ? { label: 'Saving…', color: 'text-violet-500' }
      : saveStatus === 'error'
        ? { label: 'Storage unavailable', color: 'text-rose-500' }
        : { label: 'All changes saved', color: 'text-emerald-600' }

  const aiStatusMeta =
    aiStatus === 'online'
      ? {
          dot: 'bg-emerald-500',
          label: aiSettings.model ? `Ollama · ${aiSettings.model}` : 'Ollama ready',
        }
      : aiStatus === 'checking'
        ? { dot: 'bg-amber-400 animate-pulse', label: 'Checking Ollama…' }
        : aiStatus === 'no-models'
          ? { dot: 'bg-amber-400', label: 'No models installed' }
          : { dot: 'bg-rose-400', label: 'Ollama offline' }

  return (
    <div className="h-screen overflow-hidden bg-[#f7f7f5] text-slate-900">
      <div className="flex h-full">
        {/* Notes sidebar */}
        <aside className="hidden w-[264px] shrink-0 flex-col border-r border-slate-200 bg-[#fbfbf9] md:flex">
          <div className="flex items-center gap-3 px-5 pb-5 pt-6">
            <div className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-violet-500 to-indigo-600 text-white shadow-sm shadow-violet-200">
              <Icon name="sparkles" className="h-[18px] w-[18px]" />
            </div>
            <div>
              <p className="text-[15px] font-semibold tracking-tight">notely</p>
              <p className="text-[11px] text-slate-400">Notes, made clear</p>
            </div>
          </div>

          <div className="px-4">
            <button
              type="button"
              onClick={handleNew}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-3 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-slate-700"
            >
              <Icon name="plus" />
              New note
            </button>
          </div>

          <div className="relative mt-5 px-4">
            <Icon
              name="search"
              className="pointer-events-none absolute left-7 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search notes"
              aria-label="Search notes"
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-3 text-sm outline-none transition placeholder:text-slate-400 focus:border-violet-300 focus:ring-4 focus:ring-violet-100"
            />
          </div>

          <div className="flex items-center justify-between px-5 pb-2 pt-6">
            <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">
              Your notes
            </span>
            <span className="rounded-full bg-slate-200/70 px-2 py-0.5 text-[10px] font-semibold text-slate-500">
              {workspace.notes.length}
            </span>
          </div>

          <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 pb-4">
            {visibleNotes.map((note) => (
              <div
                key={note.id}
                className={`group relative rounded-xl px-3 py-3 transition ${
                  note.id === activeNote.id
                    ? 'bg-white shadow-sm ring-1 ring-violet-200'
                    : 'hover:bg-white/80'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setWorkspace((previous) => ({ ...previous, activeId: note.id }))}
                  className="block w-full pr-6 text-left"
                >
                  <span
                    className={`block truncate text-sm font-medium ${
                      note.id === activeNote.id ? 'text-violet-700' : 'text-slate-700'
                    }`}
                  >
                    {note.title || 'Untitled note'}
                  </span>
                  <span className="mt-1 block truncate text-xs text-slate-400">
                    {note.summary || note.content || 'Empty note'}
                  </span>
                  <span className="mt-1.5 block text-[10px] uppercase tracking-wide text-slate-300">
                    {formatUpdated(note.updatedAt)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(note.id)}
                  title="Delete note"
                  aria-label={`Delete ${note.title || 'Untitled note'}`}
                  className="absolute right-2 top-3 rounded-lg p-1.5 text-slate-300 opacity-0 transition hover:bg-rose-50 hover:text-rose-500 focus:opacity-100 group-hover:opacity-100"
                >
                  <Icon name="trash" className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
            {visibleNotes.length === 0 && (
              <p className="px-3 py-8 text-center text-xs text-slate-400">No notes found</p>
            )}
          </nav>

          <div className="border-t border-slate-200 px-5 py-4">
            <p className="flex items-center gap-2 text-[11px] text-slate-400">
              <Icon name="check" className="h-3.5 w-3.5 text-emerald-500" />
              Saved locally on this device
            </p>
          </div>
        </aside>

        {/* Main workspace */}
        <main className="flex min-w-0 flex-1 flex-col">
          {/* Mobile note switcher */}
          <div className="flex shrink-0 gap-2 overflow-x-auto border-b border-slate-200 bg-white px-4 py-2 md:hidden">
            {workspace.notes.map((note) => (
              <button
                key={note.id}
                type="button"
                onClick={() => setWorkspace((previous) => ({ ...previous, activeId: note.id }))}
                className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                  note.id === activeNote.id
                    ? 'bg-violet-100 text-violet-700'
                    : 'bg-slate-100 text-slate-500'
                }`}
              >
                {note.title || 'Untitled note'}
              </button>
            ))}
            <button
              type="button"
              onClick={handleNew}
              aria-label="New note"
              className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-slate-900 text-white"
            >
              <Icon name="plus" className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Header with note title */}
          <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-slate-200 bg-white/90 px-5 py-4 backdrop-blur lg:px-8">
            <div className="flex items-center gap-2 md:hidden">
              <div className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-br from-violet-500 to-indigo-600 text-white">
                <Icon name="sparkles" className="h-4 w-4" />
              </div>
            </div>

            <div className="min-w-0 flex-1">
              <input
                ref={titleRef}
                type="text"
                value={activeNote.title}
                onChange={(event) => updateNote({ title: event.target.value })}
                placeholder="Untitled note"
                aria-label="Note title"
                className="w-full bg-transparent text-xl font-semibold tracking-tight text-slate-900 outline-none placeholder:text-slate-300 lg:text-2xl"
              />
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <span>{formatUpdated(activeNote.updatedAt)}</span>
                <span className="h-1 w-1 rounded-full bg-slate-300" />
                <span>{originalWords} words</span>
                <span className="h-1 w-1 rounded-full bg-slate-300" />
                <span className={status.color}>{status.label}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={openAiSettings}
              title="AI settings"
              className="inline-flex max-w-[220px] items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-medium text-slate-500 transition hover:border-violet-200 hover:text-violet-700"
            >
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${aiStatusMeta.dot}`} />
              <span className="truncate">{aiStatusMeta.label}</span>
            </button>

            {busy && (
              <button
                type="button"
                onClick={handleCancelSummarize}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-medium text-slate-500 transition hover:bg-slate-50 hover:text-slate-700"
              >
                Cancel
              </button>
            )}

            <button
              type="button"
              onClick={handleSummarize}
              disabled={!activeNote.content.trim() || busy}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-violet-200 transition hover:from-violet-500 hover:to-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
              ) : (
                <Icon name="sparkles" className="h-4 w-4" />
              )}
              {busy ? 'Summarizing…' : 'Summarize'}
            </button>
          </header>

          {/* Editor + summary */}
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 lg:flex-row lg:overflow-hidden lg:p-6">
            <section className="flex min-h-[360px] flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm lg:min-h-0">
              <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
                <div className="flex items-center gap-2.5">
                  <span className="grid h-7 w-7 place-items-center rounded-lg bg-slate-100 text-slate-500">
                    <Icon name="note" className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-slate-800">Your note</p>
                    <p className="text-[11px] text-slate-400">Paste or type anything you want to distill</p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button type="button" onClick={handlePaste} className={iconButton} title="Paste from clipboard">
                    <Icon name="clipboard" className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Paste</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => updateNote({ content: '' })}
                    disabled={!activeNote.content}
                    className={iconButton}
                    title="Clear note"
                  >
                    <Icon name="trash" className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Clear</span>
                  </button>
                </div>
              </div>

              <textarea
                value={activeNote.content}
                onChange={(event) => updateNote({ content: event.target.value })}
                onKeyDown={(event) => {
                  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                    event.preventDefault()
                    handleSummarize()
                  }
                }}
                placeholder="Paste your text here…"
                aria-label="Note content"
                className="min-h-[220px] flex-1 resize-none bg-transparent px-5 py-5 text-[15px] leading-7 text-slate-700 outline-none placeholder:text-slate-300 lg:min-h-0"
              />

              <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-5 py-3 text-[11px] text-slate-400">
                <span>
                  Tip: press <kbd className="rounded border border-slate-200 bg-slate-50 px-1 py-0.5 font-sans">Ctrl</kbd> +{' '}
                  <kbd className="rounded border border-slate-200 bg-slate-50 px-1 py-0.5 font-sans">Enter</kbd> to summarize
                </span>
                <span className="shrink-0">{activeNote.content.length} chars</span>
              </div>
            </section>

            <section className="relative flex min-h-[360px] w-full flex-col overflow-hidden rounded-2xl border border-violet-100 bg-gradient-to-b from-[#faf8ff] to-white shadow-sm lg:min-h-0 lg:w-[42%]">
              <div className="flex shrink-0 items-center justify-between border-b border-violet-100/80 px-5 py-3">
                <div className="flex items-center gap-2.5">
                  <span className="grid h-7 w-7 place-items-center rounded-lg bg-violet-100 text-violet-600">
                    <Icon name="sparkles" className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-slate-800">AI summary</p>
                    <p className="text-[11px] text-slate-400">Key ideas from your note</p>
                  </div>
                </div>
                <span
                  title={activeNote.aiModel ? `Generated with ${activeNote.aiModel}` : 'Ollama'}
                  className="max-w-[140px] truncate rounded-full bg-white px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-violet-500 ring-1 ring-violet-100"
                >
                  {activeNote.aiModel === 'Built-in summarizer'
                    ? 'offline'
                    : activeNote.aiModel || aiSettings.model || 'ollama'}
                </span>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
                {busy ? (
                  <div className="space-y-4">
                    <div className="h-3 w-1/3 animate-pulse rounded bg-violet-100" />
                    <div className="h-4 w-full animate-pulse rounded bg-slate-100" />
                    <div className="h-4 w-11/12 animate-pulse rounded bg-slate-100" />
                    <div className="h-4 w-4/5 animate-pulse rounded bg-slate-100" />
                    <div className="h-4 w-2/3 animate-pulse rounded bg-slate-100" />
                    <p className="pt-2 text-xs leading-5 text-violet-500">
                      Thinking with {aiSettings.model || 'Ollama'}… local models can take a few seconds.
                    </p>
                  </div>
                ) : aiError ? (
                  <div className="flex min-h-[220px] flex-col justify-center">
                    <div className="rounded-xl border border-rose-200 bg-rose-50/80 p-4">
                      <div className="flex items-start gap-2.5">
                        <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-rose-100 text-rose-500">
                          <Icon name="alert" className="h-4 w-4" />
                        </span>
                        <div>
                          <p className="text-sm font-semibold text-rose-800">{aiError.title}</p>
                          <p className="mt-1 text-xs leading-5 text-rose-600">{aiError.message}</p>
                        </div>
                      </div>

                      {aiError.code === 'unreachable' && (
                        <pre className="mt-3 overflow-x-auto rounded-lg bg-white/80 px-3 py-2 font-mono text-[11px] leading-5 text-slate-600 ring-1 ring-rose-100">
                          {'ollama serve\nollama pull llama3.2:3b'}
                        </pre>
                      )}

                      <div className="mt-4 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={openAiSettings}
                          className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-700"
                        >
                          AI settings
                        </button>
                        <button
                          type="button"
                          onClick={handleOfflineSummary}
                          className="rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50"
                        >
                          Use offline summary
                        </button>
                      </div>
                    </div>
                  </div>
                ) : activeNote.summary ? (
                  <div className="space-y-5">
                    {isStale && (
                      <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-700">
                        <Icon name="clock" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>
                          This note changed since the summary was made.{' '}
                          <button type="button" onClick={handleSummarize} className="font-semibold underline">
                            Regenerate
                          </button>
                        </span>
                      </div>
                    )}

                    <div className="rounded-xl border border-violet-100 bg-white/80 p-4 shadow-sm">
                      <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-violet-500">
                        In a nutshell
                      </p>
                      <p className="mt-2 text-[14px] leading-7 text-slate-700">{activeNote.summary}</p>
                    </div>

                    {activeNote.keyPoints.length > 0 && (
                      <div>
                        <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">
                          Key points
                        </p>
                        <ul className="mt-2.5 space-y-2">
                          {activeNote.keyPoints.map((point, index) => (
                            <li key={index} className="flex gap-2.5 text-[13px] leading-6 text-slate-600">
                              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-violet-400" />
                              {point}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <div className="rounded-xl border border-slate-100 bg-white/70 px-3 py-2.5">
                        <p className="text-lg font-semibold text-slate-800">{originalWords}</p>
                        <p className="text-[10px] uppercase tracking-wide text-slate-400">Original words</p>
                      </div>
                      <div className="rounded-xl border border-slate-100 bg-white/70 px-3 py-2.5">
                        <p className="text-lg font-semibold text-violet-600">{summaryWords}</p>
                        <p className="text-[10px] uppercase tracking-wide text-slate-400">Summary words</p>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex h-full min-h-[220px] flex-col items-center justify-center text-center">
                    {(aiStatus === 'offline' || aiStatus === 'no-models') && (
                      <div className="mb-5 w-full rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-left text-xs leading-5 text-amber-700">
                        <p className="font-semibold">
                          {aiStatus === 'offline' ? "Ollama isn't reachable" : 'No models installed'}
                        </p>
                        <p className="mt-0.5">
                          {aiStatus === 'offline'
                            ? 'Start Ollama, then connect it in AI settings.'
                            : 'Pull a model such as llama3.2:3b, then refresh AI settings.'}
                        </p>
                        <button type="button" onClick={openAiSettings} className="mt-1.5 font-semibold underline">
                          Open AI settings
                        </button>
                      </div>
                    )}
                    <div className="grid h-14 w-14 place-items-center rounded-2xl bg-violet-100/70 text-violet-500">
                      <Icon name="sparkles" className="h-6 w-6" />
                    </div>
                    <p className="mt-4 text-sm font-semibold text-slate-700">Your summary will appear here</p>
                    <p className="mt-1 max-w-[240px] text-xs leading-5 text-slate-400">
                      Paste text on the left and press Summarize to pull out the main ideas.
                    </p>
                  </div>
                )}
              </div>

              <div className="flex shrink-0 items-center justify-between gap-2 border-t border-violet-100/80 bg-white/60 px-5 py-3">
                <span className="text-[11px] text-slate-400">
                  {activeNote.summary ? `${reduction}% shorter than original` : 'Waiting for text'}
                </span>
                <button
                  type="button"
                  onClick={handleCopy}
                  disabled={!activeNote.summary}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-violet-600 transition hover:bg-violet-100 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Icon name="copy" className="h-3.5 w-3.5" />
                  Copy
                </button>
              </div>
            </section>
          </div>
        </main>
      </div>

      {settingsOpen && (
        <AiSettingsModal
          settings={aiSettings}
          models={aiModels}
          status={aiStatus}
          onRefresh={refreshModels}
          onSave={handleSaveAiSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {toast && (
        <div
          role="status"
          className="pointer-events-none fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-full bg-slate-900 px-4 py-2 text-xs font-medium text-white shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  )
}
