import "server-only"

import { and, asc, eq, ne } from "drizzle-orm"
import { db } from "@/db"
import { clients, orders, quotes, settings } from "@/db/schema"
import { quoteUnits } from "@/lib/validation/quote"
import { projectImageUrl } from "@/lib/project-images"

export type OrderPdfItem = {
  description: string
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

/** Dados do PDF do cliente: projetos do pedido (sem arquivados) com preço de venda. */
export async function loadOrderPdfData(orderId: string): Promise<OrderPdfData | null> {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1)
  if (!order) return null

  const [clientRows, quoteRows, [settingsRow]] = await Promise.all([
    order.clientId
      ? db.select().from(clients).where(eq(clients.id, order.clientId)).limit(1)
      : Promise.resolve([]),
    db
      .select()
      .from(quotes)
      .where(and(eq(quotes.orderId, orderId), ne(quotes.status, "archived")))
      .orderBy(asc(quotes.createdAt)),
    db.select().from(settings).limit(1),
  ])

  const items = quoteRows.map((q) => ({
    description: q.description,
    thumbnailUrl: projectImageUrl(q),
    // Para o cliente, quantidade = itens finais entregues.
    quantity: quoteUnits(q),
    unitPrice: q.realPrice,
    total: q.realPrice * quoteUnits(q),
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
