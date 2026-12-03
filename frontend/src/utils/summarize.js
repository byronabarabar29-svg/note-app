// Lightweight, dependency-free summarizer.
// Swap `summarizeText` for an API call later without touching the UI.

const STOP_WORDS = new Set(
  `a about above after again against all am an and any are as at be because been before being below between both but by can cannot could did do does doing down during each few for from further had has have having he her here hers herself him himself his how i if in into is it its itself just me more most my myself no nor not now of off on once only or other our ours ourselves out over own same she should so some such than that the their theirs them themselves then there these they this those through to too under until up very was we were what when where which while who whom why will with you your yours yourself yourselves`
    .split(' ')
)

const SENTENCE_PATTERN = /[^.!?。！？\n]+[.!?。！？]?/g

function splitSentences(text) {
  return (text.match(SENTENCE_PATTERN) || [])
    .map((sentence) => sentence.trim())
    .filter(Boolean)
}

function words(text) {
  return text.toLowerCase().match(/[\p{L}\p{N}']+/gu) || []
}

export function wordCount(text) {
  const parts = String(text || '').trim().match(/\S+/g)
  return parts ? parts.length : 0
}

export function summarizeText(text) {
  const source = String(text || '').trim()
  if (!source) return { summary: '', keyPoints: [] }

  const sentences = splitSentences(source)
  if (!sentences.length) return { summary: source, keyPoints: [source] }

  const frequencies = new Map()
  words(source).forEach((word) => {
    if (word.length > 2 && !STOP_WORDS.has(word)) {
      frequencies.set(word, (frequencies.get(word) || 0) + 1)
    }
  })

  if (!frequencies.size) {
    const picked = sentences.slice(0, Math.min(3, sentences.length))
    return { summary: picked.join(' '), keyPoints: picked }
  }

  const ranked = sentences.map((sentence, index) => {
    const tokens = words(sentence).filter((word) => word.length > 2 && !STOP_WORDS.has(word))
    const score = tokens.reduce((total, word) => total + (frequencies.get(word) || 0), 0)
    const positionBoost = index === 0 ? 1.25 : index < 3 ? 1.1 : 1
    return { sentence, index, score: (score / Math.sqrt(tokens.length || 1)) * positionBoost }
  })

  const take = Math.min(5, sentences.length === 2 ? 1 : Math.max(2, Math.ceil(sentences.length * 0.4)))
  const picked = [...ranked]
    .sort((a, b) => b.score - a.score)
    .slice(0, take)
    .sort((a, b) => a.index - b.index)
    .map((item) => item.sentence)

  return { summary: picked.join(' '), keyPoints: picked.slice(0, 3) }
}
