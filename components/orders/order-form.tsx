"use client"

import { useTransition } from "react"
import { useRouter } from "next/navigation"
import { Controller, useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { Button, Card, Flex, Input, SimpleGrid, Textarea } from "@chakra-ui/react"

import { saveOrder } from "@/actions/orders"
import { toast } from "@/components/chakra/toaster"
import { FormField } from "@/components/chakra/entity-form-dialog"
import { ClientPicker, type ClientOption } from "@/components/orders/client-picker"
import { SimpleSelect } from "@/components/chakra/simple-select"
import {
  orderFormSchema,
  orderPriorityLabels,
  orderPriorityValues,
  type OrderFormValues,
  type OrderPriority,
} from "@/lib/validation/order"

const PRIORITY_ITEMS = orderPriorityValues.map((p) => ({ value: p, label: orderPriorityLabels[p] }))

/** Dados do pedido — usado para criar (sem orderId) e editar. */
export function OrderForm({
  orderId,
  defaultValues,
  clients,
}: {
  orderId?: string
  defaultValues: OrderFormValues
  clients: ClientOption[]
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const form = useForm<OrderFormValues>({
    resolver: zodResolver(orderFormSchema),
    defaultValues,
  })
  const errors = form.formState.errors

  function onSubmit(data: OrderFormValues) {
    startTransition(async () => {
      const result = await saveOrder(orderId ?? null, data)
      if (result.error) {
        toast.error(result.error)
        return
      }
      toast.success(orderId ? "Pedido atualizado." : "Pedido criado.")
      if (orderId) {
        form.reset(data)
        router.refresh()
      } else {
        router.push(`/orders/${result.id}`)
      }
    })
  }

  return (
    <Card.Root as="form" onSubmit={form.handleSubmit(onSubmit)}>
      <Card.Header>
        <Card.Title>Dados do pedido</Card.Title>
      </Card.Header>
      <Card.Body gap="4">
        <FormField label="Título" required errorText={errors.title?.message}>
          <Input {...form.register("title")} placeholder="Ex.: Lembrancinhas casamento Ana" />
        </FormField>

        <SimpleGrid columns={{ base: 1, md: 2, xl: 3 }} gap="4">
          <FormField label="Cliente">
            <Controller
              control={form.control}
              name="clientId"
              render={({ field }) => (
                <ClientPicker clients={clients} value={field.value} onChange={field.onChange} />
              )}
            />
          </FormField>
          <FormField label="Prioridade">
            <Controller
              control={form.control}
              name="priority"
              render={({ field }) => (
                <SimpleSelect
                  items={PRIORITY_ITEMS}
                  value={field.value}
                  onValueChange={(v) => field.onChange(v as OrderPriority)}
                />
              )}
            />
          </FormField>
          <FormField
            label="Data do pedido"
            required
            errorText={errors.orderDate?.message}
            helperText="Mês em que entra no financeiro; pode ser retroativa."
          >
            <Input type="date" size="sm" {...form.register("orderDate")} />
          </FormField>
          <FormField label="Prazo de entrega" errorText={errors.dueDate?.message}>
            <Input type="date" size="sm" {...form.register("dueDate")} />
          </FormField>
          <FormField
            label="Desconto (R$)"
            errorText={errors.discount?.message}
            helperText="Abatido da soma dos projetos."
          >
            <Input
              type="number"
              step="0.01"
              min="0"
              size="sm"
              {...form.register("discount", { valueAsNumber: true })}
            />
          </FormField>
        </SimpleGrid>

        <FormField label="Observações">
          <Textarea {...form.register("notes")} placeholder="Detalhes combinados, forma de entrega..." />
        </FormField>

        <Flex justify="end">
          <Button
            type="submit"
            size="sm"
            loading={pending}
            disabled={!!orderId && !form.formState.isDirty}
          >
            {orderId ? "Salvar alterações" : "Criar pedido"}
          </Button>
        </Flex>
      </Card.Body>
    </Card.Root>
  )
}
