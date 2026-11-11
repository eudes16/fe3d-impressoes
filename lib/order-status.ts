import { orderStatusLabels, type OrderStatus } from "@/lib/validation/order"

// Esteira do pedido, na ordem. "Cancelado" fica fora: é uma saída lateral.
export const ORDER_FLOW: OrderStatus[] = [
  "requested",
  "quoted",
  "in_production",
  "produced",
  "delivered",
]

/**
 * Transições permitidas. Na esteira dá pra avançar ou voltar um passo;
 * cancelar vale até antes da entrega, e um cancelado pode ser reaberto.
 */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  requested: ["quoted", "cancelled"],
  quoted: ["in_production", "requested", "cancelled"],
  in_production: ["produced", "quoted", "cancelled"],
  produced: ["delivered", "in_production", "cancelled"],
  delivered: ["produced"],
  cancelled: ["requested"],
}

/** Status em que os projetos do pedido ainda podem ser vinculados/desvinculados ou mudar de status. */
export const QUOTE_EDITABLE_STATUSES: OrderStatus[] = ["requested", "quoted"]

export function canOrderTransition(from: OrderStatus, to: OrderStatus) {
  return ORDER_TRANSITIONS[from].includes(to)
}

export function nextOrderStatus(status: OrderStatus): OrderStatus | null {
  const i = ORDER_FLOW.indexOf(status)
  const next = i >= 0 ? ORDER_FLOW[i + 1] : undefined
  return next && canOrderTransition(status, next) ? next : null
}

export function previousOrderStatus(status: OrderStatus): OrderStatus | null {
  const i = ORDER_FLOW.indexOf(status)
  const prev = i > 0 ? ORDER_FLOW[i - 1] : undefined
  return prev && canOrderTransition(status, prev) ? prev : null
}

export function orderTransitionLabel(from: OrderStatus, to: OrderStatus) {
  if (to === "cancelled") return "Cancelar pedido"
  if (from === "cancelled") return "Reabrir pedido"
  if (to === "in_production") return from === "quoted" ? "Iniciar produção" : "Voltar para Em produção"
  if (to === previousOrderStatus(from)) return `Voltar para ${orderStatusLabels[to]}`
  return `Marcar como ${orderStatusLabels[to]}`
}

/** O que acontece ao confirmar a transição — texto do diálogo. */
export function orderTransitionDescription(from: OrderStatus, to: OrderStatus) {
  if (to === "cancelled") {
    return from === "in_production" || from === "produced"
      ? "O estoque já baixado pelos projetos não é devolvido automaticamente."
      : "O pedido sai da esteira e do faturamento. Dá para reabrir depois."
  }
  if (from === "cancelled") return "O pedido volta para Solicitado."
  if (to === "in_production" && from === "quoted") {
    return "Todos os projetos precisam estar como Pronto. O estoque de filamentos e consumíveis de cada projeto é baixado (uma única vez)."
  }
  if (to === "delivered") return "A data de entrega é registrada como agora."
  if (from === "in_production" && to === "quoted") {
    return "O estoque já baixado não é devolvido. Ao avançar de novo, só projetos ainda sem baixa descontam estoque."
  }
  return `O pedido passará de "${orderStatusLabels[from]}" para "${orderStatusLabels[to]}".`
}

export const CANCELLATION_REASON_MIN = 3
