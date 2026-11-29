import "server-only"

import { sql } from "drizzle-orm"
import { orderItems, orders } from "@/db/schema"

/** Total do pedido em SQL: soma dos itens (preço × unidades) menos o desconto. */
export const orderTotalSql = sql<number>`(coalesce((select sum(${orderItems.unitPrice} * ${orderItems.units}) from ${orderItems} where ${orderItems.orderId} = ${orders.id}), 0) - ${orders.discount})`.mapWith(Number)

/** Quantidade de itens (linhas) do pedido. */
export const orderItemCountSql = sql<number>`(select count(*) from ${orderItems} where ${orderItems.orderId} = ${orders.id})`.mapWith(Number)
