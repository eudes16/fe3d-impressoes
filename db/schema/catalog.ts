import { sql } from "drizzle-orm"
import { pgSchema, uuid, text, numeric, integer, boolean, timestamp, index } from "drizzle-orm/pg-core"

export const catalog = pgSchema("catalog")

export const printers = catalog.table("printers", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  diameterMm: numeric("diameter_mm", { mode: "number" })
    .notNull()
    .default(1.75),
  price: numeric("price", { mode: "number" }).notNull().default(0),
  depreciationHours: numeric("depreciation_hours", { mode: "number" })
    .notNull()
    .default(5000),
  serviceCost: numeric("service_cost", { mode: "number" })
    .notNull()
    .default(0),
  energyKwh: numeric("energy_kwh", { mode: "number" })
    .notNull()
    .default(0.12),
  // (price + service_cost) / depreciation_hours — custo de depreciação por hora de impressão.
  depreciationRate: numeric("depreciation_rate", { mode: "number" }).generatedAlwaysAs(
    sql`(price + service_cost) / NULLIF(depreciation_hours, 0)`
  ),
  // Integração direta na rede local. "none" = sem integração; "moonraker" =
  // Klipper com Moonraker exposto (SparkX i7 com root, Kobra S1 com Rinkhals).
  connectionType: text("connection_type").notNull().default("none"),
  host: text("host"),
  moonrakerPort: integer("moonraker_port"),
  // Porta da interface web (Fluidd/Mainsail).
  webUiPort: integer("web_ui_port"),
  sshPort: integer("ssh_port"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
})

export const filaments = catalog.table("filaments", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  vendor: text("vendor"),
  materialType: text("material_type"),
  // ex.: "Padrão", "Silk", "Dual Color", "Tri Color", "Quad Color", "Metalic",
  // "Glow" — livre, sem enum fechado (lista sugerida só na UI).
  category: text("category"),
  // Um filamento pode ter mais de uma cor (silk multicolor, dual/tri/quad
  // color etc.) — cada uma é comparada com o colorHex do .3mf/.gcode no matching.
  colors: text("colors").array().notNull().default([]),
  diameterMm: numeric("diameter_mm", { mode: "number" })
    .notNull()
    .default(1.75),
  price: numeric("price", { mode: "number" }).notNull().default(0),
  weightKg: numeric("weight_kg", { mode: "number" }).notNull().default(1),
  density: numeric("density", { mode: "number" }).notNull().default(1.24),
  nozzleTemp: numeric("nozzle_temp", { mode: "number" })
    .notNull()
    .default(210),
  bedTemp: numeric("bed_temp", { mode: "number" }).notNull().default(60),
  lengthM: numeric("length_m", { mode: "number" }).notNull().default(330),
  // Cada linha é uma bobina física; remaining_weight_g é o estoque atual dela.
  remainingWeightG: numeric("remaining_weight_g", { mode: "number" })
    .notNull()
    .default(0),
  pricePerKg: numeric("price_per_kg", { mode: "number" }).generatedAlwaysAs(
    sql`price / NULLIF(weight_kg, 0)`
  ),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
})

export const consumables = catalog.table("consumables", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  // ex.: "chaveiro", "luminaria" — livre, sem enum fechado.
  category: text("category"),
  unitPrice: numeric("unit_price", { mode: "number" }).notNull().default(0),
  quantity: numeric("quantity", { mode: "number" }).notNull().default(0),
  unit: text("unit").notNull().default("un"),
  description: text("description"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
})

// Posters de divulgação dos produtos impressos, exibidos no carrossel da
// vitrine pública (/vitrine). Sem vínculo com orçamentos.
export const posters = catalog.table(
  "posters",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    description: text("description"),
    // Caminho do arquivo no bucket público "posters" do Supabase Storage.
    imagePath: text("image_path").notNull(),
    // Link opcional ao clicar no poster (WhatsApp, Instagram, loja...).
    linkUrl: text("link_url"),
    active: boolean("active").notNull().default(true),
    // Destaques aparecem primeiro no carrossel, com selo.
    featured: boolean("featured").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    // Período de exibição opcional — fora dele o poster some da vitrine
    // mesmo ativo (ex.: campanha de Dia das Mães).
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("posters_active_order_idx").on(t.active, t.featured, t.sortOrder)]
)
