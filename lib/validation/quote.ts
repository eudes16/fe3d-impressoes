import { z } from "zod"
import { sliceSettingsSchema } from "@/lib/slice-settings"

export const quoteStatusValues = ["draft", "ready", "archived"] as const

// Números não usam z.coerce: os inputs do formulário já convertem para
// number via `valueAsNumber`/round2, então o tipo de entrada e saída do
// resolver ficam idênticos (evita o atrito de tipos coerce+react-hook-form).
export const quoteFilamentItemSchema = z.object({
  filamentId: z.string().uuid("Selecione um filamento."),
  weightG: z.number().min(0.01, "Informe o peso."),
})

export const quoteConsumableItemSchema = z.object({
  consumableId: z.string().uuid("Selecione um consumível."),
  quantity: z.number().min(0.01, "Informe a quantidade."),
})

export const quotePlateItemSchema = z.object({
  label: z.string().trim().min(1, "Informe um nome para o prato."),
  printTimeH: z.number().min(0),
  weightG: z.number().min(0),
  settings: sliceSettingsSchema.nullable().optional(),
})

export const quoteFormSchema = z.object({
  clientId: z.string().uuid().nullable().optional(),
  printerId: z.string().uuid("Selecione uma impressora."),
  assignedUserId: z.string().uuid().nullable().optional(),
  description: z.string().trim().min(1, "Informe a descrição."),

  printTimeH: z.number().min(0),
  prepTimeMin: z.number().min(0),
  slicingTimeMin: z.number().min(0),
  materialChangeMin: z.number().min(0),
  transferStartMin: z.number().min(0),
  removalMin: z.number().min(0),
  supportRemovalMin: z.number().min(0),
  additionalWorkMin: z.number().min(0),

  consumablesMiscCost: z.number().min(0),
  markupPercent: z.number().min(0),
  realPrice: z.number().min(0),
  quantity: z.number().int().min(1),
  itemsPerRun: z.number().int("Use um número inteiro.").min(1, "Mínimo 1 item."),

  thumbnailUrl: z.string().nullable().optional(),
  coverImagePath: z.string().nullable().optional(),
  modelName: z.string().nullable().optional(),
  source3mfFilename: z.string().nullable().optional(),
  // Só vale na criação (projeto novo aberto a partir de um pedido); o
  // vínculo depois é gerido pelas actions de pedido.
  orderId: z.string().uuid().nullable().optional(),

  filamentItems: z
    .array(quoteFilamentItemSchema)
    .min(1, "Adicione ao menos um filamento."),
  consumableItems: z.array(quoteConsumableItemSchema),
  plateItems: z.array(quotePlateItemSchema),
})

export type QuoteFormValues = z.infer<typeof quoteFormSchema>

/** Unidades vendidas do projeto: as do pedido ou itens por execução × quantidade. */
export function quoteUnits(q: { quantity: number; itemsPerRun: number; orderUnits?: number | null }) {
  return q.orderUnits != null && q.orderUnits > 0 ? q.orderUnits : q.quantity * q.itemsPerRun
}

/** Execuções necessárias para produzir `units` unidades. */
export function runsForUnits(units: number, itemsPerRun: number) {
  return Math.max(1, Math.ceil(units / Math.max(1, itemsPerRun)))
}

export const quoteStatusLabels: Record<(typeof quoteStatusValues)[number], string> = {
  draft: "Rascunho",
  ready: "Pronto",
  archived: "Arquivado",
}

// colorPalette do Chakra usado no Badge de cada status.
export const quoteStatusPalette: Record<(typeof quoteStatusValues)[number], string> = {
  draft: "gray",
  ready: "green",
  archived: "orange",
}
