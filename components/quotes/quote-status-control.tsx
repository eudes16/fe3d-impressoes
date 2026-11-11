"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import {
  Badge,
  Button,
  CloseButton,
  Dialog,
  HStack,
  IconButton,
  Menu,
  Portal,
  Stack,
  Text,
} from "@chakra-ui/react"
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  Bookmark,
  BookmarkX,
  CircleCheck,
  Copy,
  EllipsisVertical,
  PencilLine,
} from "lucide-react"

import { changeQuoteStatus, cloneQuote, setQuoteTemplate } from "@/actions/quotes"
import { toast } from "@/components/chakra/toaster"
import {
  STATUS_TRANSITIONS,
  transitionDescription,
  transitionLabel,
  type QuoteStatus,
} from "@/lib/quote-status"
import { quoteStatusLabels, quoteStatusPalette } from "@/lib/validation/quote"

function TransitionIcon({ from, to }: { from: QuoteStatus; to: QuoteStatus }) {
  if (to === "archived") return <Archive size={14} />
  if (from === "archived") return <ArchiveRestore size={14} />
  if (to === "ready") return <CircleCheck size={14} />
  return <PencilLine size={14} />
}

/** Confirmação de mudança de status. */
function StatusChangeDialog({
  quoteId,
  from,
  to,
  onClose,
}: {
  quoteId: string
  from: QuoteStatus
  to: QuoteStatus | null
  onClose: () => void
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()

  function confirm() {
    if (!to) return
    startTransition(async () => {
      const result = await changeQuoteStatus(quoteId, to)
      if (result.error) {
        toast.error(result.error)
        return
      }
      toast.success(`Projeto em "${quoteStatusLabels[to]}".`)
      onClose()
      router.refresh()
    })
  }

  return (
    <Dialog.Root
      role="alertdialog"
      open={to !== null}
      onOpenChange={(e) => {
        if (!e.open && !pending) onClose()
      }}
      placement="center"
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            {to ? (
              <>
                <Dialog.Header>
                  <Dialog.Title>{transitionLabel(from, to)}?</Dialog.Title>
                </Dialog.Header>
                <Dialog.Body>
                  <Stack gap="4">
                    <HStack gap="2" textStyle="sm">
                      <Badge colorPalette={quoteStatusPalette[from]} variant="subtle">
                        {quoteStatusLabels[from]}
                      </Badge>
                      <ArrowRight size={14} />
                      <Badge colorPalette={quoteStatusPalette[to]} variant="subtle">
                        {quoteStatusLabels[to]}
                      </Badge>
                    </HStack>
                    <Text color="fg.muted" textStyle="sm">
                      {transitionDescription(from, to)}
                    </Text>
                  </Stack>
                </Dialog.Body>
                <Dialog.Footer>
                  <Button variant="outline" onClick={onClose} disabled={pending}>
                    Cancelar
                  </Button>
                  <Button loading={pending} onClick={confirm}>
                    Confirmar
                  </Button>
                </Dialog.Footer>
              </>
            ) : null}
            <Dialog.CloseTrigger asChild>
              <CloseButton size="sm" disabled={pending} />
            </Dialog.CloseTrigger>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  )
}

/** Botões de status — tela de detalhes do projeto. */
export function QuoteStatusButtons({ quoteId, status }: { quoteId: string; status: QuoteStatus }) {
  const [target, setTarget] = useState<QuoteStatus | null>(null)
  // "Pronto" é a ação principal; as demais ficam como outline.
  const allowed = STATUS_TRANSITIONS[status]
  const options = [...allowed.filter((s) => s !== "ready"), ...allowed.filter((s) => s === "ready")]

  return (
    <>
      {options.map((to) => (
        <Button
          key={to}
          size="sm"
          variant={to === "ready" ? "solid" : "outline"}
          onClick={() => setTarget(to)}
        >
          <TransitionIcon from={status} to={to} />
          {transitionLabel(status, to)}
        </Button>
      ))}
      <StatusChangeDialog quoteId={quoteId} from={status} to={target} onClose={() => setTarget(null)} />
    </>
  )
}

/** Menu "⋮" com as transições permitidas — linha da listagem. */
export function QuoteStatusMenu({
  quoteId,
  status,
  isTemplate,
}: {
  quoteId: string
  status: QuoteStatus
  isTemplate: boolean
}) {
  const router = useRouter()
  const [target, setTarget] = useState<QuoteStatus | null>(null)
  const [, startClone] = useTransition()
  const [, startTemplate] = useTransition()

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
    <>
      <Menu.Root positioning={{ placement: "bottom-end" }}>
        <Menu.Trigger asChild>
          <IconButton variant="ghost" size="sm" aria-label="Mais ações">
            <EllipsisVertical />
          </IconButton>
        </Menu.Trigger>
        <Portal>
          <Menu.Positioner>
            <Menu.Content minW="52">
              {STATUS_TRANSITIONS[status].map((to) => (
                <Menu.Item key={to} value={to} onSelect={() => setTarget(to)}>
                  <TransitionIcon from={status} to={to} />
                  {transitionLabel(status, to)}
                </Menu.Item>
              ))}
              <Menu.Separator />
              <Menu.Item value="clone" onSelect={handleClone}>
                <Copy size={14} />
                Clonar
              </Menu.Item>
              <Menu.Item value="template" onSelect={handleToggleTemplate}>
                {isTemplate ? <BookmarkX size={14} /> : <Bookmark size={14} />}
                {isTemplate ? "Remover modelo" : "Marcar como modelo"}
              </Menu.Item>
            </Menu.Content>
          </Menu.Positioner>
        </Portal>
      </Menu.Root>
      <StatusChangeDialog quoteId={quoteId} from={status} to={target} onClose={() => setTarget(null)} />
    </>
  )
}
