"use client"

import { Box, Flex, Input, Text } from "@chakra-ui/react"

import { SimpleSelect } from "@/components/chakra/simple-select"
import { useListNavigation } from "@/components/list/list-toolbar"
import { orderStatusLabels, orderStatusValues } from "@/lib/validation/order"

const ALL = "__all__"

type Option = { value: string; label: string }

function isoDate(d: Date) {
  return d.toISOString().slice(0, 10)
}

const PERIOD_PRESETS: Option[] = [
  { value: "30d", label: "Últimos 30 dias" },
  { value: "90d", label: "Últimos 90 dias" },
  { value: "month", label: "Este mês" },
  { value: "lastMonth", label: "Mês passado" },
  { value: "6m", label: "Últimos 6 meses" },
  { value: "year", label: "Este ano" },
  { value: "all", label: "Todo o período" },
]

function presetRange(preset: string): { from: string | null; to: string | null } {
  const now = new Date()
  const to = isoDate(now)
  switch (preset) {
    case "30d": {
      const from = new Date(now)
      from.setDate(from.getDate() - 30)
      return { from: isoDate(from), to }
    }
    case "90d": {
      const from = new Date(now)
      from.setDate(from.getDate() - 90)
      return { from: isoDate(from), to }
    }
    case "month":
      return { from: isoDate(new Date(now.getFullYear(), now.getMonth(), 1)), to }
    case "lastMonth": {
      const from = new Date(now.getFullYear(), now.getMonth() - 1, 1)
      const end = new Date(now.getFullYear(), now.getMonth(), 0)
      return { from: isoDate(from), to: isoDate(end) }
    }
    case "6m":
      return { from: isoDate(new Date(now.getFullYear(), now.getMonth() - 5, 1)), to }
    case "year":
      return { from: isoDate(new Date(now.getFullYear(), 0, 1)), to }
    default:
      return { from: null, to: null }
  }
}

export function FinanceFilters({ clientOptions }: { clientOptions: Option[] }) {
  const { searchParams, update } = useListNavigation()

  return (
    <Flex gap="3" wrap="wrap" align="end">
      <Box>
        <Text textStyle="xs" color="fg.muted" mb="1">
          Período
        </Text>
        <SimpleSelect
          width="44"
          items={[{ value: ALL, label: "Período" }, ...PERIOD_PRESETS]}
          value={ALL}
          onValueChange={(preset) => {
            const { from, to } = presetRange(preset)
            update({ from, to })
          }}
        />
      </Box>
      <Box>
        <Text textStyle="xs" color="fg.muted" mb="1">
          De
        </Text>
        <Input
          type="date"
          size="sm"
          w="36"
          value={searchParams.get("from") ?? ""}
          onChange={(e) => update({ from: e.target.value || null })}
        />
      </Box>
      <Box>
        <Text textStyle="xs" color="fg.muted" mb="1">
          Até
        </Text>
        <Input
          type="date"
          size="sm"
          w="36"
          value={searchParams.get("to") ?? ""}
          onChange={(e) => update({ to: e.target.value || null })}
        />
      </Box>
      <Box w="44">
        <Text textStyle="xs" color="fg.muted" mb="1">
          Status
        </Text>
        <SimpleSelect
          items={[
            { value: ALL, label: "Vendidos" },
            { value: "all", label: "Todos os status" },
            ...orderStatusValues.map((s) => ({ value: s, label: orderStatusLabels[s] })),
          ]}
          value={searchParams.get("status") ?? ALL}
          onValueChange={(v) => update({ status: v === ALL ? null : v })}
        />
      </Box>
      <Box w="48">
        <Text textStyle="xs" color="fg.muted" mb="1">
          Cliente
        </Text>
        <SimpleSelect
          items={[{ value: ALL, label: "Todos os clientes" }, ...clientOptions]}
          value={searchParams.get("client") ?? ALL}
          onValueChange={(v) => update({ client: v === ALL ? null : v })}
        />
      </Box>
    </Flex>
  )
}
