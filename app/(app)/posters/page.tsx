import Link from "next/link"
import { and, asc, eq, ilike, type SQL } from "drizzle-orm"
import { ExternalLink } from "lucide-react"
import { Badge, Box, Button, Card, Flex, HStack, Image, SimpleGrid, Stack, Text } from "@chakra-ui/react"
import { db } from "@/db"
import { posters } from "@/db/schema"
import { deletePoster } from "@/actions/posters"
import { PosterFormDialog } from "@/components/posters/poster-form-dialog"
import { PosterControls } from "@/components/posters/poster-controls"
import { ConfirmDeleteButton } from "@/components/chakra/confirm-delete-button"
import { DataCard } from "@/components/chakra/data-card"
import { ListToolbar } from "@/components/list/list-toolbar"
import { likePattern, parseList, type SearchParams } from "@/lib/list-params"
import { isPosterLive, posterImageUrl } from "@/lib/posters"

type Poster = typeof posters.$inferSelect

const formatDate = (d: Date) => d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })

function statusBadge(p: Poster, now: Date) {
  if (!p.active) return <Badge variant="subtle">Inativo</Badge>
  if (p.startsAt && p.startsAt > now) return <Badge colorPalette="blue" variant="subtle">Agendado</Badge>
  if (p.endsAt && p.endsAt < now) return <Badge colorPalette="orange" variant="subtle">Expirado</Badge>
  return <Badge colorPalette="green" variant="subtle">No ar</Badge>
}

function periodLabel(p: Poster) {
  if (p.startsAt && p.endsAt) return `${formatDate(p.startsAt)} a ${formatDate(p.endsAt)}`
  if (p.startsAt) return `A partir de ${formatDate(p.startsAt)}`
  if (p.endsAt) return `Até ${formatDate(p.endsAt)}`
  return null
}

export default async function PostersPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  const state = parseList(await searchParams, {
    sorts: ["order"],
    defaultSort: "order",
    defaultDir: "asc",
    filters: ["status"],
  })

  const conditions: SQL[] = []
  if (state.q) conditions.push(ilike(posters.title, likePattern(state.q)))
  if (state.filters.status === "active") conditions.push(eq(posters.active, true))
  if (state.filters.status === "inactive") conditions.push(eq(posters.active, false))
  if (state.filters.status === "featured") conditions.push(eq(posters.featured, true))
  const where = conditions.length ? and(...conditions) : undefined

  // Sem paginação: a ordem é gerenciada aqui, então a fila inteira fica visível.
  const [rows, all] = await Promise.all([
    db.select().from(posters).where(where).orderBy(asc(posters.sortOrder), asc(posters.createdAt)),
    db
      .select({ id: posters.id, active: posters.active, startsAt: posters.startsAt, endsAt: posters.endsAt })
      .from(posters)
      .orderBy(asc(posters.sortOrder), asc(posters.createdAt)),
  ])
  const now = new Date()
  const liveCount = all.filter((p) => isPosterLive(p, now)).length
  const firstId = all[0]?.id
  const lastId = all.at(-1)?.id

  return (
    <DataCard
      title="Posters"
      description={`Divulgação dos produtos na vitrine pública — ${liveCount} de ${all.length} no ar.`}
      actions={
        <HStack gap="2">
          <Button asChild variant="outline" size="sm">
            <Link href="/vitrine" target="_blank">
              <ExternalLink />
              Ver vitrine
            </Link>
          </Button>
          <PosterFormDialog />
        </HStack>
      }
    >
      <Stack gap="4">
        <ListToolbar
          searchPlaceholder="Buscar por título..."
          filters={[
            {
              key: "status",
              label: "Todos os posters",
              options: [
                { value: "active", label: "Ativos" },
                { value: "inactive", label: "Inativos" },
                { value: "featured", label: "Destaques" },
              ],
            },
          ]}
        />

        {rows.length === 0 ? (
          <Text textAlign="center" color="fg.muted" py="10">
            {where ? "Nenhum poster encontrado com esses filtros." : "Nenhum poster cadastrado."}
          </Text>
        ) : (
          <SimpleGrid columns={{ base: 1, md: 2, "2xl": 3 }} gap="4">
            {rows.map((p) => (
              <Card.Root key={p.id} overflow="hidden" variant="outline" opacity={p.active ? 1 : 0.65}>
                <Box position="relative">
                  <Image
                    src={posterImageUrl(p.imagePath)}
                    alt={p.title}
                    w="full"
                    aspectRatio={16 / 9}
                    objectFit="cover"
                    bg="bg.muted"
                  />
                  <HStack position="absolute" top="2" left="2" gap="1.5">
                    {statusBadge(p, now)}
                    {p.featured ? (
                      <Badge colorPalette="yellow" variant="solid">Destaque</Badge>
                    ) : null}
                  </HStack>
                </Box>
                <Card.Body gap="1" p="4">
                  <Text fontWeight="semibold" lineClamp={1}>{p.title}</Text>
                  {p.description ? (
                    <Text textStyle="sm" color="fg.muted" lineClamp={2}>{p.description}</Text>
                  ) : null}
                  {periodLabel(p) ? (
                    <Text textStyle="xs" color="fg.muted">{periodLabel(p)}</Text>
                  ) : null}
                </Card.Body>
                <Card.Footer p="3" pt="0">
                  <Flex w="full" justify="space-between" align="center" wrap="wrap" gap="2">
                    <PosterControls
                      id={p.id}
                      active={p.active}
                      featured={p.featured}
                      isFirst={p.id === firstId}
                      isLast={p.id === lastId}
                    />
                    <HStack gap="1">
                      <PosterFormDialog poster={p} />
                      <ConfirmDeleteButton itemLabel={p.title} onDelete={deletePoster.bind(null, p.id)} />
                    </HStack>
                  </Flex>
                </Card.Footer>
              </Card.Root>
            ))}
          </SimpleGrid>
        )}
      </Stack>
    </DataCard>
  )
}
