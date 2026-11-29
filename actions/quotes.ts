"use server"

import { eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db } from "@/db"
import {
  quotes,
  quoteFilamentItems,
  quoteConsumableItems,
  quotePlateItems,
  orders,
} from "@/db/schema"
import { QUOTE_EDITABLE_STATUSES } from "@/lib/order-status"
import { formatOrderNumber } from "@/lib/validation/order"
import { requireProfile } from "@/lib/current-user"
import { copyProjectCover, removeProjectCover } from "@/lib/project-images-server"
import { quoteFormSchema, quoteStatusLabels, type QuoteFormValues } from "@/lib/validation/quote"
import { canTransition, type QuoteStatus } from "@/lib/quote-status"

export type QuoteActionResult = { error?: string; id?: string }

// O status não sai daqui: projeto novo nasce "Rascunho" (default do banco)
// e as mudanças passam só por changeQuoteStatus, que valida as transições.
function quoteColumns(data: QuoteFormValues) {
  return {
    clientId: data.clientId || null,
    printerId: data.printerId,
    assignedUserId: data.assignedUserId || null,
    description: data.description,
    printTimeH: data.printTimeH,
    prepTimeMin: data.prepTimeMin,
    slicingTimeMin: data.slicingTimeMin,
    materialChangeMin: data.materialChangeMin,
    transferStartMin: data.transferStartMin,
    removalMin: data.removalMin,
    supportRemovalMin: data.supportRemovalMin,
    additionalWorkMin: data.additionalWorkMin,
    consumablesMiscCost: data.consumablesMiscCost,
    markupPercent: data.markupPercent,
    realPrice: data.realPrice,
    quantity: data.quantity,
    itemsPerRun: data.itemsPerRun,
    thumbnailUrl: data.thumbnailUrl || null,
    coverImagePath: data.coverImagePath || null,
    modelName: data.modelName || null,
    source3mfFilename: data.source3mfFilename || null,
  }
}

export async function saveQuote(
  quoteId: string | null,
  values: QuoteFormValues
): Promise<QuoteActionResult> {
  const profile = await requireProfile()

  const parsed = quoteFormSchema.safeParse(values)
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." }
  }
  const data = parsed.data

  // Projeto novo criado a partir de um pedido já nasce vinculado a ele.
  let orderId: string | null = null
  if (!quoteId && data.orderId) {
    const [order] = await db
      .select({ id: orders.id, number: orders.number, status: orders.status })
      .from(orders)
      .where(eq(orders.id, data.orderId))
      .limit(1)
    if (!order) return { error: "Pedido não encontrado." }
    if (!QUOTE_EDITABLE_STATUSES.includes(order.status)) {
      return {
        error: `O pedido ${formatOrderNumber(order.number)} não aceita novos projetos neste status.`,
      }
    }
    orderId = order.id
  }

  let previousCover: string | null = null
  const id = await db.transaction(async (tx) => {
    let currentId = quoteId

    if (currentId) {
      const [current] = await tx
        .select({ coverImagePath: quotes.coverImagePath })
        .from(quotes)
        .where(eq(quotes.id, currentId))
        .limit(1)
      previousCover = current?.coverImagePath ?? null

      await tx
        .update(quotes)
        .set({ ...quoteColumns(data), updatedAt: new Date() })
        .where(eq(quotes.id, currentId))

      await tx
        .delete(quoteFilamentItems)
        .where(eq(quoteFilamentItems.quoteId, currentId))
      await tx
        .delete(quoteConsumableItems)
        .where(eq(quoteConsumableItems.quoteId, currentId))
      await tx
        .delete(quotePlateItems)
        .where(eq(quotePlateItems.quoteId, currentId))
    } else {
      const [inserted] = await tx
        .insert(quotes)
        .values({ ...quoteColumns(data), orderId, createdBy: profile.id })
        .returning({ id: quotes.id })
      currentId = inserted.id
    }

    if (data.filamentItems.length > 0) {
      await tx.insert(quoteFilamentItems).values(
        data.filamentItems.map((item) => ({ ...item, quoteId: currentId! }))
      )
    }
    if (data.consumableItems.length > 0) {
      await tx.insert(quoteConsumableItems).values(
        data.consumableItems.map((item) => ({ ...item, quoteId: currentId! }))
      )
    }
    if (data.plateItems.length > 0) {
      await tx.insert(quotePlateItems).values(
        data.plateItems.map((item) => ({ ...item, quoteId: currentId! }))
      )
    }

    return currentId!
  })

  if (previousCover && previousCover !== (data.coverImagePath || null)) {
    await removeProjectCover(previousCover)
  }

  revalidatePath("/projects")
  revalidatePath(`/projects/${id}`)
  revalidatePath("/orders", "layout")
  return { id }
}

export async function deleteQuote(id: string) {
  await requireProfile()
  const [deleted] = await db
    .delete(quotes)
    .where(eq(quotes.id, id))
    .returning({ coverImagePath: quotes.coverImagePath })
  await removeProjectCover(deleted?.coverImagePath)
  revalidatePath("/projects")
}

/**
 * Duplica um projeto (dados + itens de filamento/consumível/placa). O
 * clone sempre nasce "Rascunho", sem motivo de rejeição e sem baixar
 * estoque — é só uma cópia editável do que foi preenchido.
 */
export async function cloneQuote(id: string): Promise<QuoteActionResult> {
  const profile = await requireProfile()

  try {
    const newId = await db.transaction(async (tx) => {
      const [quote] = await tx.select().from(quotes).where(eq(quotes.id, id)).limit(1)
      if (!quote) throw new Error("Projeto não encontrado.")

      const [filamentItems, consumableItems, plateItems] = await Promise.all([
        tx.select().from(quoteFilamentItems).where(eq(quoteFilamentItems.quoteId, id)),
        tx.select().from(quoteConsumableItems).where(eq(quoteConsumableItems.quoteId, id)),
        tx.select().from(quotePlateItems).where(eq(quotePlateItems.quoteId, id)),
      ])

      const [inserted] = await tx
        .insert(quotes)
        .values({
          clientId: quote.clientId,
          printerId: quote.printerId,
          assignedUserId: quote.assignedUserId,
          description: `${quote.description} (cópia)`,
          printTimeH: quote.printTimeH,
          prepTimeMin: quote.prepTimeMin,
          slicingTimeMin: quote.slicingTimeMin,
          materialChangeMin: quote.materialChangeMin,
          transferStartMin: quote.transferStartMin,
          removalMin: quote.removalMin,
          supportRemovalMin: quote.supportRemovalMin,
          additionalWorkMin: quote.additionalWorkMin,
          consumablesMiscCost: quote.consumablesMiscCost,
          markupPercent: quote.markupPercent,
          realPrice: quote.realPrice,
          quantity: quote.quantity,
          itemsPerRun: quote.itemsPerRun,
          thumbnailUrl: quote.thumbnailUrl,
          coverImagePath: await copyProjectCover(quote.coverImagePath),
          modelName: quote.modelName,
          source3mfFilename: quote.source3mfFilename,
          createdBy: profile.id,
        })
        .returning({ id: quotes.id })
      const newId = inserted.id

      if (filamentItems.length > 0) {
        await tx.insert(quoteFilamentItems).values(
          filamentItems.map((i) => ({
            quoteId: newId,
            filamentId: i.filamentId,
            weightG: i.weightG,
          }))
        )
      }
      if (consumableItems.length > 0) {
        await tx.insert(quoteConsumableItems).values(
          consumableItems.map((i) => ({
            quoteId: newId,
            consumableId: i.consumableId,
            quantity: i.quantity,
          }))
        )
      }
      if (plateItems.length > 0) {
        await tx.insert(quotePlateItems).values(
          plateItems.map((i) => ({
            quoteId: newId,
            label: i.label,
            printTimeH: i.printTimeH,
            weightG: i.weightG,
            settings: i.settings,
          }))
        )
      }

      return newId
    })

    revalidatePath("/projects")
    return { id: newId }
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Erro ao duplicar o projeto." }
  }
}

/**
 * Marca/desmarca um projeto como modelo. Modelo é só uma base reutilizável
 * para clonar — fica fora da listagem padrão e das métricas do dashboard.
 */
export async function setQuoteTemplate(
  quoteId: string,
  isTemplate: boolean
): Promise<QuoteActionResult> {
  await requireProfile()
  await db
    .update(quotes)
    .set({ isTemplate, updatedAt: new Date() })
    .where(eq(quotes.id, quoteId))

  revalidatePath("/projects")
  revalidatePath(`/projects/${quoteId}`)
  revalidatePath("/dashboard")
  return { id: quoteId }
}

export type ChangeStatusResult = { error?: string }

/**
 * Única forma de mudar o status de um projeto. Valida a transição contra o
 * banco. Projeto num pedido que já saiu de Solicitado/Orçado fica travado:
 * arquivar ou voltar para rascunho mudaria o total de um pedido em produção.
 */
export async function changeQuoteStatus(
  quoteId: string,
  to: QuoteStatus
): Promise<ChangeStatusResult> {
  await requireProfile()

  try {
    await db.transaction(async (tx) => {
      const [quote] = await tx
        .select()
        .from(quotes)
        .where(eq(quotes.id, quoteId))
        .limit(1)
        .for("update")
      if (!quote) throw new Error("Projeto não encontrado.")
      if (!canTransition(quote.status, to)) {
        throw new Error(
          `Não é possível mudar de "${quoteStatusLabels[quote.status]}" para "${quoteStatusLabels[to]}".`
        )
      }

      if (quote.orderId) {
        const [order] = await tx
          .select({ number: orders.number, status: orders.status })
          .from(orders)
          .where(eq(orders.id, quote.orderId))
          .limit(1)
        if (order && !QUOTE_EDITABLE_STATUSES.includes(order.status)) {
          throw new Error(
            `O projeto está no pedido ${formatOrderNumber(order.number)}, que já está em produção. Volte o pedido para Orçado para mudar o status.`
          )
        }
      }

      await tx
        .update(quotes)
        .set({ status: to, updatedAt: new Date() })
        .where(eq(quotes.id, quoteId))
    })

    revalidatePath("/projects")
    revalidatePath(`/projects/${quoteId}`)
    revalidatePath("/orders", "layout")
    return {}
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Erro ao mudar o status." }
  }
}
