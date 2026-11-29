import { z } from "zod"

export const orderStatusValues = [
  "requested",
  "quoted",
  "in_production",
  "produced",
  "delivered",
  "cancelled",
] as const

export type OrderStatus = (typeof orderStatusValues)[number]

export const orderStatusLabels: Record<OrderStatus, string> = {
  requested: "Solicitado",
  quoted: "Orçado",
  in_production: "Em produção",
  produced: "Produzido",
  delivered: "Entregue",
  cancelled: "Cancelado",
}

// colorPalette do Chakra usado no Badge de cada status.
export const orderStatusPalette: Record<OrderStatus, string> = {
  requested: "gray",
  quoted: "purple",
  in_production: "brand",
  produced: "orange",
  delivered: "green",
  cancelled: "red",
}

export const orderPriorityValues = ["low", "medium", "high", "urgent"] as const

export type OrderPriority = (typeof orderPriorityValues)[number]

export const orderPriorityLabels: Record<OrderPriority, string> = {
  low: "Baixa",
  medium: "Média",
  high: "Alta",
  urgent: "Urgente",
}

export const orderPriorityPalette: Record<OrderPriority, string> = {
  low: "gray",
  medium: "blue",
  high: "orange",
  urgent: "red",
}

/**
 * Pedidos que viraram venda (o cliente fechou) — entram no faturamento do
 * financeiro. "Orçado" ainda é proposta.
 */
export const SOLD_ORDER_STATUSES = ["in_production", "produced", "delivered"] as const

export const orderFormSchema = z.object({
  title: z.string().trim().min(1, "Informe um título para o pedido."),
  clientId: z.string().uuid().nullable().optional(),
  priority: z.enum(orderPriorityValues),
  orderDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Informe a data do pedido."),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.")
    .nullable()
    .optional()
    .or(z.literal("")),
  discount: z.number().min(0, "O desconto não pode ser negativo."),
  notes: z.string().nullable().optional(),
})

export type OrderFormValues = z.infer<typeof orderFormSchema>

/** Hoje (yyyy-mm-dd) no fuso de São Paulo. */
export function todayInSaoPaulo() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date())
}

/** yyyy-mm-dd → dd/mm/aaaa */
export function formatISODate(iso: string) {
  const [y, m, d] = iso.split("-")
  return `${d}/${m}/${y}`
}

/** #0042 */
export function formatOrderNumber(n: number) {
  return `#${String(n).padStart(4, "0")}`
}
