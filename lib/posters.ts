/** Bucket público do Supabase Storage com as imagens dos posters. */
export const POSTERS_BUCKET = "posters"

export const POSTER_MAX_BYTES = 10 * 1024 * 1024
export const POSTER_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"]

/** URL pública da imagem (bucket público — não precisa de URL assinada). */
export function posterImageUrl(path: string) {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""
  return `${base}/storage/v1/object/public/${POSTERS_BUCKET}/${path}`
}

type PosterWindow = { active: boolean; startsAt: Date | null; endsAt: Date | null }

/** Se o poster aparece na vitrine agora (ativo e dentro do período, se houver). */
export function isPosterLive(p: PosterWindow, now = new Date()) {
  if (!p.active) return false
  if (p.startsAt && p.startsAt > now) return false
  if (p.endsAt && p.endsAt < now) return false
  return true
}
