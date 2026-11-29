"use server"

import { z } from "zod"
import { eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db } from "@/db"
import { filaments } from "@/db/schema"
import { requireProfile } from "@/lib/current-user"

const filamentSchema = z.object({
  name: z.string().trim().min(1, "Informe o nome."),
  vendor: z.string().trim().optional().nullable(),
  materialType: z.string().trim().optional().nullable(),
  category: z.string().trim().optional().nullable(),
  colors: z.array(z.string().trim().min(1)).default([]),
  diameterMm: z.coerce.number().positive(),
  price: z.coerce.number().min(0),
  weightKg: z.coerce.number().positive(),
  density: z.coerce.number().positive(),
  nozzleTemp: z.coerce.number().positive(),
  bedTemp: z.coerce.number().min(0),
  lengthM: z.coerce.number().positive(),
  remainingWeightG: z.coerce.number().min(0),
})

export type FilamentActionState = { error?: string } | null

function parseFilamentForm(formData: FormData) {
  const colorsRaw = String(formData.get("colors") ?? "")
  const colors = colorsRaw
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean)

  return filamentSchema.parse({
    name: formData.get("name"),
    vendor: formData.get("vendor") || null,
    materialType: formData.get("materialType") || null,
    category: formData.get("category") || null,
    colors,
    diameterMm: formData.get("diameterMm"),
    price: formData.get("price"),
    weightKg: formData.get("weightKg"),
    density: formData.get("density"),
    nozzleTemp: formData.get("nozzleTemp"),
    bedTemp: formData.get("bedTemp"),
    lengthM: formData.get("lengthM"),
    remainingWeightG: formData.get("remainingWeightG"),
  })
}

export async function createFilament(
  _prevState: FilamentActionState,
  formData: FormData
): Promise<FilamentActionState> {
  await requireProfile()
  try {
    const data = parseFilamentForm(formData)
    await db.insert(filaments).values(data)
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Erro ao salvar." }
  }
  revalidatePath("/filaments")
  return null
}

export type FilamentInput = z.input<typeof filamentSchema>

/**
 * Cadastro rápido a partir de outra tela (ex.: importação do .3mf no
 * projeto) — devolve a bobina criada para já ser vinculada.
 */
export async function createFilamentInline(
  values: FilamentInput
): Promise<{ error?: string; filament?: typeof filaments.$inferSelect }> {
  await requireProfile()
  const parsed = filamentSchema.safeParse(values)
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." }
  }
  try {
    const [filament] = await db.insert(filaments).values(parsed.data).returning()
    revalidatePath("/filaments")
    return { filament }
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Erro ao salvar." }
  }
}

export async function updateFilament(
  id: string,
  _prevState: FilamentActionState,
  formData: FormData
): Promise<FilamentActionState> {
  await requireProfile()
  try {
    const data = parseFilamentForm(formData)
    await db
      .update(filaments)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(filaments.id, id))
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Erro ao salvar." }
  }
  revalidatePath("/filaments")
  return null
}

export async function deleteFilament(id: string) {
  await requireProfile()
  await db.delete(filaments).where(eq(filaments.id, id))
  revalidatePath("/filaments")
}

/**
 * Registra uma nova bobina com as mesmas especificações de outra. O estoque
 * nasce cheio (weightKg * 1000) — é uma bobina nova, não o restante da
 * original.
 */
export async function cloneFilament(id: string) {
  await requireProfile()
  const [filament] = await db.select().from(filaments).where(eq(filaments.id, id)).limit(1)
  if (!filament) throw new Error("Filamento não encontrado.")

  await db.insert(filaments).values({
    name: filament.name,
    vendor: filament.vendor,
    materialType: filament.materialType,
    category: filament.category,
    colors: filament.colors,
    diameterMm: filament.diameterMm,
    price: filament.price,
    weightKg: filament.weightKg,
    density: filament.density,
    nozzleTemp: filament.nozzleTemp,
    bedTemp: filament.bedTemp,
    lengthM: filament.lengthM,
    remainingWeightG: filament.weightKg * 1000,
  })

  revalidatePath("/filaments")
}
