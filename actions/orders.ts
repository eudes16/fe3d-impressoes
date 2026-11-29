"use server"

import { and, eq, inArray, isNull, ne } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db } from "@/db"
import { orders, quotes } from "@/db/schema"
import { requireProfile } from "@/lib/current-user"
import { deductQuoteStock } from "@/lib/stock"
import {
  CANCELLATION_REASON_MIN,
  QUOTE_EDITABLE_STATUSES,
  canOrderTransition,
} from "@/lib/order-status"
import {
  orderFormSchema,
  orderStatusLabels,
  type OrderFormValues,
  type OrderStatus,
} from "@/lib/validation/order"
import { runsForUnits } from "@/lib/validation/quote"

export type OrderActionResult = { error?: string; id?: string; warnings?: string[] }

function revalidateOrder(id?: string) {
  revalidatePath("/orders")
  if (id) revalidatePath(`/orders/${id}`)
  revalidatePath("/financeiro")
  revalidatePath("/dashboard")
}

function errorMessage(err: unknown, fallback: string) {
  return err instanceof Error ? err.message : fallback
}

function orderColumns(data: OrderFormValues) {
  return {
    title: data.title,
    clientId: data.clientId || null,
    priority: data.priority,
    orderDate: data.orderDate,
    dueDate: data.dueDate || null,
    discount: data.discount,
    notes: data.notes?.trim() || null,
  }
}

export async function saveOrder(
  orderId: string | null,
  values: OrderFormValues
): Promise<OrderActionResult> {
  const profile = await requireProfile()
  const parsed = orderFormSchema.safeParse(values)
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." }
  }
  const data = parsed.data

  try {
    let id = orderId
    if (id) {
      await db
        .update(orders)
        .set({ ...orderColumns(data), updatedAt: new Date() })
        .where(eq(orders.id, id))
    } else {
      const [inserted] = await db
        .insert(orders)
        .values({ ...orderColumns(data), createdBy: profile.id })
        .returning({ id: orders.id })
      id = inserted.id
    }

    // Projetos do pedido sem cliente herdam o cliente do pedido.
    if (data.clientId) {
      await db
        .update(quotes)
        .set({ clientId: data.clientId, updatedAt: new Date() })
        .where(and(eq(quotes.orderId, id), isNull(quotes.clientId)))
    }

    revalidateOrder(id)
    return { id }
  } catch (err) {
    return { error: errorMessage(err, "Erro ao salvar o pedido.") }
  }
}

export async function deleteOrder(id: string) {
  await requireProfile()
  // Os projetos ficam (order_id vira null pelo ON DELETE SET NULL).
  await db.delete(orders).where(eq(orders.id, id))
  revalidateOrder()
  revalidatePath("/projects")
}

async function lockEditableOrder(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  orderId: string
) {
  const [order] = await tx
    .select()
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1)
    .for("update")
  if (!order) throw new Error("Pedido não encontrado.")
  if (!QUOTE_EDITABLE_STATUSES.includes(order.status)) {
    throw new Error(
      `Pedido em "${orderStatusLabels[order.status]}" — volte para Orçado para alterar os projetos.`
    )
  }
  return order
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/**
 * Define as unidades do projeto no pedido e ajusta a quantidade (execuções)
 * para produzi-las. Unidades que fecham execuções inteiras voltam a nulo
 * (itens × quantidade já dá o mesmo número).
 */
async function applyOrderUnits(tx: Tx, orderId: string, quoteId: string, units: number | null) {
  const [quote] = await tx
    .select({ itemsPerRun: quotes.itemsPerRun, quantity: quotes.quantity })
    .from(quotes)
    .where(and(eq(quotes.id, quoteId), eq(quotes.orderId, orderId)))
    .limit(1)
  if (!quote) throw new Error("Projeto não está neste pedido.")
  if (units === null) {
    await tx.update(quotes).set({ orderUnits: null, updatedAt: new Date() }).where(eq(quotes.id, quoteId))
    return
  }
  if (!Number.isInteger(units) || units < 1) throw new Error("Informe ao menos 1 unidade.")
  const runs = runsForUnits(units, quote.itemsPerRun)
  await tx
    .update(quotes)
    .set({
      quantity: runs,
      orderUnits: units === runs * quote.itemsPerRun ? null : units,
      updatedAt: new Date(),
    })
    .where(eq(quotes.id, quoteId))
}

/**
 * Vincula projetos livres (sem pedido, não-modelo, não arquivados) ao pedido.
 * `units`: unidades de cada projeto no pedido (projetos que geram vários itens).
 */
export async function linkQuotesToOrder(
  orderId: string,
  quoteIds: string[],
  units: Record<string, number> = {}
): Promise<OrderActionResult> {
  await requireProfile()
  if (quoteIds.length === 0) return { error: "Selecione ao menos um projeto." }

  try {
    const linked = await db.transaction(async (tx) => {
      const order = await lockEditableOrder(tx, orderId)
      const rows = await tx
        .update(quotes)
        .set({ orderId, updatedAt: new Date() })
        .where(
          and(
            inArray(quotes.id, quoteIds),
            isNull(quotes.orderId),
            eq(quotes.isTemplate, false),
            ne(quotes.status, "archived")
          )
        )
        .returning({ id: quotes.id })

      if (order.clientId) {
        await tx
          .update(quotes)
          .set({ clientId: order.clientId })
          .where(and(inArray(quotes.id, quoteIds), eq(quotes.orderId, orderId), isNull(quotes.clientId)))
      }
      for (const { id } of rows) {
        if (units[id] !== undefined) await applyOrderUnits(tx, orderId, id, units[id])
      }
      return rows.length
    })

    revalidateOrder(orderId)
    revalidatePath("/projects")
    if (linked < quoteIds.length) {
      return {
        id: orderId,
        warnings: [`${quoteIds.length - linked} projeto(s) já estavam em outro pedido e foram ignorados.`],
      }
    }
    return { id: orderId }
  } catch (err) {
    return { error: errorMessage(err, "Erro ao vincular projetos.") }
  }
}

export async function unlinkQuoteFromOrder(
  orderId: string,
  quoteId: string
): Promise<OrderActionResult> {
  await requireProfile()
  try {
    await db.transaction(async (tx) => {
      await lockEditableOrder(tx, orderId)
      await tx
        .update(quotes)
        .set({ orderId: null, orderUnits: null, updatedAt: new Date() })
        .where(and(eq(quotes.id, quoteId), eq(quotes.orderId, orderId)))
    })
    revalidateOrder(orderId)
    revalidatePath("/projects")
    revalidatePath(`/projects/${quoteId}`)
    return { id: orderId }
  } catch (err) {
    return { error: errorMessage(err, "Erro ao desvincular o projeto.") }
  }
}

/** Altera as unidades de um projeto já vinculado (null = itens × quantidade). */
export async function setQuoteOrderUnits(
  orderId: string,
  quoteId: string,
  units: number | null
): Promise<OrderActionResult> {
  await requireProfile()
  try {
    await db.transaction(async (tx) => {
      await lockEditableOrder(tx, orderId)
      await applyOrderUnits(tx, orderId, quoteId, units)
    })
    revalidateOrder(orderId)
    revalidatePath("/projects")
    revalidatePath(`/projects/${quoteId}`)
    return { id: orderId }
  } catch (err) {
    return { error: errorMessage(err, "Erro ao alterar as unidades.") }
  }
}

/**
 * Única forma de mudar o status do pedido. Valida a transição contra o banco
 * e, ao entrar em produção, exige todos os projetos (não arquivados) como
 * "Pronto" e baixa o estoque de cada um — uma única vez por projeto
 * (stockDeductedAt). Voltar na esteira não devolve estoque.
 */
export async function changeOrderStatus(
  orderId: string,
  to: OrderStatus,
  reason?: string
): Promise<OrderActionResult> {
  const profile = await requireProfile()

  const cancellationReason = reason?.trim() ?? ""
  if (to === "cancelled" && cancellationReason.length < CANCELLATION_REASON_MIN) {
    return { error: "Informe o motivo do cancelamento." }
  }

  try {
    const warnings = await db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, orderId))
        .limit(1)
        .for("update")
      if (!order) throw new Error("Pedido não encontrado.")
      const from = order.status
      if (!canOrderTransition(from, to)) {
        throw new Error(
          `Não é possível mudar de "${orderStatusLabels[from]}" para "${orderStatusLabels[to]}".`
        )
      }

      const linked = await tx
        .select()
        .from(quotes)
        .where(and(eq(quotes.orderId, orderId), ne(quotes.status, "archived")))
        .for("update")

      const warnings: string[] = []

      if ((to === "quoted" || to === "in_production") && linked.length === 0) {
        throw new Error("Vincule ao menos um projeto (não arquivado) ao pedido antes de avançar.")
      }

      if (from === "quoted" && to === "in_production") {
        const drafts = linked.filter((q) => q.status !== "ready")
        if (drafts.length > 0) {
          throw new Error(
            `Marque como Pronto antes de produzir: ${drafts.map((q) => q.description).join(", ")}.`
          )
        }
        for (const quote of linked) {
          if (quote.stockDeductedAt) continue
          warnings.push(...(await deductQuoteStock(tx, quote, profile.id)))
        }
      }

      await tx
        .update(orders)
        .set({
          status: to,
          cancellationReason: to === "cancelled" ? cancellationReason : null,
          deliveredAt: to === "delivered" ? new Date() : null,
          updatedAt: new Date(),
        })
        .where(eq(orders.id, orderId))

      return warnings
    })

    revalidateOrder(orderId)
    revalidatePath("/projects")
    if (to === "in_production") {
      revalidatePath("/filaments")
      revalidatePath("/consumables")
    }
    return { id: orderId, warnings }
  } catch (err) {
    return { error: errorMessage(err, "Erro ao mudar o status.") }
  }
}
