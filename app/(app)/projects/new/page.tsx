import { asc, eq } from "drizzle-orm"
import { db } from "@/db"
import { clients, printers, filaments, consumables, profiles, settings, orders } from "@/db/schema"
import { Alert, Stack } from "@chakra-ui/react"
import { isUuid, type SearchParams } from "@/lib/list-params"
import { formatOrderNumber } from "@/lib/validation/order"
import { QUOTE_EDITABLE_STATUSES } from "@/lib/order-status"
import { QuoteForm } from "@/components/quotes/quote-form"
import type { QuoteFormValues } from "@/lib/validation/quote"

export default async function NewQuotePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  // ?order=<id>: projeto aberto a partir de um pedido — ao salvar, entra nele como item.
  const orderParam = (await searchParams).order
  const orderId = typeof orderParam === "string" && isUuid(orderParam) ? orderParam : null
  const [order] = orderId
    ? await db
        .select({ id: orders.id, number: orders.number, title: orders.title, clientId: orders.clientId, status: orders.status })
        .from(orders)
        .where(eq(orders.id, orderId))
        .limit(1)
    : []
  const linkOrder = order && QUOTE_EDITABLE_STATUSES.includes(order.status) ? order : null

  const [clientRows, printerRows, filamentRows, consumableRows, teamRows, settingsRows] =
    await Promise.all([
      db.select().from(clients).orderBy(asc(clients.name)),
      db.select().from(printers).orderBy(asc(printers.name)),
      db.select().from(filaments).orderBy(asc(filaments.name)),
      db.select().from(consumables).orderBy(asc(consumables.name)),
      db.select().from(profiles).orderBy(asc(profiles.name)),
      db.select().from(settings).limit(1),
    ])

  const defaultValues: QuoteFormValues = {
    clientId: linkOrder?.clientId ?? null,
    orderId: linkOrder?.id ?? null,
    printerId: "",
    assignedUserId: null,
    description: "",
    printTimeH: 0,
    prepTimeMin: 0,
    slicingTimeMin: 0,
    materialChangeMin: 0,
    transferStartMin: 0,
    removalMin: 0,
    supportRemovalMin: 0,
    additionalWorkMin: 0,
    consumablesMiscCost: 0,
    markupPercent: 100,
    realPrice: 0,
    quantity: 1,
    itemsPerRun: 1,
    thumbnailUrl: null,
    coverImagePath: null,
    modelName: null,
    source3mfFilename: null,
    filamentItems: [],
    consumableItems: [],
    plateItems: [],
  }

  return (
    <Stack gap="4">
      {linkOrder ? (
        <Alert.Root status="info" rounded="l3">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>
              Ao salvar, este projeto entra como item no pedido {formatOrderNumber(linkOrder.number)} · {linkOrder.title}
            </Alert.Title>
          </Alert.Content>
        </Alert.Root>
      ) : null}
      <QuoteForm
        defaultValues={defaultValues}
        clients={clientRows}
        printerOptions={printerRows}
        filamentOptions={filamentRows}
        consumableOptions={consumableRows}
        teamOptions={teamRows}
        settingsRow={settingsRows[0] ?? (await ensureSettings())}
      />
    </Stack>
  )
}

async function ensureSettings() {
  const [row] = await db.insert(settings).values({}).returning()
  return row
}
