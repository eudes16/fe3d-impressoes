import { Box, Card, Flex, HStack, Text } from "@chakra-ui/react"
import { Check } from "lucide-react"

import { ORDER_FLOW } from "@/lib/order-status"
import { orderStatusLabels, type OrderStatus } from "@/lib/validation/order"

/** Esteira do pedido: passos concluídos, atual e futuros. */
export function OrderPipeline({ status }: { status: OrderStatus }) {
  const current = ORDER_FLOW.indexOf(status)
  const cancelled = status === "cancelled"

  return (
    <Card.Root>
      <Card.Body py="4" overflowX="auto">
        <Flex align="center" gap="2" minW="max-content" opacity={cancelled ? 0.5 : 1}>
          {ORDER_FLOW.map((step, i) => {
            const done = !cancelled && i < current
            const active = !cancelled && i === current
            return (
              <HStack key={step} gap="2" flex={i < ORDER_FLOW.length - 1 ? "1" : undefined}>
                <HStack gap="2" flexShrink="0">
                  <Flex
                    boxSize="7"
                    rounded="full"
                    align="center"
                    justify="center"
                    textStyle="xs"
                    fontWeight="bold"
                    bg={done || active ? "brand.solid" : "bg.muted"}
                    color={done || active ? "brand.contrast" : "fg.muted"}
                    outline={active ? "3px solid" : undefined}
                    outlineColor={active ? "brand.subtle" : undefined}
                  >
                    {done ? <Check size={14} /> : i + 1}
                  </Flex>
                  <Text
                    textStyle="sm"
                    fontWeight={active ? "bold" : "medium"}
                    color={done || active ? "fg" : "fg.muted"}
                  >
                    {orderStatusLabels[step]}
                  </Text>
                </HStack>
                {i < ORDER_FLOW.length - 1 ? (
                  <Box flex="1" minW="6" h="2px" bg={done ? "brand.solid" : "border"} />
                ) : null}
              </HStack>
            )
          })}
        </Flex>
      </Card.Body>
    </Card.Root>
  )
}
