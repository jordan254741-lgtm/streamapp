import type { VercelRequest, VercelResponse } from '@vercel/node'

const SEARCH_BASE = 'https://archive.org/advancedsearch.php'
const METADATA_BASE = 'https://archive.org/metadata'
const DOWNLOAD_BASE = 'https://archive.org/download'
const FETCH_TIMEOUT = 15000

// Restrict results to Internet Archive's public-domain film collections.
const LEGAL_COLLECTIONS =
  '(collection:feature_films OR collection:film_noir OR collection:classic_movies OR collection:silent_films)'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

async function fetchWithTimeout(url: string, options: RequestInit = {}): Promise<Response> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT)
  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } finally {
    clearTimeout(timeout)
  }
}

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

interface ArchiveHit {
  identifier: string
  title?: string
  year?: string | number
  date?: string
}

async function searchDocs(query: string): Promise<ArchiveHit[]> {
  const params = new URLSearchParams()
  params.set('q', `${query} AND ${LEGAL_COLLECTIONS}`)
  params.append('fl[]', 'identifier')
  params.append('fl[]', 'title')
  params.append('fl[]', 'year')
  params.append('fl[]', 'date')
  params.set('rows', '25')
  params.set('page', '1')
  params.set('output', 'json')

  try {
    const res = await fetchWithTimeout(`${SEARCH_BASE}?${params.toString()}`, {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
    })
    if (!res.ok) return []
    const json = (await res.json()) as { response?: { docs?: ArchiveHit[] } }
    return json?.response?.docs || []
  } catch {
    return []
  }
}

function hitYear(hit: ArchiveHit): string {
  if (hit.year) return String(hit.year).slice(0, 4)
  if (hit.date) return String(hit.date).slice(0, 4)
  return ''
}

function pickBestMatch(hits: ArchiveHit[], query: string, year: string): ArchiveHit | null {
  const scored = hits
    .filter(h => h.identifier && h.title)
    .map(hit => {
      const title = normalize(hit.title || '')
      const q = normalize(query)
      let score = 0
      if (title === q) score += 100
      else if (title.includes(q)) score += 50
      else {
        const words = q.split(' ').filter(Boolean)
        const matched = words.filter(w => title.includes(w)).length
        score += matched > 0 ? (matched / words.length) * 30 : 0
      }
      if (year && hitYear(hit) === year) score += 40
      return { hit, score }
    })
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score)

  return scored.length > 0 ? scored[0].hit : null
}

interface ArchiveFile {
  name?: string
  format?: string
  size?: string | number
}

async function resolveMp4(identifier: string): Promise<{ url: string; size: number } | null> {
  try {
    const res = await fetchWithTimeout(`${METADATA_BASE}/${encodeURIComponent(identifier)}`, {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
    })
    if (!res.ok) return null
    const json = (await res.json()) as { files?: ArchiveFile[] }
    const files = json?.files || []

    const mp4s = files.filter(
      f => typeof f.name === 'string' && /\.(mp4|m4v)$/i.test(f.name) && !/sample|thumb|trailer/i.test(f.name),
    )
    if (mp4s.length === 0) return null

    mp4s.sort((a, b) => Number(b.size || 0) - Number(a.size || 0))
    const best = mp4s[0]
    const safePath = best.name!.split('/').map(encodeURIComponent).join('/')
    return {
      url: `${DOWNLOAD_BASE}/${encodeURIComponent(identifier)}/${safePath}`,
      size: Number(best.size || 0),
    }
  } catch {
    return null
  }
}

async function proxyStream(req: VercelRequest, res: VercelResponse, stream: string) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Accept-Ranges', 'bytes')

  try {
    const headers: Record<string, string> = { 'User-Agent': UA, Accept: '*/*' }
    const range = req.headers['range']
    if (typeof range === 'string') headers['Range'] = range

    const upstream = await fetchWithTimeout(stream, { headers })
    if (!upstream.ok && upstream.status !== 206) {
      return res.status(502).json({ error: `Upstream responded ${upstream.status}` })
    }

    res.status(upstream.status)
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'video/mp4')
    const len = upstream.headers.get('content-length')
    const contentRange = upstream.headers.get('content-range')
    if (len) res.setHeader('Content-Length', len)
    if (contentRange) res.setHeader('Content-Range', contentRange)

    const name = typeof req.query.filename === 'string' && req.query.filename ? req.query.filename : 'video.mp4'
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)

    if (!upstream.body) return res.end()
    const reader = upstream.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) res.write(Buffer.from(value))
    }
    res.end()
  } catch (err) {
    if (!res.headersSent) {
      return res.status(502).json({ error: err instanceof Error ? err.message : 'Stream failed' })
    }
    res.end()
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*')

  const { q, year: yearParam, stream, filename } = req.query

  if (stream && typeof stream === 'string') {
    return proxyStream(req, res, stream)
  }

  if (!q || typeof q !== 'string') {
    return res.status(400).json({ error: 'Provide q (title) or stream parameter' })
  }

  const year = typeof yearParam === 'string' ? yearParam.trim().slice(0, 4) : ''
  const cleanQuery = q.replace(/["\\]/g, ' ').trim()

  let hits = await searchDocs(`title:("${cleanQuery}")`)
  if (hits.length === 0) hits = await searchDocs(`("${cleanQuery}")`)

  const match = pickBestMatch(hits, cleanQuery, year)
  if (!match) {
    return res.status(404).json({ error: 'No public-domain film found for this title' })
  }

  const file = await resolveMp4(match.identifier)
  if (!file) {
    return res.status(404).json({ error: `Found "${match.title}" but no downloadable MP4 is available` })
  }

  return res.json({
    videoUrl: file.url,
    kind: 'mp4',
    size: file.size,
    identifier: match.identifier,
    title: match.title,
    source: 'archive.org',
  })
}
