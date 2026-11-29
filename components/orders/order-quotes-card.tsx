"use client"

import { useMemo, useState, useTransition } from "react"
import NextLink from "next/link"
import { useRouter } from "next/navigation"
import {
  Badge,
  Box,
  Button,
  Checkbox,
  CloseButton,
  Dialog,
  HStack,
  IconButton,
  Input,
  InputGroup,
  Link,
  Portal,
  Stack,
  Table,
  Text,
} from "@chakra-ui/react"
import { Link2, Plus, Search, Unlink } from "lucide-react"

import { linkQuotesToOrder, setQuoteOrderUnits, unlinkQuoteFromOrder } from "@/actions/orders"
import { toast } from "@/components/chakra/toaster"
import { DataCard } from "@/components/chakra/data-card"
import { formatBRL } from "@/lib/format"
import { quoteStatusLabels, quoteStatusPalette, type quoteStatusValues } from "@/lib/validation/quote"

type QuoteStatus = (typeof quoteStatusValues)[number]

export type OrderQuoteRow = {
  id: string
  description: string
  status: QuoteStatus
  /** Unidades que compõem o pedido. */
  units: number
  itemsPerRun: number
  /** Execuções (impressões do projeto inteiro). */
  runs: number
  revenue: number
  cost: number
  profit: number
  counts: boolean
}

export type AvailableQuote = {
  id: string
  description: string
  status: QuoteStatus
  clientName: string | null
  total: number
  unitPrice: number
  itemsPerRun: number
  /** Itens × quantidade do projeto. */
  defaultUnits: number
  sameClient: boolean
}

/** "1 execução de 11 · sobram 6" para projetos que geram vários itens. */
function runsHint(units: number, itemsPerRun: number) {
  if (itemsPerRun <= 1 || !(units > 0)) return null
  const runs = Math.ceil(units / itemsPerRun)
  const spare = runs * itemsPerRun - units
  const label = `${runs} ${runs > 1 ? "execuções" : "execução"} de ${itemsPerRun}`
  return spare > 0 ? `${label} · ${spare > 1 ? "sobram" : "sobra"} ${spare}` : label
}

/** Unidades do projeto no pedido, salvas ao sair do campo ou com Enter. */
function UnitsInput({ orderId, row }: { orderId: string; row: OrderQuoteRow }) {
  const router = useRouter()
  const [value, setValue] = useState(String(row.units))
  const [saved, setSaved] = useState(row.units)
  const [pending, startTransition] = useTransition()
  // Sincroniza quando o servidor devolve outro valor (após o refresh).
  if (saved !== row.units) {
    setSaved(row.units)
    setValue(String(row.units))
  }

  function commit() {
    const n = Number(value)
    if (n === row.units) return
    if (!Number.isInteger(n) || n < 1) {
      toast.error("Informe ao menos 1 unidade.")
      setValue(String(row.units))
      return
    }
    startTransition(async () => {
      const result = await setQuoteOrderUnits(orderId, row.id, n)
      if (result.error) {
        toast.error(result.error)
        setValue(String(row.units))
        return
      }
      router.refresh()
    })
  }

  const hint = runsHint(Number(value), row.itemsPerRun)
  return (
    <Stack gap="0.5" align="end">
      <Input
        size="xs"
        w="20"
        textAlign="end"
        type="number"
        min={1}
        step={1}
        value={value}
        disabled={pending}
        aria-label="Unidades no pedido"
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault()
            e.currentTarget.blur()
          }
        }}
      />
      {hint ? (
        <Text textStyle="xs" color="fg.muted" whiteSpace="nowrap">
          {hint}
        </Text>
      ) : null}
    </Stack>
  )
}

function LinkQuotesDialog({
  orderId,
  available,
}: {
  orderId: string
  available: AvailableQuote[]
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [units, setUnits] = useState<Record<string, number>>({})
  const [pending, startTransition] = useTransition()

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return available.filter(
      (a) =>
        !q ||
        a.description.toLowerCase().includes(q) ||
        (a.clientName ?? "").toLowerCase().includes(q)
    )
  }, [available, query])

  function toggle(id: string, on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  }

  function submit() {
    startTransition(async () => {
      const chosen = [...selected]
      const edited = chosen.filter((id) => units[id] !== undefined)
      if (edited.some((id) => !Number.isInteger(units[id]) || units[id] < 1)) {
        toast.error("Informe ao menos 1 unidade em cada projeto.")
        return
      }
      const result = await linkQuotesToOrder(
        orderId,
        chosen,
        Object.fromEntries(edited.map((id) => [id, units[id]]))
      )
      if (result.error) {
        toast.error(result.error)
        return
      }
      result.warnings?.forEach((w) => toast.warning(w))
      toast.success(`${selected.size} projeto(s) vinculado(s).`)
      setSelected(new Set())
      setUnits({})
      setQuery("")
      setOpen(false)
      router.refresh()
    })
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(e) => {
        if (!pending) setOpen(e.open)
      }}
      placement="center"
      size="lg"
      scrollBehavior="inside"
    >
      <Dialog.Trigger asChild>
        <Button variant="outline" size="sm">
          <Link2 />
          Vincular existentes
        </Button>
      </Dialog.Trigger>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header>
              <Dialog.Title>Vincular projetos</Dialog.Title>
              <Dialog.Description>
                Projetos sem pedido, que não são modelo nem arquivados. Os do mesmo cliente
                aparecem primeiro.
              </Dialog.Description>
            </Dialog.Header>
            <Dialog.Body>
              <Stack gap="3">
                <InputGroup startElement={<Search size={16} />}>
                  <Input
                    size="sm"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Buscar por descrição ou cliente..."
                    autoFocus
                  />
                </InputGroup>
                {filtered.length === 0 ? (
                  <Text textStyle="sm" color="fg.muted" py="4" textAlign="center">
                    Nenhum projeto disponível.
                  </Text>
                ) : (
                  <Stack gap="1">
                    {filtered.map((q) => {
                      const on = selected.has(q.id)
                      const u = units[q.id] ?? q.defaultUnits
                      return (
                      <Box key={q.id} rounded="l2" _hover={{ bg: "bg.muted" }}>
                      <Checkbox.Root
                        checked={on}
                        onCheckedChange={(e) => toggle(q.id, !!e.checked)}
                        px="3"
                        py="2"
                        w="full"
                      >
                        <Checkbox.HiddenInput />
                        <Checkbox.Control />
                        <Checkbox.Label flex="1" minW="0">
                          <HStack gap="3" w="full">
                            <Box flex="1" minW="0">
                              <Text truncate fontWeight="medium">
                                {q.description}
                              </Text>
                              <Text textStyle="xs" color="fg.muted">
                                {q.clientName ?? "Sem cliente"}
                                {q.sameClient ? " · mesmo cliente" : ""}
                                {q.itemsPerRun > 1 ? ` · gera ${q.itemsPerRun} por execução` : ""}
                              </Text>
                            </Box>
                            <Badge colorPalette={quoteStatusPalette[q.status]} variant="subtle">
                              {quoteStatusLabels[q.status]}
                            </Badge>
                            <Text fontWeight="semibold" flexShrink="0">
                              {formatBRL(on && u > 0 ? q.unitPrice * u : q.total)}
                            </Text>
                          </HStack>
                        </Checkbox.Label>
                      </Checkbox.Root>
                      {on ? (
                        <HStack gap="2" ps="10" pe="3" pb="2" textStyle="sm" wrap="wrap">
                          <Text color="fg.muted">Unidades no pedido</Text>
                          <Input
                            size="xs"
                            w="20"
                            type="number"
                            min={1}
                            step={1}
                            value={Number.isFinite(u) ? u : ""}
                            onChange={(e) =>
                              setUnits((prev) => ({ ...prev, [q.id]: e.target.valueAsNumber }))
                            }
                          />
                          <Text textStyle="xs" color="fg.muted">
                            {runsHint(u, q.itemsPerRun)}
                          </Text>
                        </HStack>
                      ) : null}
                      </Box>
                      )
                    })}
                  </Stack>
                )}
              </Stack>
            </Dialog.Body>
            <Dialog.Footer>
              <Dialog.ActionTrigger asChild>
                <Button variant="outline" disabled={pending}>
                  Cancelar
                </Button>
              </Dialog.ActionTrigger>
              <Button loading={pending} disabled={selected.size === 0} onClick={submit}>
                Vincular {selected.size > 0 ? `(${selected.size})` : ""}
              </Button>
            </Dialog.Footer>
            <Dialog.CloseTrigger asChild>
              <CloseButton size="sm" disabled={pending} />
            </Dialog.CloseTrigger>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  )
}

function UnlinkButton({ orderId, quoteId }: { orderId: string; quoteId: string }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  return (
    <IconButton
      variant="ghost"
      size="sm"
      colorPalette="red"
      aria-label="Desvincular projeto"
      title="Desvincular do pedido"
      loading={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await unlinkQuoteFromOrder(orderId, quoteId)
          if (result.error) {
            toast.error(result.error)
            return
          }
          toast.success("Projeto desvinculado.")
          router.refresh()
        })
      }
    >
      <Unlink />
    </IconButton>
  )
}

export function OrderQuotesCard({
  orderId,
  editable,
  rows,
  available,
}: {
  orderId: string
  editable: boolean
  rows: OrderQuoteRow[]
  available: AvailableQuote[]
}) {
  const counted = rows.filter((r) => r.counts)
  const totals = counted.reduce(
    (acc, r) => ({
      revenue: acc.revenue + r.revenue,
      cost: acc.cost + r.cost,
      profit: acc.profit + r.profit,
    }),
    { revenue: 0, cost: 0, profit: 0 }
  )

  return (
    <DataCard
      title="Projetos"
      description={
        editable
          ? "Arquivados ficam fora do total; o pedido só entra em produção com todos como Pronto."
          : "Para vincular ou desvincular, volte o pedido para Orçado."
      }
      actions={
        editable ? (
          <HStack gap="2">
            <LinkQuotesDialog orderId={orderId} available={available} />
            <Button size="sm" asChild>
              <NextLink href={`/projects/new?order=${orderId}`}>
                <Plus />
                Novo projeto
              </NextLink>
            </Button>
          </HStack>
        ) : undefined
      }
    >
      {rows.length === 0 ? (
        <Text textStyle="sm" color="fg.muted">
          Nenhum projeto vinculado ainda.
        </Text>
      ) : (
        <Table.Root size="sm">
          <Table.Header>
            <Table.Row bg="transparent">
              <Table.ColumnHeader>Descrição</Table.ColumnHeader>
              <Table.ColumnHeader>Status</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="end">Unidades</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="end">Preço</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="end">Custo</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="end">Lucro</Table.ColumnHeader>
              {editable ? <Table.ColumnHeader w="1" /> : null}
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {rows.map((r) => (
              <Table.Row key={r.id} bg="transparent" opacity={r.counts ? 1 : 0.5}>
                <Table.Cell fontWeight="semibold">
                  <Link asChild color="fg" textDecoration="none">
                    <NextLink href={`/projects/${r.id}`}>{r.description}</NextLink>
                  </Link>
                </Table.Cell>
                <Table.Cell>
                  <Badge colorPalette={quoteStatusPalette[r.status]} variant="subtle">
                    {quoteStatusLabels[r.status]}
                  </Badge>
                </Table.Cell>
                <Table.Cell textAlign="end">
                  {editable ? (
                    <UnitsInput orderId={orderId} row={r} />
                  ) : (
                    <Stack gap="0" align="end">
                      <Text>{r.units}</Text>
                      {runsHint(r.units, r.itemsPerRun) ? (
                        <Text textStyle="xs" color="fg.muted" whiteSpace="nowrap">
                          {runsHint(r.units, r.itemsPerRun)}
                        </Text>
                      ) : null}
                    </Stack>
                  )}
                </Table.Cell>
                <Table.Cell textAlign="end" fontWeight="semibold">
                  {formatBRL(r.revenue)}
                </Table.Cell>
                <Table.Cell textAlign="end" color="fg.muted">
                  {formatBRL(r.cost)}
                </Table.Cell>
                <Table.Cell textAlign="end" color={r.profit >= 0 ? "fg.success" : "fg.error"}>
                  {formatBRL(r.profit)}
                </Table.Cell>
                {editable ? (
                  <Table.Cell>
                    <UnlinkButton orderId={orderId} quoteId={r.id} />
                  </Table.Cell>
                ) : null}
              </Table.Row>
            ))}
          </Table.Body>
          <Table.Footer>
            <Table.Row bg="transparent" fontWeight="semibold">
              <Table.Cell colSpan={3}>Total ({counted.length})</Table.Cell>
              <Table.Cell textAlign="end">{formatBRL(totals.revenue)}</Table.Cell>
              <Table.Cell textAlign="end">{formatBRL(totals.cost)}</Table.Cell>
              <Table.Cell textAlign="end" color={totals.profit >= 0 ? "fg.success" : "fg.error"}>
                {formatBRL(totals.profit)}
              </Table.Cell>
              {editable ? <Table.Cell /> : null}
            </Table.Row>
          </Table.Footer>
        </Table.Root>
      )}
    </DataCard>
  )
}
