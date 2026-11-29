import "server-only"

import { eq, sql } from "drizzle-orm"
import { db } from "@/db"
import {
  consumables,
  filaments,
  orderItems,
  quoteConsumableItems,
  quoteFilamentItems,
  quotes,
  stockMovements,
} from "@/db/schema"
import { runsForUnits } from "@/lib/validation/quote"

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/**
 * Baixa o estoque de filamento/consumível de um item do pedido (entrada em
 * produção) e marca stockDeductedAt. Usa as execuções necessárias para as
 * unidades (5 unidades de uma bandeja de 11 = 1 execução). Não bloqueia com
 * saldo insuficiente — só avisa, já que a baixa (e o registro no ledger)
 * precisa refletir o que de fato foi consumido.
 */
export async function deductOrderItemStock(
  tx: Tx,
  item: typeof orderItems.$inferSelect,
  quote: typeof quotes.$inferSelect,
  profileId: string
): Promise<string[]> {
  const quoteId = quote.id
  const runs = runsForUnits(item.units, quote.itemsPerRun)
  const [filamentItems, consumableItems] = await Promise.all([
    tx.select().from(quoteFilamentItems).where(eq(quoteFilamentItems.quoteId, quoteId)),
    tx.select().from(quoteConsumableItems).where(eq(quoteConsumableItems.quoteId, quoteId)),
  ])

  const warnings: string[] = []

  for (const fi of filamentItems) {
    const totalG = fi.weightG * runs
    const [filament] = await tx
      .select()
      .from(filaments)
      .where(eq(filaments.id, fi.filamentId))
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
      .where(eq(filaments.id, fi.filamentId))
    await tx.insert(stockMovements).values({
      itemType: "filament",
      filamentId: fi.filamentId,
      quoteId,
      orderItemId: item.id,
      deltaQty: -totalG,
      reason: "quote_production",
      createdBy: profileId,
    })
  }

  for (const ci of consumableItems) {
    const totalQty = ci.quantity * runs
    const [consumable] = await tx
      .select()
      .from(consumables)
      .where(eq(consumables.id, ci.consumableId))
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
      .where(eq(consumables.id, ci.consumableId))
    await tx.insert(stockMovements).values({
      itemType: "consumable",
      consumableId: ci.consumableId,
      quoteId,
      orderItemId: item.id,
      deltaQty: -totalQty,
      reason: "quote_production",
      createdBy: profileId,
    })
  }

  await tx
    .update(orderItems)
    .set({ stockDeductedAt: new Date() })
    .where(eq(orderItems.id, item.id))

  return warnings
}
