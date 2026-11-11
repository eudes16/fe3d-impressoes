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
  Textarea,
} from "@chakra-ui/react"
import { ArrowLeft, ArrowRight, Ban, EllipsisVertical, RotateCcw } from "lucide-react"

import { changeOrderStatus } from "@/actions/orders"
import { toast } from "@/components/chakra/toaster"
import { FormField } from "@/components/chakra/entity-form-dialog"
import {
  CANCELLATION_REASON_MIN,
  ORDER_TRANSITIONS,
  nextOrderStatus,
  orderTransitionDescription,
  orderTransitionLabel,
  previousOrderStatus,
} from "@/lib/order-status"
import { orderStatusLabels, orderStatusPalette, type OrderStatus } from "@/lib/validation/order"

function StatusChangeDialog({
  orderId,
  from,
  to,
  onClose,
}: {
  orderId: string
  from: OrderStatus
  to: OrderStatus | null
  onClose: () => void
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [reason, setReason] = useState("")
  const [reasonError, setReasonError] = useState<string | null>(null)
  const cancelling = to === "cancelled"

  function close() {
    setReason("")
    setReasonError(null)
    onClose()
  }

  function confirm() {
    if (!to) return
    if (cancelling && reason.trim().length < CANCELLATION_REASON_MIN) {
      setReasonError("Informe o motivo do cancelamento.")
      return
    }
    startTransition(async () => {
      const result = await changeOrderStatus(orderId, to, cancelling ? reason : undefined)
      if (result.error) {
        toast.error(result.error)
        return
      }
      result.warnings?.forEach((w) => toast.warning(w))
      toast.success(`Pedido em "${orderStatusLabels[to]}".`)
      close()
      router.refresh()
    })
  }

  return (
    <Dialog.Root
      role="alertdialog"
      open={to !== null}
      onOpenChange={(e) => {
        if (!e.open && !pending) close()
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
                  <Dialog.Title>{orderTransitionLabel(from, to)}?</Dialog.Title>
                </Dialog.Header>
                <Dialog.Body>
                  <Stack gap="4">
                    <HStack gap="2" textStyle="sm">
                      <Badge colorPalette={orderStatusPalette[from]} variant="subtle">
                        {orderStatusLabels[from]}
                      </Badge>
                      <ArrowRight size={14} />
                      <Badge colorPalette={orderStatusPalette[to]} variant="subtle">
                        {orderStatusLabels[to]}
                      </Badge>
                    </HStack>
                    <Text color="fg.muted" textStyle="sm">
                      {orderTransitionDescription(from, to)}
                    </Text>
                    {cancelling ? (
                      <FormField label="Motivo do cancelamento" required errorText={reasonError}>
                        <Textarea
                          value={reason}
                          onChange={(e) => {
                            setReason(e.target.value)
                            if (reasonError) setReasonError(null)
                          }}
                          placeholder="Ex.: cliente desistiu"
                          autoFocus
                        />
                      </FormField>
                    ) : null}
                  </Stack>
                </Dialog.Body>
                <Dialog.Footer>
                  <Button variant="outline" onClick={close} disabled={pending}>
                    Voltar
                  </Button>
                  <Button
                    colorPalette={cancelling ? "red" : undefined}
                    loading={pending}
                    onClick={confirm}
                  >
                    {cancelling ? "Cancelar pedido" : "Confirmar"}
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

function useTransitions(status: OrderStatus) {
  const prev = previousOrderStatus(status)
  const next = nextOrderStatus(status)
  const canCancel = ORDER_TRANSITIONS[status].includes("cancelled")
  const reopen = status === "cancelled" ? ("requested" as const) : null
  return { prev, next, canCancel, reopen }
}

/** Botões Voltar / Cancelar / Avançar — tela do pedido. */
export function OrderStatusButtons({ orderId, status }: { orderId: string; status: OrderStatus }) {
  const [target, setTarget] = useState<OrderStatus | null>(null)
  const { prev, next, canCancel, reopen } = useTransitions(status)

  return (
    <>
      {prev ? (
        <Button variant="outline" size="sm" onClick={() => setTarget(prev)}>
          <ArrowLeft />
          {orderTransitionLabel(status, prev)}
        </Button>
      ) : null}
      {canCancel ? (
        <Button variant="outline" size="sm" colorPalette="red" onClick={() => setTarget("cancelled")}>
          <Ban />
          Cancelar
        </Button>
      ) : null}
      {reopen ? (
        <Button size="sm" onClick={() => setTarget(reopen)}>
          <RotateCcw />
          Reabrir pedido
        </Button>
      ) : null}
      {next ? (
        <Button size="sm" onClick={() => setTarget(next)}>
          {orderTransitionLabel(status, next)}
          <ArrowRight />
        </Button>
      ) : null}
      <StatusChangeDialog orderId={orderId} from={status} to={target} onClose={() => setTarget(null)} />
    </>
  )
}

/** Menu "⋮" com as transições permitidas — linha da listagem. */
export function OrderStatusMenu({ orderId, status }: { orderId: string; status: OrderStatus }) {
  const [target, setTarget] = useState<OrderStatus | null>(null)
  const { prev, next, canCancel, reopen } = useTransitions(status)
  const options = [next, reopen, prev].filter((s): s is OrderStatus => s !== null)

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
              {options.map((to) => (
                <Menu.Item key={to} value={to} onSelect={() => setTarget(to)}>
                  {to === prev ? <ArrowLeft size={14} /> : to === reopen ? <RotateCcw size={14} /> : <ArrowRight size={14} />}
                  {orderTransitionLabel(status, to)}
                </Menu.Item>
              ))}
              {canCancel ? (
                <Menu.Item value="cancelled" color="fg.error" onSelect={() => setTarget("cancelled")}>
                  <Ban size={14} />
                  Cancelar pedido
                </Menu.Item>
              ) : null}
            </Menu.Content>
          </Menu.Positioner>
        </Portal>
      </Menu.Root>
      <StatusChangeDialog orderId={orderId} from={status} to={target} onClose={() => setTarget(null)} />
    </>
  )
}
