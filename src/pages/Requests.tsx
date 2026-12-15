import type { User } from '@supabase/supabase-js'
import { FormEvent, useCallback, useEffect, useState } from 'react'

import Layout from '../components/Layout'
import { supabase } from '../lib/supabase'
import type { Request } from '../types'

const STATUS_STYLES: Record<string, string> = {
  pending: 'bg-yellow-50 text-yellow-800 border border-yellow-300',
  sourcing: 'bg-blue-50 text-blue-800 border border-blue-300',
  available: 'bg-green-50 text-green-800 border border-green-300',
  rejected: 'bg-red-50 text-red-800 border border-red-300',
}

interface RequestsProps {
  user: User
}

export default function Requests({ user }: RequestsProps) {
  const [requests, setRequests] = useState<Request[]>([])
  const [voteCounts, setVoteCounts] = useState<Record<string, number>>({})
  const [userVotes, setUserVotes] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [duplicate, setDuplicate] = useState<Request | null>(null)
  const [success, setSuccess] = useState('')
  const [form, setForm] = useState({
    title: '',
    release_year: '',
    language: '',
    notes: '',
  })

  const fetchAll = useCallback(async () => {
    setLoading(true)
    const [{ data: reqs }, { data: allVotes }, { data: myVotes }] = await Promise.all([
      supabase.from('requests').select('*').order('created_at', { ascending: false }),
      supabase.from('request_votes').select('request_id'),
      supabase.from('request_votes').select('request_id').eq('user_id', user.id),
    ])
    const counts: Record<string, number> = {}
    for (const v of (allVotes || []) as Array<{ request_id: string }>) {
      counts[v.request_id] = (counts[v.request_id] || 0) + 1
    }
    const sorted = ((reqs as Request[]) || []).sort((a, b) => (counts[b.id] || 0) - (counts[a.id] || 0))
    setRequests(sorted)
    setVoteCounts(counts)
    setUserVotes(new Set(((myVotes || []) as Array<{ request_id: string }>).map(v => v.request_id)))
    setLoading(false)
  }, [user.id])

  useEffect(() => {
    fetchAll()
  }, [fetchAll])

  // Vote counts are aggregated client-side from request_votes because RLS
  // blocks regular users from updating requests.vote_count directly.
  const handleVote = async (req: Request) => {
    const alreadyVoted = userVotes.has(req.id)
    const delta = alreadyVoted ? -1 : 1

    setVoteCounts(prev => ({
      ...prev,
      [req.id]: Math.max(0, (prev[req.id] ?? req.vote_count) + delta),
    }))
    setUserVotes(prev => {
      const s = new Set(prev)
      if (alreadyVoted) s.delete(req.id)
      else s.add(req.id)
      return s
    })

    const { error } = alreadyVoted
      ? await supabase.from('request_votes').delete().eq('user_id', user.id).eq('request_id', req.id)
      : await supabase.from('request_votes').insert({ user_id: user.id, request_id: req.id })

    if (error) {
      console.error('Vote failed:', error)
      setVoteCounts(prev => ({
        ...prev,
        [req.id]: Math.max(0, (prev[req.id] ?? req.vote_count) - delta),
      }))
      setUserVotes(prev => {
        const s = new Set(prev)
        if (alreadyVoted) s.add(req.id)
        else s.delete(req.id)
        return s
      })
    }
  }

  const checkDuplicate = async (title: string) => {
    if (title.length < 2) {
      setDuplicate(null)
      return
    }
    const { data } = await supabase.from('requests').select('*').ilike('title', `%${title}%`).limit(1)
    setDuplicate(data && data.length > 0 ? (data[0] as Request) : null)
  }

  const handleTitleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm(f => ({ ...f, title: e.target.value }))
    checkDuplicate(e.target.value)
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!form.title.trim()) return
    setSubmitting(true)

    const { error } = await supabase.from('requests').insert({
      user_id: user.id,
      title: form.title.trim(),
      release_year: form.release_year ? parseInt(form.release_year) : null,
      language: form.language.trim() || null,
      notes: form.notes.trim() || null,
    })

    if (!error) {
      setSuccess(`"${form.title}" has been requested!`)
      setForm({ title: '', release_year: '', language: '', notes: '' })
      setDuplicate(null)
      setShowForm(false)
      fetchAll()
      setTimeout(() => setSuccess(''), 4000)
    }
    setSubmitting(false)
  }

  return (
    <Layout user={user} maxWidth="lg" showBack backTo="/browse" backLabel="Browse">
      <div className="flex items-center justify-between mb-6">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-warm-900">Movie Requests</h1>
          <p className="text-warm-500 text-xs sm:text-sm mt-1">
            Vote for movies you want added. Most voted gets added first.
          </p>
        </div>
        <button
          onClick={() => {
            setShowForm(f => !f)
            setDuplicate(null)
          }}
          className="bg-crimson hover:bg-crimson-hover text-white px-4 sm:px-5 py-2 rounded-lg font-semibold transition text-sm whitespace-nowrap ml-4"
        >
          {showForm ? 'Cancel' : '+ Request Movie'}
        </button>
      </div>

      {success && (
        <div className="bg-green-50 border border-green-300 text-green-800 px-4 py-3 rounded-lg mb-6 text-sm">
          ✓ {success}
        </div>
      )}

      {showForm && (
        <div className="bg-card border border-warm-200 rounded-xl p-4 sm:p-6 mb-8">
          <h2 className="text-lg font-semibold mb-4 text-warm-900">Request a Movie</h2>

          {duplicate && (
            <div className="bg-yellow-50 border border-yellow-300 rounded-lg p-4 mb-4">
              <p className="text-yellow-800 text-sm font-medium mb-2">Similar request already exists:</p>
              <p className="text-warm-900 font-semibold">
                {duplicate.title}
                {duplicate.release_year && (
                  <span className="text-warm-500 font-normal ml-2">({duplicate.release_year})</span>
                )}
              </p>
              <p className="text-warm-500 text-sm mt-1">
                {voteCounts[duplicate.id] ?? duplicate.vote_count} votes · {duplicate.status}
              </p>
              <button
                onClick={() => {
                  handleVote(duplicate)
                  setShowForm(false)
                }}
                className="mt-3 bg-yellow-500 hover:bg-yellow-600 text-white px-4 py-2 rounded-lg text-sm font-medium"
              >
                Upvote this instead
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div>
              <label className="text-sm text-warm-600 mb-1 block">Movie Title *</label>
              <input
                type="text"
                placeholder="e.g. The Dark Knight"
                value={form.title}
                onChange={handleTitleChange}
                className="w-full bg-card border border-warm-200 rounded-lg px-4 py-3 text-warm-900 placeholder-warm-400 outline-none focus:border-crimson transition"
                required
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-sm text-warm-600 mb-1 block">Release Year</label>
                <input
                  type="number"
                  placeholder="e.g. 2008"
                  value={form.release_year}
                  onChange={e => setForm(f => ({ ...f, release_year: e.target.value }))}
                  min="1900"
                  max="2026"
                  className="w-full bg-card border border-warm-200 rounded-lg px-4 py-3 text-warm-900 placeholder-warm-400 outline-none focus:border-crimson transition"
                />
              </div>
              <div>
                <label className="text-sm text-warm-600 mb-1 block">Language</label>
                <input
                  type="text"
                  placeholder="e.g. English, Swahili"
                  value={form.language}
                  onChange={e => setForm(f => ({ ...f, language: e.target.value }))}
                  className="w-full bg-card border border-warm-200 rounded-lg px-4 py-3 text-warm-900 placeholder-warm-400 outline-none focus:border-crimson transition"
                />
              </div>
            </div>
            <div>
              <label className="text-sm text-warm-600 mb-1 block">Notes (optional)</label>
              <textarea
                placeholder="Any extra details..."
                value={form.notes}
                onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                rows={2}
                className="w-full bg-card border border-warm-200 rounded-lg px-4 py-3 text-warm-900 placeholder-warm-400 outline-none focus:border-crimson transition resize-none"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="bg-crimson hover:bg-crimson-hover text-white py-3 rounded-lg font-semibold transition disabled:opacity-50"
            >
              {submitting ? 'Submitting...' : 'Submit Request'}
            </button>
          </form>
        </div>
      )}

      {loading ? (
        <div className="flex flex-col gap-3 animate-pulse">
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="bg-card border border-warm-200 rounded-xl p-4 sm:p-5 flex items-center gap-3 sm:gap-5"
            >
              <div className="w-6 sm:w-8 text-center flex-shrink-0">
                <div className="h-6 w-6 bg-warm-100 rounded mx-auto" />
              </div>
              <div className="flex-1 min-w-0 space-y-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="h-5 w-48 bg-warm-100 rounded" />
                  <div className="h-5 w-16 bg-warm-100 rounded" />
                  <div className="h-5 w-20 bg-warm-100 rounded" />
                </div>
                <div className="h-3 w-32 bg-warm-100 rounded" />
              </div>
              <div className="flex flex-col items-center px-3 sm:px-4 py-2 sm:py-3">
                <div className="h-4 w-4 bg-warm-100 rounded mb-1" />
                <div className="h-4 w-6 bg-warm-100 rounded" />
              </div>
            </div>
          ))}
        </div>
      ) : requests.length === 0 ? (
        <div className="text-center py-20">
          <p className="text-warm-600 text-lg">No requests yet.</p>
          <p className="text-warm-500 text-sm mt-2">Be the first to request a movie!</p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {requests.map((req, index) => (
            <div
              key={req.id}
              className="bg-card border border-warm-200 rounded-xl p-4 sm:p-5 flex items-center gap-3 sm:gap-5 hover:border-warm-300 transition"
            >
              <span className="text-xl sm:text-2xl font-bold text-warm-400 w-6 sm:w-8 text-center flex-shrink-0">
                {index + 1}
              </span>

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
                  <h3 className="font-semibold text-warm-900 text-sm sm:text-base truncate">{req.title}</h3>
                  {req.release_year && <span className="text-warm-500 text-xs sm:text-sm">({req.release_year})</span>}
                  <span
                    className={`text-xs px-2 py-0.5 rounded-full capitalize ${STATUS_STYLES[req.status] || STATUS_STYLES.pending}`}
                  >
                    {req.status}
                  </span>
                </div>
                {req.language && <p className="text-warm-500 text-xs mt-1">Language: {req.language}</p>}
                {req.notes && <p className="text-warm-500 text-xs mt-1 truncate">{req.notes}</p>}
              </div>

              <button
                onClick={() => handleVote(req)}
                className={`flex flex-col items-center px-3 sm:px-4 py-2 sm:py-3 rounded-xl border transition flex-shrink-0 ${
                  userVotes.has(req.id)
                    ? 'bg-crimson border-crimson text-white'
                    : 'bg-card border-warm-300 text-warm-600 hover:border-crimson hover:text-crimson'
                }`}
              >
                <span className="text-base sm:text-lg leading-none">▲</span>
                <span className="text-xs sm:text-sm font-bold mt-1">{voteCounts[req.id] ?? req.vote_count}</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </Layout>
  )
}
