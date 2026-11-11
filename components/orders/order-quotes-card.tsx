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

import { linkQuotesToOrder, unlinkQuoteFromOrder } from "@/actions/orders"
import { toast } from "@/components/chakra/toaster"
import { DataCard } from "@/components/chakra/data-card"
import { formatBRL } from "@/lib/format"
import { quoteStatusLabels, quoteStatusPalette, type quoteStatusValues } from "@/lib/validation/quote"

type QuoteStatus = (typeof quoteStatusValues)[number]

export type OrderQuoteRow = {
  id: string
  description: string
  status: QuoteStatus
  quantity: number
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
  sameClient: boolean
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
      const result = await linkQuotesToOrder(orderId, [...selected])
      if (result.error) {
        toast.error(result.error)
        return
      }
      result.warnings?.forEach((w) => toast.warning(w))
      toast.success(`${selected.size} projeto(s) vinculado(s).`)
      setSelected(new Set())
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
                    {filtered.map((q) => (
                      <Checkbox.Root
                        key={q.id}
                        checked={selected.has(q.id)}
                        onCheckedChange={(e) => toggle(q.id, !!e.checked)}
                        px="3"
                        py="2"
                        rounded="l2"
                        _hover={{ bg: "bg.muted" }}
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
                              </Text>
                            </Box>
                            <Badge colorPalette={quoteStatusPalette[q.status]} variant="subtle">
                              {quoteStatusLabels[q.status]}
                            </Badge>
                            <Text fontWeight="semibold" flexShrink="0">
                              {formatBRL(q.total)}
                            </Text>
                          </HStack>
                        </Checkbox.Label>
                      </Checkbox.Root>
                    ))}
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
              <Table.ColumnHeader textAlign="end">Qtd.</Table.ColumnHeader>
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
                <Table.Cell textAlign="end">{r.quantity}</Table.Cell>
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
