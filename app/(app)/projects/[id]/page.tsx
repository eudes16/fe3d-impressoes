import NextLink from "next/link"
import { asc, desc, eq } from "drizzle-orm"
import { notFound } from "next/navigation"
import { db } from "@/db"
import {
  clients,
  printers,
  filaments,
  consumables,
  profiles,
  settings,
  quotes,
  quoteFilamentItems,
  quoteConsumableItems,
  quotePlateItems,
  orders,
  orderItems,
} from "@/db/schema"
import { Alert, Badge, HStack, Stack } from "@chakra-ui/react"
import { formatOrderNumber } from "@/lib/validation/order"
import { PageHeader } from "@/components/chakra/page-header"
import { QuoteForm } from "@/components/quotes/quote-form"
import { QuoteActions } from "@/components/quotes/quote-actions"
import { quoteStatusLabels, quoteStatusPalette } from "@/lib/validation/quote"
import type { QuoteFormValues } from "@/lib/validation/quote"

export default async function QuoteDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params

  const [
    [quote],
    filamentItemRows,
    consumableItemRows,
    plateItemRows,
    clientRows,
    printerRows,
    filamentRows,
    consumableRows,
    teamRows,
    settingsRows,
  ] = await Promise.all([
    db.select().from(quotes).where(eq(quotes.id, id)).limit(1),
    db
      .select()
      .from(quoteFilamentItems)
      .where(eq(quoteFilamentItems.quoteId, id)),
    db
      .select()
      .from(quoteConsumableItems)
      .where(eq(quoteConsumableItems.quoteId, id)),
    db.select().from(quotePlateItems).where(eq(quotePlateItems.quoteId, id)),
    db.select().from(clients).orderBy(asc(clients.name)),
    db.select().from(printers).orderBy(asc(printers.name)),
    db.select().from(filaments).orderBy(asc(filaments.name)),
    db.select().from(consumables).orderBy(asc(consumables.name)),
    db.select().from(profiles).orderBy(asc(profiles.name)),
    db.select().from(settings).limit(1),
  ])

  if (!quote) notFound()

  // Pedidos que usam este projeto (um projeto pode estar em vários).
  const orderRows = await db
    .selectDistinct({ id: orders.id, number: orders.number, orderDate: orders.orderDate })
    .from(orderItems)
    .innerJoin(orders, eq(orderItems.orderId, orders.id))
    .where(eq(orderItems.quoteId, id))
    .orderBy(desc(orders.orderDate), desc(orders.number))
  const MAX_ORDER_BADGES = 4

  const defaultValues: QuoteFormValues = {
    clientId: quote.clientId,
    printerId: quote.printerId,
    assignedUserId: quote.assignedUserId,
    description: quote.description,
    printTimeH: quote.printTimeH,
    prepTimeMin: quote.prepTimeMin,
    slicingTimeMin: quote.slicingTimeMin,
    materialChangeMin: quote.materialChangeMin,
    transferStartMin: quote.transferStartMin,
    removalMin: quote.removalMin,
    supportRemovalMin: quote.supportRemovalMin,
    additionalWorkMin: quote.additionalWorkMin,
    consumablesMiscCost: quote.consumablesMiscCost,
    markupPercent: quote.markupPercent,
    realPrice: quote.realPrice,
    quantity: quote.quantity,
    itemsPerRun: quote.itemsPerRun,
    thumbnailUrl: quote.thumbnailUrl,
    coverImagePath: quote.coverImagePath,
    modelName: quote.modelName,
    source3mfFilename: quote.source3mfFilename,
    filamentItems: filamentItemRows.map((i) => ({
      filamentId: i.filamentId,
      weightG: i.weightG,
    })),
    consumableItems: consumableItemRows.map((i) => ({
      consumableId: i.consumableId,
      quantity: i.quantity,
    })),
    plateItems: plateItemRows.map((i) => ({
      label: i.label,
      printTimeH: i.printTimeH,
      weightG: i.weightG,
      settings: i.settings,
    })),
  }

  return (
    <Stack gap="4">
      <PageHeader
        title={quote.description}
        badge={
          <HStack gap="1.5">
            <Badge colorPalette={quoteStatusPalette[quote.status]} variant="subtle">
              {quoteStatusLabels[quote.status]}
            </Badge>
            {orderRows.slice(0, MAX_ORDER_BADGES).map((o) => (
              <Badge key={o.id} colorPalette="purple" variant="outline" asChild>
                <NextLink href={`/orders/${o.id}`}>Pedido {formatOrderNumber(o.number)}</NextLink>
              </Badge>
            ))}
            {orderRows.length > MAX_ORDER_BADGES ? (
              <Badge colorPalette="purple" variant="outline">
                +{orderRows.length - MAX_ORDER_BADGES} pedidos
              </Badge>
            ) : null}
            {quote.isTemplate ? (
              <Badge colorPalette="purple" variant="subtle">
                Modelo
              </Badge>
            ) : null}
          </HStack>
        }
      >
        <QuoteActions quoteId={quote.id} status={quote.status} isTemplate={quote.isTemplate} />
      </PageHeader>

      {quote.status === "archived" ? (
        <Alert.Root status="warning" rounded="l3">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>Projeto arquivado</Alert.Title>
            <Alert.Description>
              Não aparece na listagem padrão e não entra no total dos pedidos.
            </Alert.Description>
          </Alert.Content>
        </Alert.Root>
      ) : null}

      <QuoteForm
        quoteId={quote.id}
        defaultValues={defaultValues}
        clients={clientRows}
        printerOptions={printerRows}
        filamentOptions={filamentRows}
        consumableOptions={consumableRows}
        teamOptions={teamRows}
        settingsRow={
          settingsRows[0] ?? {
            id: "",
            energyCostPerKwh: 0.9,
            laborCostPerHour: 30,
            failureRatePercent: 15,
            currency: "R$",
            updatedAt: new Date(),
          }
        }
      />
    </Stack>
  )
}
