import NextLink from "next/link"
import { and, asc, count, desc, eq, ilike, inArray, notInArray, or, type SQL } from "drizzle-orm"
import { Plus } from "lucide-react"
import { Badge, Button, Link, Stack, Table, Text } from "@chakra-ui/react"
import { db } from "@/db"
import { clients, orders } from "@/db/schema"
import {
  formatOrderNumber,
  orderPriorityLabels,
  orderPriorityPalette,
  orderPriorityValues,
  orderStatusLabels,
  orderStatusPalette,
  orderStatusValues,
  type OrderPriority,
  type OrderStatus,
} from "@/lib/validation/order"
import { DataCard } from "@/components/chakra/data-card"
import { orderQuoteCountSql, orderTotalSql } from "@/lib/order-sql"
import { formatBRL } from "@/lib/format"
import { isUuid, likePattern, parseList, type SearchParams } from "@/lib/list-params"
import { ListToolbar } from "@/components/list/list-toolbar"
import { ListPagination } from "@/components/list/list-pagination"
import { SortHeader, type ListContext } from "@/components/list/sort-header"
import { ensurePageInRange } from "@/components/list/ensure-page"
import { OrderStatusMenu } from "@/components/orders/order-status-control"

const TZ = "America/Sao_Paulo"
const CLOSED: OrderStatus[] = ["delivered", "cancelled"]

const SORTS = ["number", "title", "client", "status", "priority", "total", "dueDate", "createdAt"] as const
const DEFAULTS = { sort: "createdAt", dir: "desc" } as const

const total = orderTotalSql
const quoteCount = orderQuoteCountSql

const SORT_COLUMNS = {
  number: orders.number,
  title: orders.title,
  client: clients.name,
  status: orders.status,
  priority: orders.priority,
  total,
  dueDate: orders.dueDate,
  createdAt: orders.createdAt,
} satisfies Record<(typeof SORTS)[number], unknown>

function todayISO() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date())
}

function formatDate(iso: string) {
  const [y, m, d] = iso.split("-")
  return `${d}/${m}/${y}`
}

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  const state = parseList(await searchParams, {
    sorts: SORTS,
    defaultSort: DEFAULTS.sort,
    defaultDir: DEFAULTS.dir,
    filters: ["status", "priority", "client"],
  })
  const list: ListContext = { pathname: "/orders", state, defaults: DEFAULTS }

  const conditions: SQL[] = []
  if (state.q) {
    const n = Number(state.q.replace(/^#/, ""))
    const byText = ilike(orders.title, likePattern(state.q))
    conditions.push(Number.isInteger(n) && n > 0 ? or(byText, eq(orders.number, n))! : byText)
  }
  const status = state.filters.status
  if (status === "open") {
    conditions.push(notInArray(orders.status, CLOSED))
  } else if (status && (orderStatusValues as readonly string[]).includes(status)) {
    conditions.push(eq(orders.status, status as OrderStatus))
  }
  const priority = state.filters.priority
  if (priority && (orderPriorityValues as readonly string[]).includes(priority)) {
    conditions.push(eq(orders.priority, priority as OrderPriority))
  }
  if (isUuid(state.filters.client)) conditions.push(eq(orders.clientId, state.filters.client))
  const where = conditions.length ? and(...conditions) : undefined

  const column = SORT_COLUMNS[state.sort]
  const order = state.dir === "asc" ? asc(column) : desc(column)

  const [rows, [{ total: totalRows }], clientOptions, statusCounts] = await Promise.all([
    db
      .select({
        id: orders.id,
        number: orders.number,
        title: orders.title,
        status: orders.status,
        priority: orders.priority,
        dueDate: orders.dueDate,
        createdAt: orders.createdAt,
        clientName: clients.name,
        total,
        quoteCount,
      })
      .from(orders)
      .leftJoin(clients, eq(orders.clientId, clients.id))
      .where(where)
      .orderBy(order, desc(orders.createdAt), asc(orders.id))
      .limit(state.pageSize)
      .offset((state.page - 1) * state.pageSize),
    db.select({ total: count() }).from(orders).where(where),
    db.select({ id: clients.id, name: clients.name }).from(clients).orderBy(asc(clients.name)),
    db
      .select({ status: orders.status, count: count() })
      .from(orders)
      .where(inArray(orders.status, ["requested", "quoted", "in_production", "produced"]))
      .groupBy(orders.status),
  ])
  ensurePageInRange(list, totalRows)

  const today = todayISO()
  const countByStatus = new Map(statusCounts.map((s) => [s.status, s.count]))
  const pipelineSummary = (["requested", "quoted", "in_production", "produced"] as const)
    .map((s) => `${orderStatusLabels[s]}: ${countByStatus.get(s) ?? 0}`)
    .join(" · ")

  return (
    <DataCard
      title="Todos os pedidos"
      description={`Na esteira — ${pipelineSummary}`}
      actions={
        <Button size="sm" asChild>
          <NextLink href="/orders/new">
            <Plus />
            Novo pedido
          </NextLink>
        </Button>
      }
    >
      <Stack gap="4">
        <ListToolbar
          searchPlaceholder="Buscar por título ou número..."
          filters={[
            {
              key: "status",
              label: "Todos os status",
              options: [
                { value: "open", label: "Em aberto" },
                ...orderStatusValues.map((s) => ({ value: s, label: orderStatusLabels[s] })),
              ],
            },
            {
              key: "priority",
              label: "Todas as prioridades",
              options: orderPriorityValues.map((p) => ({ value: p, label: orderPriorityLabels[p] })),
            },
            {
              key: "client",
              label: "Todos os clientes",
              options: clientOptions.map((c) => ({ value: c.id, label: c.name })),
            },
          ]}
        />

        <Table.Root size="md" interactive>
          <Table.Header>
            <Table.Row bg="transparent">
              <SortHeader list={list} sortKey="number" firstDir="desc">Nº</SortHeader>
              <SortHeader list={list} sortKey="title">Título</SortHeader>
              <SortHeader list={list} sortKey="client">Cliente</SortHeader>
              <SortHeader list={list} sortKey="status">Status</SortHeader>
              <SortHeader list={list} sortKey="priority" firstDir="desc">Prioridade</SortHeader>
              <Table.ColumnHeader textAlign="end">Projetos</Table.ColumnHeader>
              <SortHeader list={list} sortKey="total" firstDir="desc">Total</SortHeader>
              <SortHeader list={list} sortKey="dueDate">Prazo</SortHeader>
              <SortHeader list={list} sortKey="createdAt" firstDir="desc">Criado</SortHeader>
              <Table.ColumnHeader w="1" />
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {rows.length === 0 ? (
              <Table.Row bg="transparent">
                <Table.Cell colSpan={10} textAlign="center" color="fg.muted">
                  {where ? "Nenhum pedido encontrado com esses filtros." : "Nenhum pedido cadastrado."}
                </Table.Cell>
              </Table.Row>
            ) : (
              rows.map((o) => {
                const overdue = !!o.dueDate && o.dueDate < today && !CLOSED.includes(o.status)
                return (
                  <Table.Row key={o.id} bg="transparent">
                    <Table.Cell color="fg.muted" fontVariantNumeric="tabular-nums">
                      {formatOrderNumber(o.number)}
                    </Table.Cell>
                    <Table.Cell fontWeight="semibold">
                      <Link asChild display="block" color="fg" textDecoration="none">
                        <NextLink href={`/orders/${o.id}`}>{o.title}</NextLink>
                      </Link>
                    </Table.Cell>
                    <Table.Cell color="fg.muted">{o.clientName ?? "—"}</Table.Cell>
                    <Table.Cell>
                      <Badge colorPalette={orderStatusPalette[o.status]} variant="subtle">
                        {orderStatusLabels[o.status]}
                      </Badge>
                    </Table.Cell>
                    <Table.Cell>
                      <Badge colorPalette={orderPriorityPalette[o.priority]} variant="outline">
                        {orderPriorityLabels[o.priority]}
                      </Badge>
                    </Table.Cell>
                    <Table.Cell textAlign="end" color="fg.muted">
                      {o.quoteCount}
                    </Table.Cell>
                    <Table.Cell fontWeight="semibold">{formatBRL(o.total)}</Table.Cell>
                    <Table.Cell>
                      {o.dueDate ? (
                        <Text
                          as="span"
                          color={overdue ? "fg.error" : "fg.muted"}
                          fontWeight={overdue ? "semibold" : undefined}
                          title={overdue ? "Prazo vencido" : undefined}
                        >
                          {formatDate(o.dueDate)}
                        </Text>
                      ) : (
                        <Text as="span" color="fg.muted">—</Text>
                      )}
                    </Table.Cell>
                    <Table.Cell color="fg.muted">
                      {o.createdAt.toLocaleDateString("pt-BR", { timeZone: TZ })}
                    </Table.Cell>
                    <Table.Cell>
                      <OrderStatusMenu orderId={o.id} status={o.status} />
                    </Table.Cell>
                  </Table.Row>
                )
              })
            )}
          </Table.Body>
        </Table.Root>

        <ListPagination list={list} total={totalRows} />
      </Stack>
    </DataCard>
  )
}
