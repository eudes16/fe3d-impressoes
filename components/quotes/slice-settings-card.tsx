import { Box, Card, Heading, SimpleGrid, Stack, Text } from "@chakra-ui/react"
import type { SliceSummaryRow } from "@/lib/slice-settings"

/** Resumo das configurações de fatiamento dos pratos importados. */
export function SliceSettingsCard({ rows }: { rows: SliceSummaryRow[] }) {
  return (
    <Card.Root>
      <Card.Header>
        <Heading as="h3" textStyle="md" fontWeight="bold">
          Fatiamento
        </Heading>
      </Card.Header>
      <Card.Body>
        {rows.length === 0 ? (
          <Text textStyle="sm" color="fg.muted">
            Sem configurações salvas — reimporte o arquivo do fatiador para ver o resumo.
          </Text>
        ) : (
          <SimpleGrid columns={{ base: 1, sm: 2, xl: 3 }} gap="4">
            {rows.map((row) => (
              <Box key={row.label} minW="0">
                <Text textStyle="xs" color="fg.muted">
                  {row.label}
                </Text>
                {row.value !== null ? (
                  <Text textStyle="sm" fontWeight="medium" wordBreak="break-word">
                    {row.value}
                  </Text>
                ) : (
                  <Stack gap="0.5">
                    {row.perPlate!.map((p, i) => (
                      <Text key={i} textStyle="sm" wordBreak="break-word">
                        <Text as="span" color="fg.muted">
                          {p.plate}:{" "}
                        </Text>
                        <Text as="span" fontWeight="medium">
                          {p.value}
                        </Text>
                      </Text>
                    ))}
                  </Stack>
                )}
              </Box>
            ))}
          </SimpleGrid>
        )}
      </Card.Body>
    </Card.Root>
  )
}
