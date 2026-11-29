import "server-only"

import { eq, inArray } from "drizzle-orm"
import { db } from "@/db"
import {
  consumables,
  filaments,
  printers,
  quoteConsumableItems,
  quoteFilamentItems,
  quotes,
  settings,
  type ItemUnitCosts,
} from "@/db/schema"
import { computeQuoteCost } from "@/lib/quote-costs"

type QuoteRow = typeof quotes.$inferSelect

/** Valores de um item (ou pedido) já multiplicados pelas unidades. */
export type QuoteFinancials = {
  filament: number
  electricity: number
  depreciation: number
  labor: number
  consumablesStock: number
  consumablesMisc: number
  failureBuffer: number
  totalCost: number
  revenue: number
  profit: number
}

export const EMPTY_FINANCIALS: QuoteFinancials = {
  filament: 0,
  electricity: 0,
  depreciation: 0,
  labor: 0,
  consumablesStock: 0,
  consumablesMisc: 0,
  failureBuffer: 0,
  totalCost: 0,
  revenue: 0,
  profit: 0,
}

export const EMPTY_UNIT_COSTS: ItemUnitCosts = {
  filament: 0,
  electricity: 0,
  depreciation: 0,
  labor: 0,
  consumablesStock: 0,
  consumablesMisc: 0,
  failureBuffer: 0,
}

export function sumFinancials(list: QuoteFinancials[]): QuoteFinancials {
  return list.reduce(
    (acc, f) => {
      const out = { ...acc }
      for (const key of Object.keys(acc) as (keyof QuoteFinancials)[]) out[key] += f[key]
      return out
    },
    { ...EMPTY_FINANCIALS }
  )
}

export const unitCostTotal = (c: ItemUnitCosts) =>
  c.filament +
  c.electricity +
  c.depreciation +
  c.labor +
  c.consumablesStock +
  c.consumablesMisc +
  c.failureBuffer

export type ProjectUnitValues = {
  unitPrice: number
  unitCosts: ItemUnitCosts
  unitCost: number
}

/**
 * Preço e custo de UMA unidade de cada projeto, com os preços atuais de
 * filamento, consumível, impressora e configurações (mesma fórmula da tela do
 * projeto): custo da execução ÷ itens por execução. É o que fica congelado no
 * item do pedido.
 */
export async function computeProjectUnitValues(
  rows: QuoteRow[]
): Promise<Map<string, ProjectUnitValues>> {
  const result = new Map<string, ProjectUnitValues>()
  if (rows.length === 0) return result

  const ids = rows.map((r) => r.id)
  const printerIds = [...new Set(rows.map((r) => r.printerId))]

  const [filamentItemRows, consumableItemRows, printerRows, settingsRows] = await Promise.all([
    db
      .select({
        quoteId: quoteFilamentItems.quoteId,
        weightG: quoteFilamentItems.weightG,
        pricePerKg: filaments.pricePerKg,
      })
      .from(quoteFilamentItems)
      .innerJoin(filaments, eq(quoteFilamentItems.filamentId, filaments.id))
      .where(inArray(quoteFilamentItems.quoteId, ids)),
    db
      .select({
        quoteId: quoteConsumableItems.quoteId,
        quantity: quoteConsumableItems.quantity,
        unitPrice: consumables.unitPrice,
      })
      .from(quoteConsumableItems)
      .innerJoin(consumables, eq(quoteConsumableItems.consumableId, consumables.id))
      .where(inArray(quoteConsumableItems.quoteId, ids)),
    db.select().from(printers).where(inArray(printers.id, printerIds)),
    db.select().from(settings).limit(1),
  ])

  const filamentsByQuote = new Map<string, { weightG: number; pricePerKg: number }[]>()
  for (const r of filamentItemRows) {
    const list = filamentsByQuote.get(r.quoteId) ?? []
    list.push({ weightG: r.weightG, pricePerKg: r.pricePerKg ?? 0 })
    filamentsByQuote.set(r.quoteId, list)
  }
  const consumablesByQuote = new Map<string, { quantity: number; unitPrice: number }[]>()
  for (const r of consumableItemRows) {
    const list = consumablesByQuote.get(r.quoteId) ?? []
    list.push({ quantity: r.quantity, unitPrice: r.unitPrice })
    consumablesByQuote.set(r.quoteId, list)
  }
  const printersById = new Map(printerRows.map((p) => [p.id, p]))
  const settingsRow = settingsRows[0] ?? {
    energyCostPerKwh: 0.9,
    laborCostPerHour: 30,
    failureRatePercent: 15,
  }

  for (const row of rows) {
    const printer = printersById.get(row.printerId)
    const b = computeQuoteCost(
      row,
      { energyKwh: printer?.energyKwh ?? 0, depreciationRate: printer?.depreciationRate ?? 0 },
      settingsRow,
      filamentsByQuote.get(row.id) ?? [],
      consumablesByQuote.get(row.id) ?? []
    )
    const per = b.itemsPerRun
    const unitCosts: ItemUnitCosts = {
      filament: b.filament / per,
      electricity: b.electricity / per,
      depreciation: b.depreciation / per,
      labor: (b.prep + b.post) / per,
      consumablesStock: b.consumablesStock / per,
      consumablesMisc: b.consumablesMisc / per,
      failureBuffer: (b.costWithFailures - b.subtotal) / per,
    }
    result.set(row.id, { unitPrice: row.realPrice, unitCosts, unitCost: b.costPerItem })
  }
  return result
}

export type OrderItemValues = {
  units: number
  unitPrice: number
  unitCosts: ItemUnitCosts
}

/** Custo e receita de um item do pedido (valores congelados × unidades). */
export function itemFinancials(item: OrderItemValues): QuoteFinancials {
  const c = { ...EMPTY_UNIT_COSTS, ...item.unitCosts }
  const u = item.units
  const totalCost = unitCostTotal(c) * u
  const revenue = item.unitPrice * u
  return {
    filament: c.filament * u,
    electricity: c.electricity * u,
    depreciation: c.depreciation * u,
    labor: c.labor * u,
    consumablesStock: c.consumablesStock * u,
    consumablesMisc: c.consumablesMisc * u,
    failureBuffer: c.failureBuffer * u,
    totalCost,
    revenue,
    profit: revenue - totalCost,
  }
}

export type OrderFinancials = QuoteFinancials & {
  /** Soma dos itens antes do desconto. */
  subtotal: number
  discount: number
}

/** Totais do pedido: soma dos itens, menos o desconto. */
export function orderFinancials(items: OrderItemValues[], discount: number): OrderFinancials {
  const sum = sumFinancials(items.map(itemFinancials))
  const revenue = sum.revenue - discount
  return {
    ...sum,
    subtotal: sum.revenue,
    discount,
    revenue,
    profit: revenue - sum.totalCost,
  }
}
