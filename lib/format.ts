const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" })
const brlCompact = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  notation: "compact",
  maximumFractionDigits: 1,
})

/** R$ 1.234,56 */
export const formatBRL = (n: number) => brl.format(n)

/** R$ 1,2 mil — para eixos e números de destaque. */
export const formatBRLCompact = (n: number) => brlCompact.format(n)

/** Horas decimais → "1h 20min", "45min", "2h". */
export function formatHours(hours: number) {
  const total = Math.round((Number.isFinite(hours) ? hours : 0) * 60)
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h === 0) return `${m}min`
  return m === 0 ? `${h}h` : `${h}h ${m}min`
}
