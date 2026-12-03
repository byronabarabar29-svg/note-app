// Ollama client for local LLM summaries.
// Docs: https://github.com/ollama/ollama/blob/main/docs/api.md

export const DEFAULT_OLLAMA_URL = 'http://localhost:11434'
export const SETTINGS_KEY = 'notely.ollama.v1'
export const MAX_INPUT_CHARS = 24000

const CONNECTION_TIMEOUT_MS = 6000
const GENERATION_TIMEOUT_MS = 180000

const PREFERRED_MODELS = [
  'llama3.2:3b',
  'llama3.2:1b',
  'llama3.1:8b',
  'qwen2.5:3b',
  'qwen2.5:1.5b',
  'mistral:7b',
  'gemma3:4b',
  'phi3.5:3.8b',
  'phi3:mini',
]

const SYSTEM_PROMPT = `You are an expert note summarizer. Respond with only a JSON object that matches this shape:
{"summary":"...","keyPoints":["...","...","..."]}

Rules:
- "summary" is 2-4 concise sentences that capture the main ideas in clear, neutral prose.
- "keyPoints" contains 3-5 short standalone points, each under 18 words.
- Use the same language as the source text.
- Preserve names, numbers, and conclusions from the source.
- Do not invent facts. Do not use Markdown. Do not wrap the JSON in code fences.`

export class OllamaError extends Error {
  constructor(message, code) {
    super(message)
    this.name = 'OllamaError'
    this.code = code
  }
}

export function normalizeOllamaUrl(value) {
  let url = String(value || '').trim()
  if (!url) url = DEFAULT_OLLAMA_URL
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`
  return url.replace(/\/+$/, '')
}

export function loadAiSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    if (!raw) return { url: DEFAULT_OLLAMA_URL, model: '' }
    const parsed = JSON.parse(raw)
    return {
      url: normalizeOllamaUrl(parsed?.url),
      model: typeof parsed?.model === 'string' ? parsed.model.trim() : '',
    }
  } catch {
    return { url: DEFAULT_OLLAMA_URL, model: '' }
  }
}

export function saveAiSettings(settings) {
  const clean = {
    url: normalizeOllamaUrl(settings?.url),
    model: String(settings?.model || '').trim(),
  }
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(clean))
  return clean
}

export function pickRecommendedModel(models) {
  const names = (Array.isArray(models) ? models : [])
    .map((entry) => (typeof entry === 'string' ? entry : entry?.name))
    .filter(Boolean)

  if (!names.length) return ''

  for (const preferred of PREFERRED_MODELS) {
    const exact = names.find((name) => name === preferred)
    if (exact) return exact

    const family = preferred.split(':')[0]
    const sameFamily = names.find((name) => name.startsWith(`${family}:`))
    if (sameFamily) return sameFamily
  }

  return names.find((name) => /llama|qwen|mistral|gemma|phi/i.test(name)) || names[0]
}

function createAbortBridge(signal, timeoutMs) {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => {
    controller.abort(new DOMException('Timed out', 'TimeoutError'))
  }, timeoutMs)

  const forwardAbort = () => controller.abort(new DOMException('Cancelled', 'AbortError'))

  if (signal) {
    if (signal.aborted) forwardAbort()
    else signal.addEventListener('abort', forwardAbort, { once: true })
  }

  return {
    signal: controller.signal,
    cleanup() {
      clearTimeout(timeoutId)
      signal?.removeEventListener('abort', forwardAbort)
    },
  }
}

function connectionError(error, base) {
  if (error instanceof OllamaError) return error
  if (error?.name === 'AbortError') return error
  if (error?.name === 'TimeoutError') {
    return new OllamaError(`Timed out connecting to Ollama at ${base}.`, 'unreachable')
  }
  return new OllamaError(`Could not reach Ollama at ${base}. Make sure it is running.`, 'unreachable')
}

export async function listModels(url, { signal, timeoutMs = CONNECTION_TIMEOUT_MS } = {}) {
  const base = normalizeOllamaUrl(url)
  const bridge = createAbortBridge(signal, timeoutMs)

  try {
    const response = await fetch(`${base}/api/tags`, { signal: bridge.signal })
    if (!response.ok) {
      throw new OllamaError(`Ollama returned HTTP ${response.status} while listing models.`, 'http')
    }
    const data = await response.json()
    return Array.isArray(data?.models) ? data.models : []
  } catch (error) {
    throw connectionError(error, base)
  } finally {
    bridge.cleanup()
  }
}

function stripCodeFence(value) {
  return value
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
}

export function parseSummaryPayload(content) {
  const raw = String(content || '').trim()
  if (!raw) return { summary: '', keyPoints: [] }

  const candidates = [raw, stripCodeFence(raw)]
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start !== -1 && end > start) candidates.push(raw.slice(start, end + 1))

  for (const candidate of candidates) {
    try {
      const data = JSON.parse(candidate)
      if (!data || typeof data !== 'object') continue

      const summary = [data.summary, data.abstract, data.tldr].find(
        (value) => typeof value === 'string' && value.trim(),
      )
      if (!summary) continue

      const points = data.keyPoints ?? data.key_points ?? data.points
      return {
        summary: summary.trim(),
        keyPoints: Array.isArray(points)
          ? points
              .filter((point) => typeof point === 'string' && point.trim())
              .map((point) => point.trim())
              .slice(0, 6)
          : [],
      }
    } catch {
      // Try the next candidate.
    }
  }

  // Some models ignore the JSON instruction. If the reply is plain prose, keep it.
  const plain = stripCodeFence(raw)
  const looksStructured = plain.startsWith('{') || plain.startsWith('[') || plain.includes('{')
  if (!looksStructured && plain.split(/\s+/).length >= 5) {
    return { summary: plain, keyPoints: [] }
  }

  return { summary: '', keyPoints: [] }
}

export async function summarizeWithOllama({ text, url, model, signal, timeoutMs = GENERATION_TIMEOUT_MS }) {
  const source = String(text || '').trim()
  if (!source) throw new OllamaError('There is no text to summarize.', 'empty')

  const base = normalizeOllamaUrl(url)
  let resolvedModel = String(model || '').trim()

  if (!resolvedModel) {
    const models = await listModels(base, { signal })
    resolvedModel = pickRecommendedModel(models)
    if (!resolvedModel) {
      throw new OllamaError(
        'Ollama is running, but no models are installed. Run "ollama pull llama3.2:3b" in a terminal.',
        'no-models',
      )
    }
  }

  const truncated = source.length > MAX_INPUT_CHARS
  const input = truncated ? source.slice(0, MAX_INPUT_CHARS) : source
  const bridge = createAbortBridge(signal, timeoutMs)

  try {
    const response = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: resolvedModel,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: `Summarize this note:\n\n"""\n${input}\n"""` },
        ],
        stream: false,
        format: 'json',
        options: {
          temperature: 0.2,
          num_predict: 600,
        },
      }),
      signal: bridge.signal,
    })

    if (!response.ok) {
      let message = `Ollama returned HTTP ${response.status}.`
      try {
        const body = await response.json()
        if (typeof body?.error === 'string' && body.error.trim()) message = body.error.trim()
      } catch {
        // Keep the HTTP status message.
      }
      const code = /not found|does not exist|try pulling|pull the model/i.test(message)
        ? 'model-missing'
        : 'http'
      throw new OllamaError(message, code)
    }

    const data = await response.json()
    const content = data?.message?.content ?? data?.response ?? ''
    const parsed = parseSummaryPayload(content)

    if (!parsed.summary) {
      throw new OllamaError(
        'The model did not return a usable summary. Try a different model or a shorter note.',
        'bad-response',
      )
    }

    return {
      summary: parsed.summary,
      keyPoints: parsed.keyPoints,
      model: data?.model || resolvedModel,
      truncated,
    }
  } catch (error) {
    if (error instanceof OllamaError) throw error
    if (error?.name === 'AbortError') throw error
    if (error?.name === 'TimeoutError') {
      throw new OllamaError(
        'The model took too long to respond. Try a smaller model or a shorter note.',
        'timeout',
      )
    }
    throw new OllamaError(`Could not reach Ollama at ${base}. Make sure it is running.`, 'unreachable')
  } finally {
    bridge.cleanup()
  }
}
