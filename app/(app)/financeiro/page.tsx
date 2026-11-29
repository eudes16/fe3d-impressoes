import NextLink from "next/link"
import { and, asc, desc, eq, gte, inArray, lte, type SQL } from "drizzle-orm"
import {
  Boxes,
  CircleDollarSign,
  ClipboardList,
  Package,
  PiggyBank,
  Receipt,
  TrendingUp,
  Users,
  Wallet,
  Wrench,
  Zap,
} from "lucide-react"
import { Badge, Box, Card, Link, SimpleGrid, Stack, Table, Text } from "@chakra-ui/react"

import { db } from "@/db"
import { clients, orders, quotes } from "@/db/schema"
import {
  computeQuotesFinancials,
  orderFinancials,
  sumFinancials,
  type OrderFinancials,
} from "@/lib/quote-financials"
import {
  SOLD_ORDER_STATUSES,
  formatISODate,
  formatOrderNumber,
  orderStatusLabels,
  orderStatusPalette,
  orderStatusValues,
  type OrderStatus,
} from "@/lib/validation/order"
import { formatBRL } from "@/lib/format"
import { isUuid, type SearchParams } from "@/lib/list-params"
import { DataCard } from "@/components/chakra/data-card"
import { StatTile } from "@/components/dashboard/stat-tile"
import { MonthlyChart, type MonthPoint } from "@/components/dashboard/monthly-chart"
import { CostBreakdownBars, type CostBreakdownItem } from "@/components/finance/cost-breakdown-bars"
import { FinanceFilters } from "@/components/finance/finance-filters"

const TZ = "America/Sao_Paulo"
const TZ_OFFSET = "-03:00"
const MAX_CHART_MONTHS = 24
const MAX_TABLE_ROWS = 200

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

function monthKey(d: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(d)
  return `${parts.find((p) => p.type === "year")!.value}-${parts.find((p) => p.type === "month")!.value}`
}

/** Dia (yyyy-mm-dd) no fuso de São Paulo. */
function isoDay(d: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d)
}

/** Baldes de mês entre from/to (fuso de São Paulo), limitados aos últimos N para não estourar o gráfico. */
function monthBuckets(from: Date, to: Date, maxMonths = MAX_CHART_MONTHS) {
  const short = new Intl.DateTimeFormat("pt-BR", { month: "short", timeZone: "UTC" })
  const long = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" })
  const [fy, fm] = monthKey(from).split("-").map(Number)
  const [ty, tm] = monthKey(to).split("-").map(Number)
  const totalMonths = Math.max((ty - fy) * 12 + (tm - fm) + 1, 1)
  const n = Math.min(totalMonths, maxMonths)
  const startIndex = totalMonths - n

  const buckets = Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(fy, fm - 1 + startIndex + i, 1))
    return {
      key: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`,
      label: short.format(d).replace(".", ""),
      longLabel: long.format(d),
    }
  })
  return { buckets, truncated: totalMonths > maxMonths }
}

export default async function FinancePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  const sp = await searchParams

  const now = new Date()
  const defaultFrom = new Date(now.getFullYear(), now.getMonth() - 5, 1)
  const fromParam = first(sp.from)
  const toParam = first(sp.to)
  const from =
    fromParam && !Number.isNaN(Date.parse(fromParam))
      ? new Date(`${fromParam}T00:00:00${TZ_OFFSET}`)
      : defaultFrom
  const to =
    toParam && !Number.isNaN(Date.parse(toParam))
      ? new Date(`${toParam}T23:59:59${TZ_OFFSET}`)
      : now

  const statusParam = first(sp.status)
  const clientParam = first(sp.client)

  // O financeiro é por pedido: faturamento = soma dos projetos válidos do
  // pedido menos o desconto; custo = soma dos custos desses projetos.
  // Filtra pela data do pedido (competência), que pode ser retroativa.
  const conditions: SQL[] = [
    gte(orders.orderDate, isoDay(from)),
    lte(orders.orderDate, isoDay(to)),
  ]
  if (statusParam === "all") {
    // sem filtro de status
  } else if (statusParam && (orderStatusValues as readonly string[]).includes(statusParam)) {
    conditions.push(eq(orders.status, statusParam as OrderStatus))
  } else {
    conditions.push(inArray(orders.status, [...SOLD_ORDER_STATUSES]))
  }
  if (isUuid(clientParam)) conditions.push(eq(orders.clientId, clientParam))
  const where = and(...conditions)

  const [orderRows, clientOptions] = await Promise.all([
    db
      .select({
        id: orders.id,
        number: orders.number,
        title: orders.title,
        status: orders.status,
        discount: orders.discount,
        orderDate: orders.orderDate,
        clientName: clients.name,
      })
      .from(orders)
      .leftJoin(clients, eq(orders.clientId, clients.id))
      .where(where)
      .orderBy(desc(orders.orderDate), desc(orders.createdAt)),
    db.select({ id: clients.id, name: clients.name }).from(clients).orderBy(asc(clients.name)),
  ])

  const orderIds = orderRows.map((o) => o.id)
  const quoteRows = orderIds.length
    ? await db.select().from(quotes).where(inArray(quotes.orderId, orderIds))
    : []
  const byQuote = await computeQuotesFinancials(quoteRows)
  const quotesByOrder = new Map<string, typeof quoteRows>()
  for (const q of quoteRows) {
    if (!q.orderId) continue
    const list = quotesByOrder.get(q.orderId) ?? []
    list.push(q)
    quotesByOrder.set(q.orderId, list)
  }

  const results: { row: (typeof orderRows)[number]; fin: OrderFinancials }[] = orderRows.map(
    (row) => ({
      row,
      fin: orderFinancials(quotesByOrder.get(row.id) ?? [], byQuote, row.discount),
    })
  )

  const sum = sumFinancials(results.map((r) => r.fin))
  const totals = { ...sum, netProfit: sum.profit }
  const totalDiscount = results.reduce((acc, r) => acc + r.fin.discount, 0)
  const consumablesTotal = totals.consumablesStock + totals.consumablesMisc
  const directCost = totals.filament + totals.electricity + consumablesTotal
  const grossProfit = totals.revenue - directCost
  const grossMargin = totals.revenue > 0 ? (grossProfit / totals.revenue) * 100 : 0
  const netMargin = totals.revenue > 0 ? (totals.netProfit / totals.revenue) * 100 : 0
  const count = results.length
  const avgTicket = count > 0 ? totals.revenue / count : 0

  const { buckets, truncated } = monthBuckets(from, to)
  const byMonth = new Map<string, { revenue: number; cost: number; profit: number }>()
  for (const { row, fin } of results) {
    const key = row.orderDate.slice(0, 7)
    const acc = byMonth.get(key) ?? { revenue: 0, cost: 0, profit: 0 }
    acc.revenue += fin.revenue
    acc.cost += fin.totalCost
    acc.profit += fin.profit
    byMonth.set(key, acc)
  }
  const revenueChart: MonthPoint[] = buckets.map((b) => ({
    ...b,
    value: byMonth.get(b.key)?.revenue ?? 0,
  }))
  const costChart: MonthPoint[] = buckets.map((b) => ({ ...b, value: byMonth.get(b.key)?.cost ?? 0 }))
  const profitChart: MonthPoint[] = buckets.map((b) => ({
    ...b,
    value: byMonth.get(b.key)?.profit ?? 0,
  }))

  const costItems: CostBreakdownItem[] = [
    { label: "Filamento", value: totals.filament, color: "var(--chart-1)" },
    { label: "Eletricidade", value: totals.electricity, color: "var(--chart-2)" },
    { label: "Depreciação", value: totals.depreciation, color: "var(--chart-3)" },
    { label: "Mão de obra", value: totals.labor, color: "var(--chart-4)" },
    { label: "Consumíveis", value: consumablesTotal, color: "var(--chart-5)" },
    { label: "Margem de falhas", value: totals.failureBuffer, color: "var(--chart-1)" },
  ]

  const tableRows = results.slice(0, MAX_TABLE_ROWS)

  return (
    <Stack gap="5">
      <FinanceFilters clientOptions={clientOptions.map((c) => ({ value: c.id, label: c.name }))} />

      <SimpleGrid columns={{ base: 1, md: 2, xl: 5 }} gap="5">
        <StatTile
          icon={<CircleDollarSign size={24} />}
          label="Faturamento"
          value={formatBRL(totals.revenue)}
          footer={
            totalDiscount > 0 ? (
              <Text textStyle="xs" color="fg.muted" mt="0.5">
                {formatBRL(totalDiscount)} em descontos
              </Text>
            ) : undefined
          }
        />
        <StatTile
          icon={<TrendingUp size={24} />}
          label="Lucro líquido"
          value={formatBRL(totals.netProfit)}
          valueColor={totals.netProfit >= 0 ? "fg.success" : "fg.error"}
          footer={
            <Text textStyle="xs" color="fg.muted" mt="0.5">
              {netMargin.toFixed(1)}% de margem
            </Text>
          }
        />
        <StatTile
          icon={<PiggyBank size={24} />}
          label="Lucro bruto"
          value={formatBRL(grossProfit)}
          valueColor={grossProfit >= 0 ? "fg.success" : "fg.error"}
          footer={
            <Text textStyle="xs" color="fg.muted" mt="0.5">
              {grossMargin.toFixed(1)}% de margem
            </Text>
          }
        />
        <StatTile icon={<Receipt size={24} />} label="Ticket médio" value={formatBRL(avgTicket)} />
        <StatTile icon={<ClipboardList size={24} />} label="Pedidos faturados" value={count} />
      </SimpleGrid>

      <SimpleGrid columns={{ base: 1, md: 2, xl: 3 }} gap="5">
        <StatTile icon={<Boxes size={24} />} label="Filamento" value={formatBRL(totals.filament)} />
        <StatTile icon={<Zap size={24} />} label="Eletricidade" value={formatBRL(totals.electricity)} />
        <StatTile icon={<Wrench size={24} />} label="Depreciação" value={formatBRL(totals.depreciation)} />
        <StatTile icon={<Users size={24} />} label="Mão de obra" value={formatBRL(totals.labor)} />
        <StatTile icon={<Package size={24} />} label="Consumíveis" value={formatBRL(consumablesTotal)} />
        <StatTile icon={<Wallet size={24} />} label="Custo total" value={formatBRL(totals.totalCost)} />
      </SimpleGrid>

      <Card.Root>
        <Card.Header>
          <Card.Title>Evolução mensal</Card.Title>
          <Card.Description>
            {truncated
              ? `Período maior que ${MAX_CHART_MONTHS} meses — exibindo só os mais recentes.`
              : "Faturamento, custo total e lucro líquido por mês"}
          </Card.Description>
        </Card.Header>
        <Card.Body>
          <SimpleGrid columns={{ base: 1, xl: 3 }} gap="6">
            <Box>
              <Text textStyle="sm" fontWeight="semibold" mb="2">
                Faturamento
              </Text>
              <MonthlyChart data={revenueChart} color="var(--chart-1)" height={140} />
            </Box>
            <Box>
              <Text textStyle="sm" fontWeight="semibold" mb="2">
                Custo total
              </Text>
              <MonthlyChart data={costChart} color="var(--chart-3)" height={140} />
            </Box>
            <Box>
              <Text textStyle="sm" fontWeight="semibold" mb="2">
                Lucro líquido
              </Text>
              <MonthlyChart data={profitChart} color="var(--chart-4)" height={140} />
            </Box>
          </SimpleGrid>
        </Card.Body>
      </Card.Root>

      <Card.Root>
        <Card.Header>
          <Card.Title>Composição de custos</Card.Title>
          <Card.Description>
            Filamento, eletricidade e depreciação vêm do cadastro de impressoras; mão de obra e
            margem de falhas vêm de Configurações.
          </Card.Description>
        </Card.Header>
        <Card.Body>
          <CostBreakdownBars items={costItems} />
        </Card.Body>
      </Card.Root>

      <DataCard
        title="Pedidos no período"
        description={
          results.length > MAX_TABLE_ROWS
            ? `Mostrando os ${MAX_TABLE_ROWS} mais recentes de ${results.length}.`
            : undefined
        }
      >
        <Table.Root size="md">
          <Table.Header>
            <Table.Row bg="transparent">
              <Table.ColumnHeader>Nº</Table.ColumnHeader>
              <Table.ColumnHeader>Pedido</Table.ColumnHeader>
              <Table.ColumnHeader>Cliente</Table.ColumnHeader>
              <Table.ColumnHeader>Status</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="end">Data</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="end">Faturamento</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="end">Custo</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="end">Lucro</Table.ColumnHeader>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {tableRows.length === 0 ? (
              <Table.Row bg="transparent">
                <Table.Cell colSpan={8} textAlign="center" color="fg.muted">
                  Nenhum pedido encontrado no período.
                </Table.Cell>
              </Table.Row>
            ) : (
              tableRows.map(({ row, fin }) => (
                <Table.Row key={row.id} bg="transparent">
                  <Table.Cell color="fg.muted">{formatOrderNumber(row.number)}</Table.Cell>
                  <Table.Cell fontWeight="semibold">
                    <Link asChild display="block" color="fg" textDecoration="none">
                      <NextLink href={`/orders/${row.id}`}>{row.title}</NextLink>
                    </Link>
                  </Table.Cell>
                  <Table.Cell color="fg.muted">{row.clientName ?? "—"}</Table.Cell>
                  <Table.Cell>
                    <Badge colorPalette={orderStatusPalette[row.status]} variant="subtle">
                      {orderStatusLabels[row.status]}
                    </Badge>
                  </Table.Cell>
                  <Table.Cell textAlign="end" color="fg.muted">
                    {formatISODate(row.orderDate)}
                  </Table.Cell>
                  <Table.Cell textAlign="end" fontWeight="semibold">
                    {formatBRL(fin.revenue)}
                  </Table.Cell>
                  <Table.Cell textAlign="end" color="fg.muted">
                    {formatBRL(fin.totalCost)}
                  </Table.Cell>
                  <Table.Cell
                    textAlign="end"
                    fontWeight="semibold"
                    color={fin.profit >= 0 ? "fg.success" : "fg.error"}
                  >
                    {formatBRL(fin.profit)}
                  </Table.Cell>
                </Table.Row>
              ))
            )}
          </Table.Body>
        </Table.Root>
      </DataCard>
    </Stack>
  )
}
