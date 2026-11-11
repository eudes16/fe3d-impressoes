import "server-only"

import { eq, sql } from "drizzle-orm"
import { db } from "@/db"
import {
  consumables,
  filaments,
  quoteConsumableItems,
  quoteFilamentItems,
  quotes,
  stockMovements,
} from "@/db/schema"

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

// Baixa o estoque de filamento/consumível usado no projeto (entrada do
// pedido em produção) e marca stockDeductedAt. Não bloqueia em caso de saldo
// insuficiente — apenas avisa, já que a baixa em si (e o registro no ledger) deve acontecer de qualquer
// forma para refletir o que foi de fato consumido.
export async function deductQuoteStock(
  tx: Tx,
  quote: typeof quotes.$inferSelect,
  profileId: string
): Promise<string[]> {
  const quoteId = quote.id
  const [filamentItems, consumableItems] = await Promise.all([
    tx.select().from(quoteFilamentItems).where(eq(quoteFilamentItems.quoteId, quoteId)),
    tx.select().from(quoteConsumableItems).where(eq(quoteConsumableItems.quoteId, quoteId)),
  ])

  const warnings: string[] = []

  for (const item of filamentItems) {
    const totalG = item.weightG * quote.quantity
    const [filament] = await tx
      .select()
      .from(filaments)
      .where(eq(filaments.id, item.filamentId))
      .limit(1)
    if (filament && filament.remainingWeightG - totalG < 0) {
      warnings.push(
        `Estoque insuficiente de "${filament.name}" (faltam ${(
          totalG - filament.remainingWeightG
        ).toFixed(0)}g).`
      )
    }
    await tx
      .update(filaments)
      .set({ remainingWeightG: sql`${filaments.remainingWeightG} - ${totalG}` })
      .where(eq(filaments.id, item.filamentId))
    await tx.insert(stockMovements).values({
      itemType: "filament",
      filamentId: item.filamentId,
      quoteId,
      deltaQty: -totalG,
      reason: "quote_production",
      createdBy: profileId,
    })
  }

  for (const item of consumableItems) {
    const totalQty = item.quantity * quote.quantity
    const [consumable] = await tx
      .select()
      .from(consumables)
      .where(eq(consumables.id, item.consumableId))
      .limit(1)
    if (consumable && consumable.quantity - totalQty < 0) {
      warnings.push(
        `Estoque insuficiente de "${consumable.name}" (faltam ${(
          totalQty - consumable.quantity
        ).toFixed(0)}).`
      )
    }
    await tx
      .update(consumables)
      .set({ quantity: sql`${consumables.quantity} - ${totalQty}` })
      .where(eq(consumables.id, item.consumableId))
    await tx.insert(stockMovements).values({
      itemType: "consumable",
      consumableId: item.consumableId,
      quoteId,
      deltaQty: -totalQty,
      reason: "quote_production",
      createdBy: profileId,
    })
  }

  await tx
    .update(quotes)
    .set({ stockDeductedAt: new Date() })
    .where(eq(quotes.id, quoteId))

  return warnings
}
