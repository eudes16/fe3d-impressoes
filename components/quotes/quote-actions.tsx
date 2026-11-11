"use client"

import { useTransition } from "react"
import { useRouter } from "next/navigation"
import { Button, HStack, Separator } from "@chakra-ui/react"
import { Bookmark, BookmarkX, Copy, FileText } from "lucide-react"

import { cloneQuote, deleteQuote, setQuoteTemplate } from "@/actions/quotes"
import { toast } from "@/components/chakra/toaster"
import { ConfirmDeleteButton } from "@/components/chakra/confirm-delete-button"
import { QuoteStatusButtons } from "@/components/quotes/quote-status-control"
import type { QuoteStatus } from "@/lib/quote-status"

export function QuoteActions({
  quoteId,
  status,
  isTemplate,
}: {
  quoteId: string
  status: QuoteStatus
  isTemplate: boolean
}) {
  const router = useRouter()
  const [cloning, startClone] = useTransition()
  const [togglingTemplate, startTemplate] = useTransition()

  function handleClone() {
    startClone(async () => {
      const result = await cloneQuote(quoteId)
      if (result.error) {
        toast.error(result.error)
        return
      }
      toast.success("Projeto duplicado.")
      router.push(`/projects/${result.id}`)
    })
  }

  function handleToggleTemplate() {
    startTemplate(async () => {
      const result = await setQuoteTemplate(quoteId, !isTemplate)
      if (result.error) {
        toast.error(result.error)
        return
      }
      toast.success(isTemplate ? "Modelo removido." : "Marcado como modelo.")
      router.refresh()
    })
  }

  return (
    <HStack gap="2" wrap="wrap">
      <QuoteStatusButtons quoteId={quoteId} status={status} />
      <Separator orientation="vertical" h="6" mx="1" />
      <Button variant="outline" size="sm" loading={cloning} onClick={handleClone}>
        <Copy />
        Clonar
      </Button>
      <Button
        variant="outline"
        size="sm"
        loading={togglingTemplate}
        onClick={handleToggleTemplate}
      >
        {isTemplate ? <BookmarkX /> : <Bookmark />}
        {isTemplate ? "Remover modelo" : "Marcar como modelo"}
      </Button>
      <Button variant="outline" size="sm" asChild>
        <a
          href={`/api/quotes/${quoteId}/pdf`}
          target="_blank"
          rel="noreferrer"
        >
          <FileText />
          PDF produção
        </a>
      </Button>
      <ConfirmDeleteButton
        itemLabel="projeto"
        onDelete={async () => {
          await deleteQuote(quoteId)
          router.push("/projects")
        }}
      />
    </HStack>
  )
}
