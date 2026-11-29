import {
  pgSchema,
  uuid,
  text,
  numeric,
  integer,
  boolean,
  timestamp,
  date,
  index,
  jsonb,
} from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"
import { profiles } from "./core"
import { clients } from "./crm"
import type { SliceSettings } from "../../lib/slice-settings"
import { printers, filaments, consumables } from "./catalog"

export const sales = pgSchema("sales")

// "quotes" aparece como "Projetos" na interface: a ficha técnica (modelo) +
// custo de uma peça. Não pertence a pedido nenhum: o pedido vende projetos
// pelos seus itens (order_items), e a esteira de produção/venda é do pedido.
export const quoteStatusEnum = sales.enum("quote_status", [
  "draft",
  "ready",
  "archived",
])

export const stockItemTypeEnum = sales.enum("stock_item_type", [
  "filament",
  "consumable",
])

export const orderStatusEnum = sales.enum("order_status", [
  "requested",
  "quoted",
  "in_production",
  "produced",
  "delivered",
  "cancelled",
])

// A ordem dos valores é a ordem de ordenação no Postgres (baixa → urgente).
export const orderPriorityEnum = sales.enum("order_priority", [
  "low",
  "medium",
  "high",
  "urgent",
])

// Pedido: itens (projetos × unidades) de um cliente e base do financeiro. O status anda numa esteira (ver lib/order-status).
export const orders = sales.table(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Número sequencial legível (#0001) — o uuid fica só para as rotas.
    number: integer("number").notNull().generatedAlwaysAsIdentity(),
    title: text("title").notNull(),
    clientId: uuid("client_id").references(() => clients.id, {
      onDelete: "set null",
    }),
    status: orderStatusEnum("status").notNull().default("requested"),
    priority: orderPriorityEnum("priority").notNull().default("medium"),
    // Data de competência do pedido (pode ser retroativa) — define o mês no
    // financeiro e no painel. created_at continua sendo o registro real.
    orderDate: date("order_date", { mode: "string" })
      .notNull()
      .default(sql`(now() at time zone 'America/Sao_Paulo')::date`),
    // Prazo combinado com o cliente.
    dueDate: date("due_date", { mode: "string" }),
    // Desconto em R$ sobre a soma dos orçamentos.
    discount: numeric("discount", { mode: "number" }).notNull().default(0),
    notes: text("notes"),
    // Preenchido ao cancelar (obrigatório nessa transição).
    cancellationReason: text("cancellation_reason"),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => profiles.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("orders_status_idx").on(t.status),
    index("orders_created_at_idx").on(t.createdAt),
    index("orders_order_date_idx").on(t.orderDate),
  ]
)

export const quotes = sales.table("quotes", {
  id: uuid("id").primaryKey().defaultRandom(),
  clientId: uuid("client_id").references(() => clients.id, {
    onDelete: "set null",
  }),
  printerId: uuid("printer_id")
    .notNull()
    .references(() => printers.id),
  description: text("description").notNull(),

  printTimeH: numeric("print_time_h", { mode: "number" })
    .notNull()
    .default(0),
  prepTimeMin: numeric("prep_time_min", { mode: "number" })
    .notNull()
    .default(0),
  slicingTimeMin: numeric("slicing_time_min", { mode: "number" })
    .notNull()
    .default(0),
  materialChangeMin: numeric("material_change_min", { mode: "number" })
    .notNull()
    .default(0),
  transferStartMin: numeric("transfer_start_min", { mode: "number" })
    .notNull()
    .default(0),
  removalMin: numeric("removal_min", { mode: "number" }).notNull().default(0),
  supportRemovalMin: numeric("support_removal_min", { mode: "number" })
    .notNull()
    .default(0),
  additionalWorkMin: numeric("additional_work_min", { mode: "number" })
    .notNull()
    .default(0),

  consumablesMiscCost: numeric("consumables_misc_cost", { mode: "number" })
    .notNull()
    .default(0),
  markupPercent: numeric("markup_percent", { mode: "number" })
    .notNull()
    .default(100),
  realPrice: numeric("real_price", { mode: "number" }).notNull().default(0),
  // Quantas vezes o projeto inteiro é executado (padrão ao calcular o custo).
  quantity: integer("quantity").notNull().default(1),
  // Itens finais que UMA execução do projeto gera (ex.: bandeja com 11
  // bonecos = 11; peça multiparte em 10 bandejas = 1). Divide o custo e
  // multiplica o preço unitário — ver lib/quote-costs.
  itemsPerRun: integer("items_per_run").notNull().default(1),
  status: quoteStatusEnum("status").notNull().default("draft"),
  // Legado: motivo de quando o orçamento podia ser "rejeitado". Não é mais
  // preenchido; fica só para não perder o histórico.
  rejectionReason: text("rejection_reason"),
  // Modelo reutilizável: fica fora das métricas e da listagem padrão, só
  // serve de base para clonar orçamentos reais (ver actions/quotes.cloneQuote).
  isTemplate: boolean("is_template").notNull().default(false),

  // Miniatura embutida no arquivo do fatiador (data URL).
  thumbnailUrl: text("thumbnail_url"),
  // Capa enviada pelo usuário (caminho no bucket "projects"); tem prioridade
  // sobre a miniatura do fatiador — ver lib/project-images.projectImageUrl.
  coverImagePath: text("cover_image_path"),
  modelName: text("model_name"),
  source3mfFilename: text("source_3mf_filename"),

  assignedUserId: uuid("assigned_user_id").references(() => profiles.id, {
    onDelete: "set null",
  }),
  createdBy: uuid("created_by").references(() => profiles.id, {
    onDelete: "set null",
  }),

  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
})

export const quoteFilamentItems = sales.table("quote_filament_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  quoteId: uuid("quote_id")
    .notNull()
    .references(() => quotes.id, { onDelete: "cascade" }),
  filamentId: uuid("filament_id")
    .notNull()
    .references(() => filaments.id),
  weightG: numeric("weight_g", { mode: "number" }).notNull(),
})

export const quoteConsumableItems = sales.table("quote_consumable_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  quoteId: uuid("quote_id")
    .notNull()
    .references(() => quotes.id, { onDelete: "cascade" }),
  consumableId: uuid("consumable_id")
    .notNull()
    .references(() => consumables.id),
  quantity: numeric("quantity", { mode: "number" }).notNull(),
})

export const quotePlateItems = sales.table("quote_plate_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  quoteId: uuid("quote_id")
    .notNull()
    .references(() => quotes.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  printTimeH: numeric("print_time_h", { mode: "number" }).notNull().default(0),
  weightG: numeric("weight_g", { mode: "number" }).notNull().default(0),
  // Configurações do fatiador lidas na importação (ver lib/slice-settings).
  settings: jsonb("settings").$type<SliceSettings>(),
})

/** Custo de UMA unidade, por categoria (com a margem de falhas em failureBuffer). */
export type ItemUnitCosts = {
  filament: number
  electricity: number
  depreciation: number
  labor: number
  consumablesStock: number
  consumablesMisc: number
  failureBuffer: number
}

// Item do pedido: um projeto (modelo) vendido em N unidades. Preço e custo
// são congelados quando o item entra no pedido — mudar o projeto depois não
// mexe no histórico (ver actions/orders.refreshOrderItem). O mesmo projeto
// pode estar em vários pedidos.
export const orderItems = sales.table(
  "order_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    // Nulo se o projeto for excluído; o item segue com a descrição e os valores.
    quoteId: uuid("quote_id").references(() => quotes.id, { onDelete: "set null" }),
    description: text("description").notNull(),
    units: integer("units").notNull().default(1),
    unitPrice: numeric("unit_price", { mode: "number" }).notNull().default(0),
    // Custo total de uma unidade (soma de unitCosts), para consultas em SQL.
    unitCost: numeric("unit_cost", { mode: "number" }).notNull().default(0),
    unitCosts: jsonb("unit_costs").$type<ItemUnitCosts>().notNull(),
    // Personalização do item (ex.: "nome Sofia, rosa").
    notes: text("notes"),
    // Baixa de estoque feita (o pedido entrou em produção) — uma única vez.
    stockDeductedAt: timestamp("stock_deducted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("order_items_order_id_idx").on(t.orderId),
    index("order_items_quote_id_idx").on(t.quoteId),
  ]
)

// Ledger de toda baixa/ajuste de estoque (filamento ou consumível).
export const stockMovements = sales.table("stock_movements", {
  id: uuid("id").primaryKey().defaultRandom(),
  itemType: stockItemTypeEnum("item_type").notNull(),
  filamentId: uuid("filament_id").references(() => filaments.id, {
    onDelete: "cascade",
  }),
  consumableId: uuid("consumable_id").references(() => consumables.id, {
    onDelete: "cascade",
  }),
  quoteId: uuid("quote_id").references(() => quotes.id, {
    onDelete: "set null",
  }),
  orderItemId: uuid("order_item_id").references(() => orderItems.id, {
    onDelete: "set null",
  }),
  // negativo = baixa, positivo = reposição
  deltaQty: numeric("delta_qty", { mode: "number" }).notNull(),
  reason: text("reason").notNull().default("quote_production"),
  createdBy: uuid("created_by").references(() => profiles.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
})
