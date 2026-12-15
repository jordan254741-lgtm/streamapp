import { useNavigate } from 'react-router-dom'

import { downloadVideo } from '../../lib/download'
import { fetchArchiveSource } from '../../lib/movie-api'
import type { Movie } from '../../types'

const IMAGE_BASE = 'https://image.tmdb.org/t/p/w500'

interface MovieCardProps {
  movie: Movie
  onClick?: () => void
}

export default function MovieCard({ movie, onClick }: MovieCardProps) {
  const navigate = useNavigate()

  const handleDownload = async () => {
    const abortController = new AbortController()
    const sanitizeFilename = (name: string) => name.replace(/[<>:"/\\|?*]+/g, '').trim() || 'video'
    const year = movie.release_date ? movie.release_date.split('-')[0] : ''
    const filenameBase = `${sanitizeFilename(movie.title)}${year ? ` (${year})` : ''}`

    try {
      const source = await fetchArchiveSource(movie.title, year)
      if (!source) {
        alert('No legal full-length download is available for this title.')
        return
      }
      const ext = source.kind === 'hls' ? '.ts' : '.mp4'
      await downloadVideo(source.url, `${filenameBase}${ext}`, source.kind, () => {}, abortController.signal)
    } catch (err) {
      console.error('Download failed:', err)
      alert('Download failed. The source may be unavailable.')
    }
  }

  const posterUrl = movie.poster_path
    ? `${IMAGE_BASE}${movie.poster_path}`
    : 'https://placehold.co/500x750/f5edea/6b5050?text=No+Poster'
  const year = movie.release_date ? movie.release_date.split('-')[0] : 'N/A'
  const rating = movie.vote_average ? movie.vote_average.toFixed(1) : 'N/A'

  return (
    <div
      onClick={() => (onClick ? onClick() : navigate(`/watch/${movie.id}`))}
      className="group cursor-pointer rounded-lg overflow-hidden bg-card border border-warm-200 hover:scale-105 hover:shadow-xl transition-all duration-200"
    >
      <div className="relative aspect-[2/3] overflow-hidden">
        <img src={posterUrl} alt={movie.title} className="w-full h-full object-cover" loading="lazy" />
        <div className="absolute inset-0 bg-warm-900/60 opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-center justify-center">
          <div className="text-center px-3">
            <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-crimson flex items-center justify-center mx-auto mb-2">
              <span className="text-white text-lg sm:text-xl ml-0.5">▶</span>
            </div>
            <p className="text-white text-sm sm:text-base font-medium">Watch Now</p>
          </div>
        </div>
        <div className="absolute bottom-2 left-2 bg-warm-900/80 text-white text-xs font-bold px-2 py-1 rounded">
          <button
            onClick={e => {
              e.stopPropagation()
              handleDownload()
            }}
            className="hover:text-crimson transition"
            aria-label="Download movie"
          >
            ↓
          </button>
        </div>
        <div className="absolute top-2 right-2 bg-warm-900/80 text-yellow-400 text-xs sm:text-sm font-bold px-1.5 sm:px-2 py-0.5 sm:py-1 rounded">
          ★ {rating}
        </div>
      </div>
      <div className="p-2 sm:p-3">
        <h3 className="text-warm-900 font-semibold text-sm sm:text-base leading-tight line-clamp-2 mb-1">
          {movie.title}
        </h3>
        <p className="text-warm-500 text-xs sm:text-sm">{year}</p>
      </div>
    </div>
  )
}
