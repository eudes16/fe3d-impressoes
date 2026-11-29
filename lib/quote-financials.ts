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
} from "@/db/schema"
import { computeQuoteCost } from "@/lib/quote-costs"

type QuoteRow = typeof quotes.$inferSelect

/** Valores do projeto já multiplicados pelas execuções cobradas (ver quote-costs.runsCharged). */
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

/**
 * Custo/receita de cada projeto, com os preços atuais de filamento,
 * consumível, impressora e configurações (mesma fórmula da tela do projeto).
 */
export async function computeQuotesFinancials(
  rows: QuoteRow[]
): Promise<Map<string, QuoteFinancials>> {
  const result = new Map<string, QuoteFinancials>()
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
    const qty = b.runsCharged
    result.set(row.id, {
      filament: b.filament * qty,
      electricity: b.electricity * qty,
      depreciation: b.depreciation * qty,
      labor: (b.prep + b.post) * qty,
      consumablesStock: b.consumablesStock * qty,
      consumablesMisc: b.consumablesMisc * qty,
      failureBuffer: (b.costWithFailures - b.subtotal) * qty,
      totalCost: b.totalCost,
      revenue: b.totalRealPrice,
      profit: b.profit,
    })
  }
  return result
}

/** Projeto conta no total do pedido? Arquivados ficam de fora. */
export function quoteCountsInOrder(status: QuoteRow["status"]) {
  return status !== "archived"
}

export type OrderFinancials = QuoteFinancials & {
  /** Soma dos projetos antes do desconto. */
  subtotal: number
  discount: number
}

/** Totais do pedido: soma dos projetos válidos, menos o desconto. */
export function orderFinancials(
  quoteRows: QuoteRow[],
  byQuote: Map<string, QuoteFinancials>,
  discount: number
): OrderFinancials {
  const sum = sumFinancials(
    quoteRows
      .filter((q) => quoteCountsInOrder(q.status))
      .map((q) => byQuote.get(q.id) ?? EMPTY_FINANCIALS)
  )
  const revenue = sum.revenue - discount
  return {
    ...sum,
    subtotal: sum.revenue,
    discount,
    revenue,
    profit: revenue - sum.totalCost,
  }
}
