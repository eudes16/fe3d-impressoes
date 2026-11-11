"use client"

import { useTransition } from "react"
import { IconButton } from "@chakra-ui/react"
import { Copy } from "lucide-react"
import { toast } from "@/components/chakra/toaster"

export function CloneButton({
  onClone,
  itemLabel,
}: {
  onClone: () => Promise<void>
  itemLabel: string
}) {
  const [pending, startTransition] = useTransition()

  function handleClone() {
    startTransition(async () => {
      try {
        await onClone()
        toast.success(`${itemLabel} duplicado.`)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Erro ao duplicar.")
      }
    })
  }

  return (
    <IconButton
      variant="ghost"
      size="sm"
      aria-label={`Duplicar ${itemLabel}`}
      loading={pending}
      onClick={handleClone}
    >
      <Copy />
    </IconButton>
  )
}
