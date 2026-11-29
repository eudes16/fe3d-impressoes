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
  Image,
  Input,
  InputGroup,
  Link,
  Portal,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Textarea,
} from "@chakra-ui/react"
import { Package, Pencil, Plus, RefreshCw, Search, Trash2 } from "lucide-react"

import {
  addOrderItems,
  refreshOrderItem,
  removeOrderItem,
  updateOrderItem,
  type OrderActionResult,
} from "@/actions/orders"
import { toast } from "@/components/chakra/toaster"
import { DataCard } from "@/components/chakra/data-card"
import { FormField } from "@/components/chakra/entity-form-dialog"
import { formatBRL } from "@/lib/format"
import { quoteStatusLabels, quoteStatusPalette, type quoteStatusValues } from "@/lib/validation/quote"

type QuoteStatus = (typeof quoteStatusValues)[number]

export type OrderItemRow = {
  id: string
  quoteId: string | null
  description: string
  notes: string | null
  units: number
  unitPrice: number
  unitCost: number
  revenue: number
  cost: number
  profit: number
  imageUrl: string | null
  /** Dados atuais do projeto (nulos se ele foi excluído). */
  itemsPerRun: number | null
  projectStatus: QuoteStatus | null
  projectPrice: number | null
}

export type AvailableProject = {
  id: string
  description: string
  status: QuoteStatus
  isTemplate: boolean
  clientName: string | null
  unitPrice: number
  itemsPerRun: number
  /** Itens × quantidade do projeto: sugestão de unidades. */
  defaultUnits: number
  sameClient: boolean
}

/** "1 execução de 11 · sobram 6" para projetos que geram vários itens. */
function runsHint(units: number, itemsPerRun: number | null) {
  if (!itemsPerRun || itemsPerRun <= 1 || !(units > 0)) return null
  const runs = Math.ceil(units / itemsPerRun)
  const spare = runs * itemsPerRun - units
  const label = `${runs} ${runs > 1 ? "execuções" : "execução"} de ${itemsPerRun}`
  return spare > 0 ? `${label} · ${spare > 1 ? "sobram" : "sobra"} ${spare}` : label
}

function useOrderAction() {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  function run(action: () => Promise<OrderActionResult>, success?: string, onDone?: () => void) {
    startTransition(async () => {
      const result = await action()
      if (result.error) {
        toast.error(result.error)
        return
      }
      result.warnings?.forEach((w) => toast.warning(w))
      if (success) toast.success(success)
      onDone?.()
      router.refresh()
    })
  }
  return { pending, run }
}

type Draft = { units: number; unitPrice: number }

function AddItemsDialog({ orderId, available }: { orderId: string; available: AvailableProject[] }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState<Map<string, Draft>>(new Map())
  const { pending, run } = useOrderAction()

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return available.filter(
      (a) =>
        !q ||
        a.description.toLowerCase().includes(q) ||
        (a.clientName ?? "").toLowerCase().includes(q)
    )
  }, [available, query])

  function toggle(p: AvailableProject, on: boolean) {
    setSelected((prev) => {
      const next = new Map(prev)
      if (on) next.set(p.id, { units: p.defaultUnits, unitPrice: p.unitPrice })
      else next.delete(p.id)
      return next
    })
  }

  function patch(id: string, d: Partial<Draft>) {
    setSelected((prev) => {
      const next = new Map(prev)
      next.set(id, { ...next.get(id)!, ...d })
      return next
    })
  }

  function submit() {
    const entries = [...selected].map(([quoteId, d]) => ({ quoteId, ...d }))
    if (entries.some((e) => !Number.isInteger(e.units) || e.units < 1)) {
      toast.error("Informe ao menos 1 unidade em cada projeto.")
      return
    }
    if (entries.some((e) => !Number.isFinite(e.unitPrice) || e.unitPrice < 0)) {
      toast.error("Preço inválido.")
      return
    }
    run(() => addOrderItems(orderId, entries), `${entries.length} item(ns) adicionado(s).`, () => {
      setSelected(new Map())
      setQuery("")
      setOpen(false)
    })
  }

  const total = [...selected.values()].reduce(
    (s, d) => s + (Number.isFinite(d.units * d.unitPrice) ? d.units * d.unitPrice : 0),
    0
  )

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
          <Package />
          Adicionar projetos
        </Button>
      </Dialog.Trigger>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header>
              <Dialog.Title>Adicionar projetos ao pedido</Dialog.Title>
              <Dialog.Description>
                O projeto é o modelo: pode entrar em quantos pedidos quiser. Preço e custo ficam
                guardados no item. Os do mesmo cliente aparecem primeiro.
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
                    Nenhum projeto encontrado.
                  </Text>
                ) : (
                  <Stack gap="1">
                    {filtered.map((p) => {
                      const draft = selected.get(p.id)
                      return (
                        <Box key={p.id} rounded="l2" _hover={{ bg: "bg.muted" }}>
                          <Checkbox.Root
                            checked={!!draft}
                            onCheckedChange={(e) => toggle(p, !!e.checked)}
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
                                    {p.description}
                                  </Text>
                                  <Text textStyle="xs" color="fg.muted">
                                    {p.clientName ?? "Sem cliente"}
                                    {p.sameClient ? " · mesmo cliente" : ""}
                                    {p.itemsPerRun > 1 ? ` · gera ${p.itemsPerRun} por execução` : ""}
                                  </Text>
                                </Box>
                                {p.isTemplate ? (
                                  <Badge colorPalette="purple" variant="subtle">
                                    Modelo
                                  </Badge>
                                ) : null}
                                <Badge colorPalette={quoteStatusPalette[p.status]} variant="subtle">
                                  {quoteStatusLabels[p.status]}
                                </Badge>
                                <Text fontWeight="semibold" flexShrink="0">
                                  {formatBRL(p.unitPrice)}/un.
                                </Text>
                              </HStack>
                            </Checkbox.Label>
                          </Checkbox.Root>
                          {draft ? (
                            <HStack gap="3" ps="10" pe="3" pb="2" textStyle="sm" wrap="wrap">
                              <HStack gap="1.5">
                                <Text color="fg.muted">Unidades</Text>
                                <Input
                                  size="xs"
                                  w="20"
                                  type="number"
                                  min={1}
                                  step={1}
                                  value={Number.isFinite(draft.units) ? draft.units : ""}
                                  onChange={(e) => patch(p.id, { units: e.target.valueAsNumber })}
                                />
                              </HStack>
                              <HStack gap="1.5">
                                <Text color="fg.muted">Preço/un. (R$)</Text>
                                <Input
                                  size="xs"
                                  w="24"
                                  type="number"
                                  min={0}
                                  step="0.01"
                                  value={Number.isFinite(draft.unitPrice) ? draft.unitPrice : ""}
                                  onChange={(e) => patch(p.id, { unitPrice: e.target.valueAsNumber })}
                                />
                              </HStack>
                              <Text textStyle="xs" color="fg.muted">
                                {runsHint(draft.units, p.itemsPerRun)}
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
              {selected.size > 0 ? (
                <Text textStyle="sm" color="fg.muted" me="auto">
                  Total: <b>{formatBRL(total)}</b>
                </Text>
              ) : null}
              <Dialog.ActionTrigger asChild>
                <Button variant="outline" disabled={pending}>
                  Cancelar
                </Button>
              </Dialog.ActionTrigger>
              <Button loading={pending} disabled={selected.size === 0} onClick={submit}>
                Adicionar {selected.size > 0 ? `(${selected.size})` : ""}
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

function EditItemDialog({ orderId, row }: { orderId: string; row: OrderItemRow }) {
  const [open, setOpen] = useState(false)
  const [description, setDescription] = useState(row.description)
  const [units, setUnits] = useState(row.units)
  const [unitPrice, setUnitPrice] = useState(row.unitPrice)
  const [notes, setNotes] = useState(row.notes ?? "")
  const { pending, run } = useOrderAction()

  function reset() {
    setDescription(row.description)
    setUnits(row.units)
    setUnitPrice(row.unitPrice)
    setNotes(row.notes ?? "")
  }

  function submit() {
    run(
      () => updateOrderItem(orderId, row.id, { description, units, unitPrice, notes }),
      "Item atualizado.",
      () => setOpen(false)
    )
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(e) => {
        if (pending) return
        if (e.open) reset()
        setOpen(e.open)
      }}
      placement="center"
    >
      <Dialog.Trigger asChild>
        <IconButton variant="ghost" size="sm" aria-label="Editar item" title="Editar item">
          <Pencil />
        </IconButton>
      </Dialog.Trigger>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header>
              <Dialog.Title>Editar item</Dialog.Title>
            </Dialog.Header>
            <Dialog.Body>
              <Stack gap="4">
                <FormField label="Descrição">
                  <Input value={description} onChange={(e) => setDescription(e.target.value)} />
                </FormField>
                <SimpleGrid columns={2} gap="4">
                  <FormField label="Unidades" helperText={runsHint(units, row.itemsPerRun) ?? undefined}>
                    <Input
                      type="number"
                      min={1}
                      step={1}
                      value={Number.isFinite(units) ? units : ""}
                      onChange={(e) => setUnits(e.target.valueAsNumber)}
                    />
                  </FormField>
                  <FormField
                    label="Preço por unidade (R$)"
                    helperText={
                      row.projectPrice !== null && row.projectPrice !== unitPrice
                        ? `Preço atual do projeto: ${formatBRL(row.projectPrice)}`
                        : undefined
                    }
                  >
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      value={Number.isFinite(unitPrice) ? unitPrice : ""}
                      onChange={(e) => setUnitPrice(e.target.valueAsNumber)}
                    />
                  </FormField>
                </SimpleGrid>
                <FormField label="Observações" helperText="Personalização do item, ex.: nome, cores.">
                  <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} />
                </FormField>
                <Text textStyle="sm" color="fg.muted">
                  Total {formatBRL((units || 0) * (unitPrice || 0))} · custo{" "}
                  {formatBRL((units || 0) * row.unitCost)}
                </Text>
              </Stack>
            </Dialog.Body>
            <Dialog.Footer>
              <Dialog.ActionTrigger asChild>
                <Button variant="outline" disabled={pending}>
                  Cancelar
                </Button>
              </Dialog.ActionTrigger>
              <Button loading={pending} onClick={submit}>
                Salvar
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

function ItemActions({ orderId, row }: { orderId: string; row: OrderItemRow }) {
  const { pending, run } = useOrderAction()
  return (
    <HStack gap="0" justify="end">
      <EditItemDialog orderId={orderId} row={row} />
      {row.quoteId ? (
        <IconButton
          variant="ghost"
          size="sm"
          aria-label="Atualizar com o projeto"
          title="Atualizar preço e custo com os valores atuais do projeto"
          loading={pending}
          onClick={() => run(() => refreshOrderItem(orderId, row.id), "Preço e custo atualizados.")}
        >
          <RefreshCw />
        </IconButton>
      ) : null}
      <IconButton
        variant="ghost"
        size="sm"
        colorPalette="red"
        aria-label="Remover item"
        title="Remover do pedido"
        loading={pending}
        onClick={() => {
          if (confirm(`Remover "${row.description}" do pedido?`)) {
            run(() => removeOrderItem(orderId, row.id), "Item removido.")
          }
        }}
      >
        <Trash2 />
      </IconButton>
    </HStack>
  )
}

export function OrderItemsCard({
  orderId,
  editable,
  rows,
  available,
}: {
  orderId: string
  editable: boolean
  rows: OrderItemRow[]
  available: AvailableProject[]
}) {
  const totals = rows.reduce(
    (acc, r) => ({
      revenue: acc.revenue + r.revenue,
      cost: acc.cost + r.cost,
      profit: acc.profit + r.profit,
    }),
    { revenue: 0, cost: 0, profit: 0 }
  )

  return (
    <DataCard
      title="Itens"
      description={
        editable
          ? "Preço e custo ficam guardados no item; use ↻ para puxar os valores atuais do projeto."
          : "Para alterar os itens, volte o pedido para Orçado."
      }
      actions={
        editable ? (
          <HStack gap="2">
            <AddItemsDialog orderId={orderId} available={available} />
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
          Nenhum item ainda.
        </Text>
      ) : (
        <Table.Root size="sm">
          <Table.Header>
            <Table.Row bg="transparent">
              <Table.ColumnHeader>Item</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="end">Unidades</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="end">Preço/un.</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="end">Total</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="end">Custo</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="end">Lucro</Table.ColumnHeader>
              {editable ? <Table.ColumnHeader w="1" /> : null}
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {rows.map((r) => {
              const hint = runsHint(r.units, r.itemsPerRun)
              return (
                <Table.Row key={r.id} bg="transparent">
                  <Table.Cell>
                    <HStack gap="3" align="start">
                      {r.imageUrl ? (
                        <Image
                          src={r.imageUrl}
                          alt=""
                          boxSize="10"
                          objectFit="cover"
                          rounded="l2"
                          flexShrink="0"
                          bg="bg.muted"
                        />
                      ) : null}
                      <Box minW="0">
                        {r.quoteId ? (
                          <Link asChild color="fg" textDecoration="none" fontWeight="semibold">
                            <NextLink href={`/projects/${r.quoteId}`}>{r.description}</NextLink>
                          </Link>
                        ) : (
                          <Text fontWeight="semibold">{r.description}</Text>
                        )}
                        {r.notes ? (
                          <Text textStyle="xs" color="fg.muted" whiteSpace="pre-wrap">
                            {r.notes}
                          </Text>
                        ) : null}
                        {!r.quoteId ? (
                          <Text textStyle="xs" color="fg.warning">
                            Projeto excluído
                          </Text>
                        ) : r.projectStatus && r.projectStatus !== "ready" ? (
                          <Badge colorPalette={quoteStatusPalette[r.projectStatus]} variant="subtle" size="sm">
                            Projeto {quoteStatusLabels[r.projectStatus].toLowerCase()}
                          </Badge>
                        ) : null}
                      </Box>
                    </HStack>
                  </Table.Cell>
                  <Table.Cell textAlign="end">
                    <Text>{r.units}</Text>
                    {hint ? (
                      <Text textStyle="xs" color="fg.muted" whiteSpace="nowrap">
                        {hint}
                      </Text>
                    ) : null}
                  </Table.Cell>
                  <Table.Cell textAlign="end">{formatBRL(r.unitPrice)}</Table.Cell>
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
                      <ItemActions orderId={orderId} row={r} />
                    </Table.Cell>
                  ) : null}
                </Table.Row>
              )
            })}
          </Table.Body>
          <Table.Footer>
            <Table.Row bg="transparent" fontWeight="semibold">
              <Table.Cell colSpan={3}>Total ({rows.length})</Table.Cell>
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
