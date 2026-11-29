"use server"

import { requireProfile } from "@/lib/current-user"
import { createAdminClient } from "@/lib/supabase/admin"
import {
  PROJECTS_BUCKET,
  PROJECT_COVER_MAX_BYTES,
  PROJECT_COVER_MIME,
} from "@/lib/project-images"

// O bucket é criado sob demanda (o `db:push` não roda SQL de storage).
let bucketReady: Promise<void> | null = null

function ensureBucket() {
  bucketReady ??= (async () => {
    const storage = createAdminClient().storage
    const { error } = await storage.getBucket(PROJECTS_BUCKET)
    if (!error) return
    const created = await storage.createBucket(PROJECTS_BUCKET, {
      public: true,
      fileSizeLimit: PROJECT_COVER_MAX_BYTES,
      allowedMimeTypes: [PROJECT_COVER_MIME],
    })
    if (created.error && !/already exists/i.test(created.error.message)) {
      throw created.error
    }
  })().catch((err) => {
    bucketReady = null
    throw err
  })
  return bucketReady
}

/**
 * URL assinada para o browser enviar a capa direto ao Storage — evita o
 * limite de corpo das Server Actions (1 MB).
 */
export async function requestProjectCoverUpload(
  size: number
): Promise<{ path: string; token: string } | { error: string }> {
  await requireProfile()
  if (size > PROJECT_COVER_MAX_BYTES) return { error: "Imagem maior que 5 MB." }
  try {
    await ensureBucket()
    const path = `covers/${crypto.randomUUID()}.jpg`
    const { data, error } = await createAdminClient()
      .storage.from(PROJECTS_BUCKET)
      .createSignedUploadUrl(path)
    if (error) throw error
    return { path: data.path, token: data.token }
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Erro ao preparar o envio." }
  }
}
