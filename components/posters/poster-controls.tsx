"use client"

import { useTransition } from "react"
import { HStack, IconButton, Switch } from "@chakra-ui/react"
import { ArrowDown, ArrowUp, Star } from "lucide-react"

import { movePoster, setPosterActive, setPosterFeatured } from "@/actions/posters"
import { toast } from "@/components/chakra/toaster"

/** Ações rápidas do card: ativar/desativar, destacar e mover na fila. */
export function PosterControls({
  id,
  active,
  featured,
  isFirst,
  isLast,
}: {
  id: string
  active: boolean
  featured: boolean
  isFirst: boolean
  isLast: boolean
}) {
  const [pending, startTransition] = useTransition()

  function run(action: () => Promise<void>, success?: string) {
    startTransition(async () => {
      try {
        await action()
        if (success) toast.success(success)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Erro ao atualizar o poster.")
      }
    })
  }

  return (
    <HStack gap="1">
      <Switch.Root
        size="sm"
        checked={active}
        disabled={pending}
        onCheckedChange={(e) =>
          run(() => setPosterActive(id, e.checked), e.checked ? "Poster ativado." : "Poster desativado.")
        }
        me="2"
      >
        <Switch.HiddenInput />
        <Switch.Control />
        <Switch.Label>Ativo</Switch.Label>
      </Switch.Root>
      <IconButton
        variant="ghost"
        size="sm"
        colorPalette={featured ? "yellow" : "gray"}
        aria-label={featured ? "Remover destaque" : "Destacar"}
        title={featured ? "Remover destaque" : "Destacar"}
        disabled={pending}
        onClick={() => run(() => setPosterFeatured(id, !featured))}
      >
        <Star fill={featured ? "currentColor" : "none"} />
      </IconButton>
      <IconButton
        variant="ghost"
        size="sm"
        aria-label="Mover para antes"
        title="Mover para antes"
        disabled={pending || isFirst}
        onClick={() => run(() => movePoster(id, "up"))}
      >
        <ArrowUp />
      </IconButton>
      <IconButton
        variant="ghost"
        size="sm"
        aria-label="Mover para depois"
        title="Mover para depois"
        disabled={pending || isLast}
        onClick={() => run(() => movePoster(id, "down"))}
      >
        <ArrowDown />
      </IconButton>
    </HStack>
  )
}
