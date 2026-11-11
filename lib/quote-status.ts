import { quoteStatusLabels, quoteStatusValues } from "@/lib/validation/quote"

export type QuoteStatus = (typeof quoteStatusValues)[number]

/**
 * Status do projeto (ficha técnica + custo). A produção e a venda andam no
 * pedido; aqui só importa se a ficha está pronta para produzir ou arquivada.
 */
export const STATUS_TRANSITIONS: Record<QuoteStatus, QuoteStatus[]> = {
  draft: ["ready", "archived"],
  ready: ["draft", "archived"],
  archived: ["draft"],
}

export function canTransition(from: QuoteStatus, to: QuoteStatus) {
  return STATUS_TRANSITIONS[from].includes(to)
}

export function transitionLabel(from: QuoteStatus, to: QuoteStatus) {
  if (to === "archived") return "Arquivar"
  if (from === "archived") return "Desarquivar"
  if (to === "draft") return "Voltar para Rascunho"
  return `Marcar como ${quoteStatusLabels[to]}`
}

export function transitionDescription(from: QuoteStatus, to: QuoteStatus) {
  if (to === "archived") {
    return "O projeto sai da listagem padrão e não entra no total dos pedidos. Dá para desarquivar depois."
  }
  if (from === "archived") return "O projeto volta como Rascunho."
  if (to === "ready") return "A ficha está completa: o pedido só entra em produção quando todos os projetos estão prontos."
  return `O projeto passará de "${quoteStatusLabels[from]}" para "${quoteStatusLabels[to]}".`
}
