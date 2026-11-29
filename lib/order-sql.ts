import "server-only"

import { sql } from "drizzle-orm"
import { orders, quotes } from "@/db/schema"

/** Total do pedido em SQL: soma dos projetos não arquivados menos o desconto. */
/** Unidades vendidas do projeto (ver lib/validation/quote.quoteUnits). */
export const quoteUnitsSql = sql`coalesce(${quotes.orderUnits}, ${quotes.quantity} * ${quotes.itemsPerRun})`

export const orderTotalSql = sql<number>`(coalesce((select sum(${quotes.realPrice} * ${quoteUnitsSql}) from ${quotes} where ${quotes.orderId} = ${orders.id} and ${quotes.status} <> 'archived'), 0) - ${orders.discount})`.mapWith(Number)

export const orderQuoteCountSql = sql<number>`(select count(*) from ${quotes} where ${quotes.orderId} = ${orders.id})`.mapWith(Number)
