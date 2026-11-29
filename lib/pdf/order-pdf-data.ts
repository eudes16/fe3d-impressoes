import "server-only"

import { asc, eq } from "drizzle-orm"
import { db } from "@/db"
import { clients, orderItems, orders, quotes, settings } from "@/db/schema"
import { projectImageUrl } from "@/lib/project-images"

export type OrderPdfItem = {
  description: string
  notes: string | null
  thumbnailUrl: string | null
  quantity: number
  unitPrice: number
  total: number
}

export type OrderPdfData = {
  order: typeof orders.$inferSelect
  client: typeof clients.$inferSelect | null
  items: OrderPdfItem[]
  subtotal: number
  discount: number
  total: number
  currency: string
}

/** Dados do PDF do cliente: itens do pedido com o preço de venda. */
export async function loadOrderPdfData(orderId: string): Promise<OrderPdfData | null> {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1)
  if (!order) return null

  const [clientRows, itemRows, [settingsRow]] = await Promise.all([
    order.clientId
      ? db.select().from(clients).where(eq(clients.id, order.clientId)).limit(1)
      : Promise.resolve([]),
    db
      .select({
        item: orderItems,
        project: { thumbnailUrl: quotes.thumbnailUrl, coverImagePath: quotes.coverImagePath },
      })
      .from(orderItems)
      .leftJoin(quotes, eq(orderItems.quoteId, quotes.id))
      .where(eq(orderItems.orderId, orderId))
      .orderBy(asc(orderItems.createdAt)),
    db.select().from(settings).limit(1),
  ])

  const items = itemRows.map(({ item, project }) => ({
    description: item.description,
    notes: item.notes,
    thumbnailUrl: project ? projectImageUrl(project) : null,
    quantity: item.units,
    unitPrice: item.unitPrice,
    total: item.unitPrice * item.units,
  }))
  const subtotal = items.reduce((sum, i) => sum + i.total, 0)

  return {
    order,
    client: clientRows[0] ?? null,
    items,
    subtotal,
    discount: order.discount,
    total: subtotal - order.discount,
    currency: settingsRow?.currency ?? "R$",
  }
}
