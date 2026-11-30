"use server"

import { and, eq, inArray } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db } from "@/db"
import { orderItems, orders, quotes } from "@/db/schema"
import { requireProfile } from "@/lib/current-user"
import { computeProjectUnitValues } from "@/lib/quote-financials"
import { deductOrderItemStock, type Tx } from "@/lib/stock"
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

    revalidateOrder(id)
    return { id }
  } catch (err) {
    return { error: errorMessage(err, "Erro ao salvar o pedido.") }
  }
}

export async function deleteOrder(id: string) {
  await requireProfile()
  // Os itens vão junto (ON DELETE CASCADE); os projetos não são afetados.
  await db.delete(orders).where(eq(orders.id, id))
  revalidateOrder()
}

async function lockEditableOrder(tx: Tx, orderId: string) {
  const [order] = await tx
    .select()
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1)
    .for("update")
  if (!order) throw new Error("Pedido não encontrado.")
  if (!QUOTE_EDITABLE_STATUSES.includes(order.status)) {
    throw new Error(
      `Pedido em "${orderStatusLabels[order.status]}" — volte para Orçado para alterar os itens.`
    )
  }
  return order
}

function checkUnits(units: number) {
  if (!Number.isInteger(units) || units < 1) throw new Error("Informe ao menos 1 unidade.")
}

function checkPrice(price: number) {
  if (!Number.isFinite(price) || price < 0) throw new Error("Preço inválido.")
}

export type NewOrderItem = {
  quoteId: string
  units: number
  /** Preço por unidade; sem ele vale o preço atual do projeto. */
  unitPrice?: number
  notes?: string | null
}

/**
 * Adiciona projetos ao pedido como itens, congelando preço e custo atuais do
 * projeto. O mesmo projeto pode entrar em quantos pedidos (e itens) quiser.
 */
export async function addOrderItems(
  orderId: string,
  entries: NewOrderItem[]
): Promise<OrderActionResult> {
  await requireProfile()
  if (entries.length === 0) return { error: "Selecione ao menos um projeto." }

  try {
    entries.forEach((e) => {
      checkUnits(e.units)
      if (e.unitPrice !== undefined) checkPrice(e.unitPrice)
    })
    const ids = [...new Set(entries.map((e) => e.quoteId))]
    const projectRows = await db.select().from(quotes).where(inArray(quotes.id, ids))
    const archived = projectRows.filter((q) => q.status === "archived")
    if (archived.length > 0) {
      throw new Error(`Projeto arquivado não entra em pedido: ${archived.map((q) => q.description).join(", ")}.`)
    }
    if (projectRows.length < ids.length) throw new Error("Projeto não encontrado.")
    const byId = new Map(projectRows.map((q) => [q.id, q]))
    const values = await computeProjectUnitValues(projectRows)

    await db.transaction(async (tx) => {
      await lockEditableOrder(tx, orderId)
      await tx.insert(orderItems).values(
        entries.map((e) => {
          const v = values.get(e.quoteId)!
          return {
            orderId,
            quoteId: e.quoteId,
            description: byId.get(e.quoteId)!.description,
            units: e.units,
            unitPrice: e.unitPrice ?? v.unitPrice,
            unitCost: v.unitCost,
            unitCosts: v.unitCosts,
            notes: e.notes?.trim() || null,
          }
        })
      )
    })

    revalidateOrder(orderId)
    ids.forEach((id) => revalidatePath(`/projects/${id}`))
    return { id: orderId }
  } catch (err) {
    return { error: errorMessage(err, "Erro ao adicionar os itens.") }
  }
}

export type OrderItemPatch = {
  units: number
  unitPrice: number
  description: string
  notes: string | null
}

export async function updateOrderItem(
  orderId: string,
  itemId: string,
  patch: OrderItemPatch
): Promise<OrderActionResult> {
  await requireProfile()
  try {
    checkUnits(patch.units)
    checkPrice(patch.unitPrice)
    const description = patch.description.trim()
    if (!description) throw new Error("Informe a descrição.")
    await db.transaction(async (tx) => {
      await lockEditableOrder(tx, orderId)
      const rows = await tx
        .update(orderItems)
        .set({
          units: patch.units,
          unitPrice: patch.unitPrice,
          description,
          notes: patch.notes?.trim() || null,
          updatedAt: new Date(),
        })
        .where(and(eq(orderItems.id, itemId), eq(orderItems.orderId, orderId)))
        .returning({ id: orderItems.id })
      if (rows.length === 0) throw new Error("Item não encontrado.")
    })
    revalidateOrder(orderId)
    return { id: orderId }
  } catch (err) {
    return { error: errorMessage(err, "Erro ao salvar o item.") }
  }
}

/** Atualiza o item com o preço e o custo atuais do projeto. */
export async function refreshOrderItem(orderId: string, itemId: string): Promise<OrderActionResult> {
  await requireProfile()
  try {
    const [item] = await db
      .select()
      .from(orderItems)
      .where(and(eq(orderItems.id, itemId), eq(orderItems.orderId, orderId)))
      .limit(1)
    if (!item) throw new Error("Item não encontrado.")
    if (!item.quoteId) throw new Error("O projeto deste item foi excluído.")
    const [project] = await db.select().from(quotes).where(eq(quotes.id, item.quoteId)).limit(1)
    if (!project) throw new Error("O projeto deste item foi excluído.")
    const v = (await computeProjectUnitValues([project])).get(project.id)!

    await db.transaction(async (tx) => {
      await lockEditableOrder(tx, orderId)
      await tx
        .update(orderItems)
        .set({
          unitPrice: v.unitPrice,
          unitCost: v.unitCost,
          unitCosts: v.unitCosts,
          updatedAt: new Date(),
        })
        .where(eq(orderItems.id, itemId))
    })
    revalidateOrder(orderId)
    return { id: orderId }
  } catch (err) {
    return { error: errorMessage(err, "Erro ao atualizar o item.") }
  }
}

export async function removeOrderItem(orderId: string, itemId: string): Promise<OrderActionResult> {
  await requireProfile()
  try {
    await db.transaction(async (tx) => {
      await lockEditableOrder(tx, orderId)
      await tx
        .delete(orderItems)
        .where(and(eq(orderItems.id, itemId), eq(orderItems.orderId, orderId)))
    })
    revalidateOrder(orderId)
    return { id: orderId }
  } catch (err) {
    return { error: errorMessage(err, "Erro ao remover o item.") }
  }
}

/**
 * Única forma de mudar o status do pedido. Valida a transição contra o banco
 * e, ao entrar em produção, exige os projetos dos itens como "Pronto" e baixa
 * o estoque de cada item — uma única vez por item (stockDeductedAt). Voltar
 * na esteira não devolve estoque.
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

      // Trava só os itens. Não dá para usar FOR UPDATE OF com o join: o
      // Postgres não aceita nome de tabela com schema ("sales"."order_items")
      // nessa cláusula, então os projetos vêm numa consulta à parte.
      const lockedItems = await tx
        .select()
        .from(orderItems)
        .where(eq(orderItems.orderId, orderId))
        .for("update")
      const quoteIds = [
        ...new Set(lockedItems.map((i) => i.quoteId).filter((id): id is string => !!id)),
      ]
      const projectRows = quoteIds.length
        ? await tx.select().from(quotes).where(inArray(quotes.id, quoteIds))
        : []
      const projectById = new Map(projectRows.map((q) => [q.id, q]))
      const items = lockedItems.map((item) => ({
        item,
        quote: item.quoteId ? (projectById.get(item.quoteId) ?? null) : null,
      }))

      const warnings: string[] = []

      if ((to === "quoted" || to === "in_production") && items.length === 0) {
        throw new Error("Adicione ao menos um item ao pedido antes de avançar.")
      }

      if (from === "quoted" && to === "in_production") {
        const drafts = items.filter((r) => r.quote && r.quote.status !== "ready")
        if (drafts.length > 0) {
          throw new Error(
            `Marque o projeto como Pronto antes de produzir: ${[
              ...new Set(drafts.map((r) => r.quote!.description)),
            ].join(", ")}.`
          )
        }
        for (const { item, quote } of items) {
          if (item.stockDeductedAt) continue
          if (!quote) {
            warnings.push(`"${item.description}": projeto excluído, sem baixa de estoque.`)
            continue
          }
          warnings.push(...(await deductOrderItemStock(tx, item, quote, profile.id)))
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
    if (to === "in_production") {
      revalidatePath("/filaments")
      revalidatePath("/consumables")
    }
    return { id: orderId, warnings }
  } catch (err) {
    return { error: errorMessage(err, "Erro ao mudar o status.") }
  }
}

