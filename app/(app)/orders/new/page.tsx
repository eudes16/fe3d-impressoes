import { asc } from "drizzle-orm"
import { Stack } from "@chakra-ui/react"
import { db } from "@/db"
import { clients } from "@/db/schema"
import { OrderForm } from "@/components/orders/order-form"
import { todayInSaoPaulo } from "@/lib/validation/order"

export default async function NewOrderPage() {
  const clientRows = await db
    .select({ id: clients.id, name: clients.name })
    .from(clients)
    .orderBy(asc(clients.name))

  return (
    <Stack gap="4" maxW="4xl">
      <OrderForm
        clients={clientRows}
        defaultValues={{
          title: "",
          clientId: null,
          priority: "medium",
          orderDate: todayInSaoPaulo(),
          dueDate: "",
          discount: 0,
          notes: "",
        }}
      />
    </Stack>
  )
}
