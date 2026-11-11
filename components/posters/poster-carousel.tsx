"use client"

import { Badge, Box, Carousel, IconButton, Image, Stack, Text } from "@chakra-ui/react"
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react"

export type CarouselPoster = {
  id: string
  title: string
  description: string | null
  imageUrl: string
  linkUrl: string | null
  featured: boolean
}

/** Carrossel da vitrine pública: autoplay em loop, arraste e setas. */
export function PosterCarousel({ items }: { items: CarouselPoster[] }) {
  return (
    <Carousel.Root
      slideCount={items.length}
      autoplay={{ delay: 6000 }}
      loop
      allowMouseDrag
      spacing="16px"
      colorPalette="brand"
      gap="5"
    >
      <Carousel.ItemGroup rounded="2xl" overflow="hidden" shadow="lg">
        {items.map((p, index) => {
          const slide = (
            <Box position="relative" aspectRatio={{ base: 4 / 5, md: 16 / 9 }} bg="bg.muted">
              <Image
                src={p.imageUrl}
                alt={p.title}
                position="absolute"
                inset="0"
                w="full"
                h="full"
                objectFit="cover"
                draggable={false}
                loading={index === 0 ? "eager" : "lazy"}
              />
              <Stack
                position="absolute"
                insetX="0"
                bottom="0"
                gap="1"
                px={{ base: "5", md: "8" }}
                pt="20"
                pb={{ base: "5", md: "7" }}
                color="white"
                bgGradient="to-t"
                gradientFrom="blackAlpha.800"
                gradientTo="transparent"
              >
                {p.featured ? (
                  <Badge alignSelf="start" colorPalette="yellow" variant="solid">
                    Destaque
                  </Badge>
                ) : null}
                <Text textStyle={{ base: "xl", md: "3xl" }} fontWeight="bold" lineClamp={2}>
                  {p.title}
                </Text>
                {p.description ? (
                  <Text textStyle={{ base: "sm", md: "md" }} opacity={0.9} lineClamp={2} maxW="3xl">
                    {p.description}
                  </Text>
                ) : null}
              </Stack>
            </Box>
          )
          return (
            <Carousel.Item key={p.id} index={index}>
              {p.linkUrl ? (
                <a href={p.linkUrl} target="_blank" rel="noopener noreferrer" aria-label={p.title}>
                  {slide}
                </a>
              ) : (
                slide
              )}
            </Carousel.Item>
          )
        })}
      </Carousel.ItemGroup>

      {items.length > 1 ? (
        <Carousel.Control justifyContent="center" gap="4">
          <Carousel.PrevTrigger asChild>
            <IconButton size="sm" variant="ghost" aria-label="Anterior">
              <ChevronLeft />
            </IconButton>
          </Carousel.PrevTrigger>
          <Carousel.Indicators />
          <Carousel.NextTrigger asChild>
            <IconButton size="sm" variant="ghost" aria-label="Próximo">
              <ChevronRight />
            </IconButton>
          </Carousel.NextTrigger>
          <Carousel.AutoplayTrigger asChild>
            <IconButton size="sm" variant="ghost" aria-label="Pausar ou retomar">
              <Carousel.AutoplayIndicator play={<Play />} paused={<Pause />} />
            </IconButton>
          </Carousel.AutoplayTrigger>
        </Carousel.Control>
      ) : null}
    </Carousel.Root>
  )
}
