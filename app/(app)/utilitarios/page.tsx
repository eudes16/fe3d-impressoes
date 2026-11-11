import NextLink from "next/link"
import { Card, HStack, Icon, LinkBox, LinkOverlay, SimpleGrid, Text } from "@chakra-ui/react"
import { UTILITIES } from "@/components/nav-items"

export default function UtilitiesPage() {
  return (
    <SimpleGrid columns={{ base: 1, md: 2, xl: 3 }} gap="6">
      {UTILITIES.map((tool) => (
        <LinkBox key={tool.href} asChild>
          <Card.Root _hover={{ borderColor: "border.emphasized" }} transition="border-color 0.15s">
            <Card.Body>
              <HStack gap="3" mb="2">
                <Icon boxSize="5" color="colorPalette.fg" colorPalette="brand">
                  <tool.icon />
                </Icon>
                <LinkOverlay asChild>
                  <NextLink href={tool.href}>
                    <Text fontWeight="semibold">{tool.label}</Text>
                  </NextLink>
                </LinkOverlay>
              </HStack>
              <Text textStyle="sm" color="fg.muted">
                {tool.description}
              </Text>
            </Card.Body>
          </Card.Root>
        </LinkBox>
      ))}
    </SimpleGrid>
  )
}
