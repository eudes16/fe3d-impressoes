import type { Metadata } from "next"
import { and, asc, desc, eq, gte, isNull, lte, or } from "drizzle-orm"
import { Box, Container, Flex, Heading, Stack, Text } from "@chakra-ui/react"
import { db } from "@/db"
import { posters } from "@/db/schema"
import { posterImageUrl } from "@/lib/posters"
import { PosterCarousel } from "@/components/posters/poster-carousel"

export const metadata: Metadata = {
  title: "Vitrine | F&E 3D",
  description: "Conheça os produtos impressos em 3D pela F&E 3D.",
}

// Os períodos de exibição dependem da hora atual — sempre renderiza na hora.
export const dynamic = "force-dynamic"

export default async function VitrinePage() {
  const now = new Date()
  const rows = await db
    .select()
    .from(posters)
    .where(
      and(
        eq(posters.active, true),
        or(isNull(posters.startsAt), lte(posters.startsAt, now)),
        or(isNull(posters.endsAt), gte(posters.endsAt, now))
      )
    )
    .orderBy(desc(posters.featured), asc(posters.sortOrder), asc(posters.createdAt))

  const items = rows.map((p) => ({
    id: p.id,
    title: p.title,
    description: p.description,
    imageUrl: posterImageUrl(p.imagePath),
    linkUrl: p.linkUrl,
    featured: p.featured,
  }))

  return (
    <Box minH="100vh" bg="bg">
      <Container maxW="6xl" py={{ base: "6", md: "10" }}>
        <Stack gap={{ base: "6", md: "8" }}>
          <Flex align="center" gap="4">
            {/* eslint-disable-next-line @next/next/no-img-element -- SVG estático, sem otimização de raster necessária */}
            <img src="/logo.svg" alt="F&E 3D" style={{ width: "4rem", height: "4rem" }} />
            <Box>
              <Heading size={{ base: "xl", md: "2xl" }}>F&amp;E 3D</Heading>
              <Text color="fg.muted">Produtos impressos em 3D sob medida</Text>
            </Box>
          </Flex>

          {items.length === 0 ? (
            <Text textAlign="center" color="fg.muted" py="20">
              Em breve, novidades por aqui.
            </Text>
          ) : (
            <PosterCarousel items={items} />
          )}
        </Stack>
      </Container>
    </Box>
  )
}
