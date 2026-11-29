import { asc, desc, eq, ne } from "drizzle-orm"
import { notFound } from "next/navigation"
import {
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Flex,
  Grid,
  HStack,
  Separator,
  Stack,
  Text,
} from "@chakra-ui/react"
import { FileText } from "lucide-react"
import { db } from "@/db"
import { clients, orderItems, orders, quotes } from "@/db/schema"
import { PageHeader } from "@/components/chakra/page-header"
import { OrderForm } from "@/components/orders/order-form"
import { OrderPipeline } from "@/components/orders/order-pipeline"
import { OrderStatusButtons } from "@/components/orders/order-status-control"
import { OrderDeleteButton } from "@/components/orders/order-delete-button"
import {
  OrderItemsCard,
  type AvailableProject,
  type OrderItemRow,
} from "@/components/orders/order-items-card"
import { QUOTE_EDITABLE_STATUSES } from "@/lib/order-status"
import { itemFinancials, orderFinancials } from "@/lib/quote-financials"
import { projectImageUrl } from "@/lib/project-images"
import { formatBRL } from "@/lib/format"
import {
  formatOrderNumber,
  orderPriorityLabels,
  orderPriorityPalette,
  orderStatusLabels,
  orderStatusPalette,
  formatISODate,
} from "@/lib/validation/order"

const TZ = "America/Sao_Paulo"

function Row({
  label,
  value,
  strong,
  color,
}: {
  label: string
  value: React.ReactNode
  strong?: boolean
  color?: string
}) {
  return (
    <Flex justify="space-between" gap="3" textStyle="sm">
      <Text color={strong ? "fg" : "fg.muted"} fontWeight={strong ? "semibold" : undefined}>
        {label}
      </Text>
      <Text fontWeight={strong ? "bold" : "medium"} color={color}>
        {value}
      </Text>
    </Flex>
  )
}

export default async function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params

  const [[order], itemRows, clientRows] = await Promise.all([
    db.select().from(orders).where(eq(orders.id, id)).limit(1),
    db
      .select({
        item: orderItems,
        project: {
          status: quotes.status,
          itemsPerRun: quotes.itemsPerRun,
          realPrice: quotes.realPrice,
          thumbnailUrl: quotes.thumbnailUrl,
          coverImagePath: quotes.coverImagePath,
        },
      })
      .from(orderItems)
      .leftJoin(quotes, eq(orderItems.quoteId, quotes.id))
      .where(eq(orderItems.orderId, id))
      .orderBy(asc(orderItems.createdAt)),
    db.select({ id: clients.id, name: clients.name }).from(clients).orderBy(asc(clients.name)),
  ])
  if (!order) notFound()

  const editable = QUOTE_EDITABLE_STATUSES.includes(order.status)

  const availableRows = editable
    ? await db
        .select({
          id: quotes.id,
          description: quotes.description,
          status: quotes.status,
          isTemplate: quotes.isTemplate,
          clientId: quotes.clientId,
          clientName: clients.name,
          realPrice: quotes.realPrice,
          quantity: quotes.quantity,
          itemsPerRun: quotes.itemsPerRun,
        })
        .from(quotes)
        .leftJoin(clients, eq(quotes.clientId, clients.id))
        .where(ne(quotes.status, "archived"))
        .orderBy(desc(quotes.updatedAt))
        .limit(300)
    : []

  const totals = orderFinancials(
    itemRows.map((r) => r.item),
    order.discount
  )
  const margin = totals.revenue > 0 ? (totals.profit / totals.revenue) * 100 : 0

  const rows: OrderItemRow[] = itemRows.map(({ item, project }) => {
    const f = itemFinancials(item)
    return {
      id: item.id,
      quoteId: item.quoteId,
      description: item.description,
      notes: item.notes,
      units: item.units,
      unitPrice: item.unitPrice,
      unitCost: item.unitCost,
      revenue: f.revenue,
      cost: f.totalCost,
      profit: f.profit,
      imageUrl: project ? projectImageUrl(project) : null,
      itemsPerRun: project?.itemsPerRun ?? null,
      projectStatus: project?.status ?? null,
      projectPrice: project?.realPrice ?? null,
    }
  })

  const available: AvailableProject[] = availableRows
    .map((q) => ({
      id: q.id,
      description: q.description,
      status: q.status,
      isTemplate: q.isTemplate,
      clientName: q.clientName,
      unitPrice: q.realPrice,
      itemsPerRun: q.itemsPerRun,
      defaultUnits: q.quantity * q.itemsPerRun,
      sameClient: !!order.clientId && q.clientId === order.clientId,
    }))
    .sort((a, b) => Number(b.sameClient) - Number(a.sameClient))

  const clientName = clientRows.find((c) => c.id === order.clientId)?.name

  return (
    <Stack gap="4">
      <PageHeader
        title={`${formatOrderNumber(order.number)} · ${order.title}`}
        description={clientName ?? "Sem cliente"}
        badge={
          <HStack gap="1.5">
            <Badge colorPalette={orderStatusPalette[order.status]} variant="subtle">
              {orderStatusLabels[order.status]}
            </Badge>
            <Badge colorPalette={orderPriorityPalette[order.priority]} variant="outline">
              Prioridade {orderPriorityLabels[order.priority].toLowerCase()}
            </Badge>
          </HStack>
        }
      >
        <HStack gap="2" wrap="wrap">
          <OrderStatusButtons orderId={order.id} status={order.status} />
          <Separator orientation="vertical" h="6" mx="1" />
          <Button variant="outline" size="sm" asChild>
            <a href={`/api/orders/${order.id}/pdf`} target="_blank" rel="noreferrer">
              <FileText />
              PDF cliente
            </a>
          </Button>
          <OrderDeleteButton orderId={order.id} />
        </HStack>
      </PageHeader>

      {order.status === "cancelled" ? (
        <Alert.Root status="error" rounded="l3">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>Pedido cancelado</Alert.Title>
            <Alert.Description>{order.cancellationReason || "Motivo não informado."}</Alert.Description>
          </Alert.Content>
        </Alert.Root>
      ) : null}

      <OrderPipeline status={order.status} />

      <Grid gap="4" templateColumns={{ base: "1fr", lg: "1fr 320px" }} alignItems="start">
        <Stack gap="4" minW="0">
          <OrderForm
            orderId={order.id}
            clients={clientRows}
            defaultValues={{
              title: order.title,
              clientId: order.clientId,
              priority: order.priority,
              orderDate: order.orderDate,
              dueDate: order.dueDate ?? "",
              discount: order.discount,
              notes: order.notes ?? "",
            }}
          />
          <OrderItemsCard orderId={order.id} editable={editable} rows={rows} available={available} />
        </Stack>

        <Card.Root position={{ lg: "sticky" }} top={{ lg: "4" }}>
          <Card.Header>
            <Card.Title>Resumo financeiro</Card.Title>
          </Card.Header>
          <Card.Body gap="2">
            <Row label="Soma dos itens" value={formatBRL(totals.subtotal)} />
            <Row
              label="Desconto"
              value={totals.discount > 0 ? `− ${formatBRL(totals.discount)}` : formatBRL(0)}
            />
            <Row label="Total do pedido" value={formatBRL(totals.revenue)} strong />
            <Separator my="2" />
            <Row label="Filamento" value={formatBRL(totals.filament)} />
            <Row label="Eletricidade" value={formatBRL(totals.electricity)} />
            <Row label="Depreciação" value={formatBRL(totals.depreciation)} />
            <Row label="Mão de obra" value={formatBRL(totals.labor)} />
            <Row
              label="Consumíveis"
              value={formatBRL(totals.consumablesStock + totals.consumablesMisc)}
            />
            <Row label="Margem de falhas" value={formatBRL(totals.failureBuffer)} />
            <Row label="Custo total" value={formatBRL(totals.totalCost)} strong />
            <Separator my="2" />
            <Row
              label="Lucro"
              value={`${formatBRL(totals.profit)} (${margin.toFixed(1)}%)`}
              strong
              color={totals.profit >= 0 ? "fg.success" : "fg.error"}
            />
            <Separator my="2" />
            <Box textStyle="xs" color="fg.muted">
              <Text>Data do pedido {formatISODate(order.orderDate)}</Text>
              <Text>Registrado em {order.createdAt.toLocaleDateString("pt-BR", { timeZone: TZ })}</Text>
              {order.deliveredAt ? (
                <Text>
                  Entregue em {order.deliveredAt.toLocaleDateString("pt-BR", { timeZone: TZ })}
                </Text>
              ) : null}
            </Box>
          </Card.Body>
        </Card.Root>
      </Grid>
    </Stack>
  )
}
