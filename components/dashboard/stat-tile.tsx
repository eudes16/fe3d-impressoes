import { TrendingDown, TrendingUp } from "lucide-react"
import { Box, Card, Center, HStack, Text } from "@chakra-ui/react"

export function StatTile({
  icon,
  label,
  value,
  valueColor,
  footer,
}: {
  icon: React.ReactNode
  label: string
  value: React.ReactNode
  valueColor?: string
  footer?: React.ReactNode
}) {
  return (
    <Card.Root>
      <Card.Body py="5" px="5">
        <HStack gap="4">
          <Center
            boxSize="14"
            flexShrink="0"
            rounded="full"
            bg="bg.muted"
            color="brand.fg"
          >
            {icon}
          </Center>
          <Box minW="0">
            <Text textStyle="sm" color="fg.muted" truncate>
              {label}
            </Text>
            <Text textStyle="2xl" fontWeight="bold" lineHeight="short" color={valueColor}>
              {value}
            </Text>
            {footer}
          </Box>
        </HStack>
      </Card.Body>
    </Card.Root>
  )
}

export function Delta({ current, previous }: { current: number; previous: number }) {
  if (previous <= 0) return null
  const pct = ((current - previous) / previous) * 100
  const up = pct >= 0
  return (
    <HStack gap="1" textStyle="xs" mt="0.5">
      <Box color={up ? "fg.success" : "fg.error"} display="flex">
        {up ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
      </Box>
      <Text fontWeight="semibold" color={up ? "fg.success" : "fg.error"}>
        {up ? "+" : ""}
        {pct.toFixed(0)}%
      </Text>
      <Text color="fg.muted">vs. mês anterior</Text>
    </HStack>
  )
}
