import "server-only"

import { createAdminClient } from "@/lib/supabase/admin"
import { PROJECTS_BUCKET } from "@/lib/project-images"

/** Apaga a capa do Storage. Falha aqui não deve derrubar a operação principal. */
export async function removeProjectCover(path: string | null | undefined) {
  if (!path) return
  try {
    await createAdminClient().storage.from(PROJECTS_BUCKET).remove([path])
  } catch {
    // Arquivo órfão no bucket é aceitável; o dado no banco já foi salvo.
  }
}

/** Copia a capa (clone de projeto) para que cada projeto tenha o seu arquivo. */
export async function copyProjectCover(path: string | null | undefined): Promise<string | null> {
  if (!path) return null
  const target = `covers/${crypto.randomUUID()}.jpg`
  const { error } = await createAdminClient().storage.from(PROJECTS_BUCKET).copy(path, target)
  return error ? null : target
}
