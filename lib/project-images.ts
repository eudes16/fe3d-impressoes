/** Bucket público do Supabase Storage com as capas dos projetos. */
export const PROJECTS_BUCKET = "projects"

// O browser converte tudo para JPEG antes de enviar (ver
// components/quotes/project-cover-field) — o react-pdf só lê JPG/PNG.
export const PROJECT_COVER_MIME = "image/jpeg"
export const PROJECT_COVER_MAX_BYTES = 5 * 1024 * 1024
export const PROJECT_COVER_MAX_SIDE = 1600

/** URL pública da capa (bucket público — não precisa de URL assinada). */
export function projectCoverUrl(path: string) {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""
  return `${base}/storage/v1/object/public/${PROJECTS_BUCKET}/${path}`
}

/** Imagem principal do projeto: a capa enviada ou, sem ela, a miniatura do fatiador. */
export function projectImageUrl(p: { coverImagePath: string | null; thumbnailUrl: string | null }) {
  return p.coverImagePath ? projectCoverUrl(p.coverImagePath) : p.thumbnailUrl
}
