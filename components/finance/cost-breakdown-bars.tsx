import { Box, Flex, Stack, Text } from "@chakra-ui/react"
import { formatBRL } from "@/lib/format"

export type CostBreakdownItem = { label: string; value: number; color: string }

/** Barras horizontais proporcionais ao maior valor — mesma linguagem visual do painel. */
export function CostBreakdownBars({ items }: { items: CostBreakdownItem[] }) {
  const max = Math.max(1, ...items.map((i) => i.value))
  const total = items.reduce((s, i) => s + i.value, 0)

  return (
    <Stack gap="4">
      {items.map((item) => (
        <Flex key={item.label} align="center" gap="3">
          <Text textStyle="sm" color="fg.muted" w="36" flexShrink="0" truncate>
            {item.label}
          </Text>
          <Flex flex="1" align="center" gap="2">
            <Box
              h="3"
              roundedEnd="4px"
              minW={item.value > 0 ? "1" : "0"}
              style={{
                width: `${(item.value / max) * 100}%`,
                backgroundColor: item.color,
              }}
            />
            <Text textStyle="sm" fontWeight="semibold" flexShrink="0">
              {formatBRL(item.value)}
            </Text>
            {total > 0 ? (
              <Text textStyle="xs" color="fg.muted" flexShrink="0">
                ({((item.value / total) * 100).toFixed(0)}%)
              </Text>
            ) : null}
          </Flex>
        </Flex>
      ))}
    </Stack>
  )
}
