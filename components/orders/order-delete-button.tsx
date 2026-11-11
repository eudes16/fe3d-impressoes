"use client"

import { useRouter } from "next/navigation"
import { deleteOrder } from "@/actions/orders"
import { ConfirmDeleteButton } from "@/components/chakra/confirm-delete-button"

export function OrderDeleteButton({ orderId }: { orderId: string }) {
  const router = useRouter()
  return (
    <ConfirmDeleteButton
      itemLabel="pedido"
      onDelete={async () => {
        await deleteOrder(orderId)
        router.push("/orders")
      }}
    />
  )
}
