import { z } from "zod"

/**
 * Resumo das configurações de fatiamento de um prato (lidas do
 * project_settings.config do .3mf ou do CONFIG_BLOCK do .gcode). Guarda os
 * códigos crus do fatiador; a tradução para exibição fica em
 * `sliceSettingsSummary`, então dá para melhorar rótulos sem reimportar.
 */
export const sliceSettingsSchema = z.object({
  profile: z.string().optional(),
  nozzle: z.number().optional(),
  layerHeight: z.number().optional(),
  firstLayerHeight: z.number().optional(),
  wallLoops: z.number().optional(),
  topLayers: z.number().optional(),
  bottomLayers: z.number().optional(),
  infillPattern: z.string().optional(),
  infillDensity: z.number().optional(),
  support: z.boolean().optional(),
  supportType: z.string().optional(),
  supportStyle: z.string().optional(),
  supportBuildPlateOnly: z.boolean().optional(),
  brim: z.string().optional(),
  seam: z.string().optional(),
  ironing: z.string().optional(),
  primeTower: z.boolean().optional(),
})

export type SliceSettings = z.infer<typeof sliceSettingsSchema>

type Getter = (key: string) => unknown

/** Primeiro valor de uma lista (o fatiador guarda alguns campos por extrusor). */
function first(v: unknown): string | undefined {
  if (v == null) return undefined
  if (Array.isArray(v)) return first(v[0])
  const s = String(v).trim()
  if (!s) return undefined
  // CONFIG_BLOCK do gcode: listas "0.4,0.4" ou "a;b".
  return s.split(/[,;]/)[0].trim().replace(/^"|"$/g, "") || undefined
}

function pick(get: Getter, ...keys: string[]) {
  for (const k of keys) {
    const v = first(get(k))
    if (v !== undefined) return v
  }
  return undefined
}

function num(v: string | undefined) {
  if (v === undefined) return undefined
  const n = parseFloat(v)
  return Number.isFinite(n) ? n : undefined
}

function bool(v: string | undefined) {
  if (v === undefined) return undefined
  return v === "1" || v.toLowerCase() === "true"
}

/** Extrai o resumo a partir de um leitor de chave → valor do fatiador. */
export function extractSliceSettings(get: Getter): SliceSettings | null {
  const s: SliceSettings = {
    profile: pick(get, "print_settings_id"),
    nozzle: num(pick(get, "nozzle_diameter")),
    layerHeight: num(pick(get, "layer_height")),
    firstLayerHeight: num(pick(get, "initial_layer_print_height", "first_layer_height")),
    wallLoops: num(pick(get, "wall_loops", "perimeters")),
    topLayers: num(pick(get, "top_shell_layers", "top_solid_layers")),
    bottomLayers: num(pick(get, "bottom_shell_layers", "bottom_solid_layers")),
    infillPattern: pick(get, "sparse_infill_pattern", "fill_pattern"),
    infillDensity: num(pick(get, "sparse_infill_density", "fill_density")),
    support: bool(pick(get, "enable_support", "support_material")),
    supportType: pick(get, "support_type"),
    supportStyle: pick(get, "support_style"),
    supportBuildPlateOnly: bool(
      pick(get, "support_on_build_plate_only", "support_material_buildplate_only")
    ),
    brim: pick(get, "brim_type"),
    seam: pick(get, "seam_position"),
    ironing: pick(get, "ironing_type"),
    primeTower: bool(pick(get, "enable_prime_tower", "wipe_tower")),
  }
  // Densidade em fração (Prusa: "0.15") → %.
  if (s.infillDensity !== undefined && s.infillDensity > 0 && s.infillDensity <= 1) {
    const raw = pick(get, "sparse_infill_density", "fill_density") ?? ""
    if (!raw.includes("%")) s.infillDensity = Math.round(s.infillDensity * 100)
  }
  const clean = Object.fromEntries(
    Object.entries(s).filter(([, v]) => v !== undefined)
  ) as SliceSettings
  return Object.keys(clean).length ? clean : null
}

// ── Tradução para exibição ───────────────────────────────────────────────

const INFILL: Record<string, string> = {
  grid: "Grade",
  rectilinear: "Retilíneo",
  alignedrectilinear: "Retilíneo alinhado",
  zigzag: "Zigue-zague",
  crosszag: "Zigue-zague cruzado",
  lockedzag: "Zigue-zague travado",
  line: "Linhas",
  cubic: "Cúbico",
  triangles: "Triângulos",
  tri_hexagon: "Tri-hexágono",
  "tri-hexagon": "Tri-hexágono",
  gyroid: "Gyroid",
  honeycomb: "Colmeia",
  "3dhoneycomb": "Colmeia 3D",
  "2dhoneycomb": "Colmeia 2D",
  lightning: "Relâmpago",
  adaptivecubic: "Cúbico adaptativo",
  supportcubic: "Cúbico de suporte",
  concentric: "Concêntrico",
  hilbertcurve: "Curva de Hilbert",
  archimedeanchords: "Cordas de Arquimedes",
  octagramspiral: "Espiral octograma",
  crosshatch: "Hachura cruzada",
  quartercubic: "Quarto cúbico",
  "2dlattice": "Treliça 2D",
  stars: "Estrelas",
}

const SUPPORT_TYPE: Record<string, string> = {
  "normal(auto)": "Normal (automático)",
  "tree(auto)": "Árvore (automático)",
  "normal(manual)": "Normal (manual)",
  "tree(manual)": "Árvore (manual)",
}

const SUPPORT_STYLE: Record<string, string> = {
  default: "",
  grid: "grade",
  snug: "justo",
  tree_slim: "fino",
  tree_strong: "forte",
  tree_hybrid: "híbrido",
  organic: "orgânico",
}

const BRIM: Record<string, string> = {
  no_brim: "Sem borda",
  auto_brim: "Automática",
  outer_only: "Só por fora",
  inner_only: "Só por dentro",
  outer_and_inner: "Por fora e por dentro",
  brim_ears: "Orelhas",
  painted: "Pintada",
}

const SEAM: Record<string, string> = {
  aligned: "Alinhada",
  nearest: "Mais próxima",
  back: "Atrás",
  random: "Aleatória",
  rear: "Atrás",
}

const IRONING: Record<string, string> = {
  "no ironing": "",
  top: "Superfícies superiores",
  topmost: "Só a superfície mais alta",
  solid: "Todas as sólidas",
}

const mm = (n: number) => `${n.toLocaleString("pt-BR", { maximumFractionDigits: 3 })} mm`
const tr = (map: Record<string, string>, v: string) => map[v] ?? map[v.toLowerCase()] ?? v

function supportLabel(s: SliceSettings) {
  if (s.support === undefined) return undefined
  if (!s.support) return "Desligado"
  const parts = [s.supportType ? tr(SUPPORT_TYPE, s.supportType) : "Ligado"]
  const style = s.supportStyle ? tr(SUPPORT_STYLE, s.supportStyle) : ""
  if (style) parts[0] += `, ${style}`
  if (s.supportBuildPlateOnly) parts.push("só a partir da mesa")
  return parts.join(" · ")
}

/** Linhas rótulo/valor de um prato, na ordem de exibição. */
function rows(s: SliceSettings): [string, string | undefined][] {
  const layer =
    s.layerHeight !== undefined
      ? mm(s.layerHeight) +
        (s.firstLayerHeight !== undefined && s.firstLayerHeight !== s.layerHeight
          ? ` (1ª camada ${mm(s.firstLayerHeight)})`
          : "")
      : undefined
  const shells =
    s.topLayers !== undefined || s.bottomLayers !== undefined
      ? `${s.topLayers ?? "—"} topo · ${s.bottomLayers ?? "—"} fundo`
      : undefined
  const infill =
    s.infillPattern || s.infillDensity !== undefined
      ? [s.infillPattern ? tr(INFILL, s.infillPattern) : null, s.infillDensity !== undefined ? `${s.infillDensity}%` : null]
          .filter(Boolean)
          .join(", ")
      : undefined
  const ironing = s.ironing ? tr(IRONING, s.ironing) || "Desligado" : undefined
  return [
    ["Altura de camada", layer],
    ["Voltas de parede", s.wallLoops?.toString()],
    ["Camadas sólidas", shells],
    ["Preenchimento", infill],
    ["Suporte", supportLabel(s)],
    ["Borda (brim)", s.brim ? tr(BRIM, s.brim) : undefined],
    ["Costura", s.seam ? tr(SEAM, s.seam) : undefined],
    ["Passar a ferro", ironing],
    ["Torre de purga", s.primeTower === undefined ? undefined : s.primeTower ? "Sim" : "Não"],
    ["Bico", s.nozzle !== undefined ? mm(s.nozzle) : undefined],
    ["Perfil", s.profile],
  ]
}

export type SliceSummaryRow = {
  label: string
  /** Valor comum a todos os pratos, ou um por prato quando divergem. */
  value: string | null
  perPlate: { plate: string; value: string }[] | null
}

/**
 * Junta o resumo dos pratos: valor único quando todos concordam, senão a
 * lista por prato. Pratos sem configurações (importados antes) são ignorados.
 */
export function sliceSettingsSummary(
  plates: { label: string; settings?: SliceSettings | null }[]
): SliceSummaryRow[] {
  const withSettings = plates.filter((p): p is { label: string; settings: SliceSettings } => !!p.settings)
  if (withSettings.length === 0) return []
  const perPlateRows = withSettings.map((p) => ({ plate: p.label, rows: rows(p.settings) }))
  const labels = perPlateRows[0].rows.map(([label]) => label)

  return labels.flatMap((label, i): SliceSummaryRow[] => {
    const values = perPlateRows
      .map((p) => ({ plate: p.plate, value: p.rows[i][1] }))
      .filter((v): v is { plate: string; value: string } => !!v.value)
    if (values.length === 0) return []
    const distinct = new Set(values.map((v) => v.value))
    return distinct.size === 1 && values.length === withSettings.length
      ? [{ label, value: values[0].value, perPlate: null }]
      : [{ label, value: null, perPlate: values }]
  })
}
