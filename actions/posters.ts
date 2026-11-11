"use server"

import { z } from "zod"
import { asc, eq, max } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db } from "@/db"
import { posters } from "@/db/schema"
import { requireProfile } from "@/lib/current-user"
import { createAdminClient } from "@/lib/supabase/admin"
import { POSTERS_BUCKET, POSTER_MAX_BYTES, POSTER_MIME_TYPES } from "@/lib/posters"

const posterSchema = z
  .object({
    title: z.string().trim().min(1, "Informe o título."),
    description: z.string().trim().optional().nullable(),
    imagePath: z.string().trim().min(1, "Envie a imagem do poster."),
    linkUrl: z.url("Link inválido.").optional().nullable(),
    active: z.boolean(),
    featured: z.boolean(),
    // ISO já convertido no browser (início/fim do dia no fuso de quem cadastrou).
    startsAt: z.coerce.date().optional().nullable(),
    endsAt: z.coerce.date().optional().nullable(),
  })
  .refine((p) => !p.startsAt || !p.endsAt || p.startsAt <= p.endsAt, {
    message: "A data final deve ser depois da inicial.",
  })

export type PosterActionState = { error?: string } | null

function parsePosterForm(formData: FormData) {
  const result = posterSchema.safeParse({
    title: formData.get("title"),
    description: formData.get("description") || null,
    imagePath: formData.get("imagePath"),
    linkUrl: formData.get("linkUrl") || null,
    active: formData.get("active") === "on",
    featured: formData.get("featured") === "on",
    startsAt: formData.get("startsAt") || null,
    endsAt: formData.get("endsAt") || null,
  })
  if (!result.success) throw new Error(result.error.issues[0].message)
  return result.data
}

function revalidatePosters() {
  revalidatePath("/posters")
  revalidatePath("/vitrine")
}

// O bucket é criado sob demanda (o `db:push` não roda SQL de storage).
let bucketReady: Promise<void> | null = null

function ensureBucket() {
  bucketReady ??= (async () => {
    const storage = createAdminClient().storage
    const { error } = await storage.getBucket(POSTERS_BUCKET)
    if (!error) return
    const created = await storage.createBucket(POSTERS_BUCKET, {
      public: true,
      fileSizeLimit: POSTER_MAX_BYTES,
      allowedMimeTypes: POSTER_MIME_TYPES,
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

async function removeImage(path: string) {
  await createAdminClient().storage.from(POSTERS_BUCKET).remove([path])
}

/**
 * URL assinada para o browser enviar a imagem direto ao Storage — evita o
 * limite de corpo das Server Actions (1 MB) e da hospedagem.
 */
export async function requestPosterUpload(
  contentType: string,
  size: number
): Promise<{ path: string; token: string } | { error: string }> {
  await requireProfile()
  if (!POSTER_MIME_TYPES.includes(contentType)) {
    return { error: "Formato não suportado — use JPEG, PNG, WebP ou GIF." }
  }
  if (size > POSTER_MAX_BYTES) return { error: "Imagem maior que 10 MB." }

  try {
    await ensureBucket()
    const ext = contentType.split("/")[1].replace("jpeg", "jpg")
    const path = `${crypto.randomUUID()}.${ext}`
    const { data, error } = await createAdminClient()
      .storage.from(POSTERS_BUCKET)
      .createSignedUploadUrl(path)
    if (error) throw error
    return { path: data.path, token: data.token }
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Erro ao preparar o envio." }
  }
}

export async function createPoster(
  _prevState: PosterActionState,
  formData: FormData
): Promise<PosterActionState> {
  await requireProfile()
  try {
    const data = parsePosterForm(formData)
    // Novos posters entram no fim da fila.
    const [{ last }] = await db.select({ last: max(posters.sortOrder) }).from(posters)
    await db.insert(posters).values({ ...data, sortOrder: (last ?? -1) + 1 })
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Erro ao salvar." }
  }
  revalidatePosters()
  return null
}

export async function updatePoster(
  id: string,
  _prevState: PosterActionState,
  formData: FormData
): Promise<PosterActionState> {
  await requireProfile()
  try {
    const data = parsePosterForm(formData)
    const [current] = await db
      .select({ imagePath: posters.imagePath })
      .from(posters)
      .where(eq(posters.id, id))
    if (!current) return { error: "Poster não encontrado." }

    await db
      .update(posters)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(posters.id, id))
    if (current.imagePath !== data.imagePath) await removeImage(current.imagePath)
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Erro ao salvar." }
  }
  revalidatePosters()
  return null
}

export async function deletePoster(id: string) {
  await requireProfile()
  const [deleted] = await db
    .delete(posters)
    .where(eq(posters.id, id))
    .returning({ imagePath: posters.imagePath })
  if (deleted) await removeImage(deleted.imagePath)
  revalidatePosters()
}

export async function setPosterActive(id: string, active: boolean) {
  await requireProfile()
  await db.update(posters).set({ active, updatedAt: new Date() }).where(eq(posters.id, id))
  revalidatePosters()
}

export async function setPosterFeatured(id: string, featured: boolean) {
  await requireProfile()
  await db.update(posters).set({ featured, updatedAt: new Date() }).where(eq(posters.id, id))
  revalidatePosters()
}

/** Troca o poster de lugar com o vizinho e renumera a fila (são poucos posters). */
export async function movePoster(id: string, direction: "up" | "down") {
  await requireProfile()
  await db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: posters.id, sortOrder: posters.sortOrder })
      .from(posters)
      .orderBy(asc(posters.sortOrder), asc(posters.createdAt))
    const from = rows.findIndex((r) => r.id === id)
    const to = direction === "up" ? from - 1 : from + 1
    if (from < 0 || to < 0 || to >= rows.length) return
    ;[rows[from], rows[to]] = [rows[to], rows[from]]
    for (const [index, row] of rows.entries()) {
      if (row.sortOrder !== index) {
        await tx.update(posters).set({ sortOrder: index }).where(eq(posters.id, row.id))
      }
    }
  })
  revalidatePosters()
}
