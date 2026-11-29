// Rasterização de texto/emoji no navegador (usa as fontes instaladas no sistema).
import type { Mask } from "@/lib/keychain/trace"

/** Altura de renderização: ~0,05 mm por pixel num texto de 14 mm. */
const FONT_PX = 280
const PAD = 8

export const EMOJI_FONT = `"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`

/** Fontes comuns no Windows/macOS, sugeridas quando a lista do sistema não está disponível. */
export const COMMON_FONTS = [
  "Arial",
  "Arial Black",
  "Arial Rounded MT Bold",
  "Bahnschrift",
  "Brush Script MT",
  "Calibri",
  "Cambria",
  "Comic Sans MS",
  "Consolas",
  "Cooper Black",
  "Courier New",
  "Franklin Gothic Medium",
  "Georgia",
  "Gill Sans MT",
  "Impact",
  "Ink Free",
  "Lucida Handwriting",
  "Palatino Linotype",
  "Segoe Print",
  "Segoe Script",
  "Segoe UI",
  "Segoe UI Black",
  "Tahoma",
  "Times New Roman",
  "Trebuchet MS",
  "Verdana",
  "Helvetica",
  "Avenir",
  "Futura",
  "Marker Felt",
  "Chalkboard",
]

export type FontStyle = { family: string; weight: number; italic: boolean; letterSpacing: number }

export function cssFont({ family, weight, italic }: Omit<FontStyle, "letterSpacing">, px = FONT_PX) {
  const quoted = family.includes(",") ? family : `"${family.replace(/"/g, "")}"`
  return `${italic ? "italic " : ""}${weight} ${px}px ${quoted}, sans-serif`
}

type LocalFontData = { family: string }
type WindowWithFonts = Window & { queryLocalFonts?: () => Promise<LocalFontData[]> }

export function canListSystemFonts() {
  return typeof window !== "undefined" && typeof (window as WindowWithFonts).queryLocalFonts === "function"
}

/** Famílias instaladas (Chrome/Edge, pede permissão ao usuário). */
export async function listSystemFonts(): Promise<string[]> {
  const fonts = await (window as WindowWithFonts).queryLocalFonts!()
  return [...new Set(fonts.map((f) => f.family))].sort((a, b) => a.localeCompare(b, "pt-BR"))
}

/**
 * A fonte existe? Fonte ausente cai na de reserva sem erro, então compara a
 * largura do texto com duas reservas diferentes.
 */
export function isFontAvailable(family: string) {
  const ctx = document.createElement("canvas").getContext("2d")!
  const sample = "abcdefghijklmnopqrstuvwxyz ABC 0123 WMiil"
  return ["monospace", "serif"].some((fallback) => {
    ctx.font = `72px ${fallback}`
    const base = ctx.measureText(sample).width
    ctx.font = `72px "${family.replace(/"/g, "")}", ${fallback}`
    return ctx.measureText(sample).width !== base
  })
}

/** Desenha o texto num canvas justo e devolve a cobertura (alfa). */
export function rasterizeText(text: string, font: string, letterSpacingEm = 0): Mask | null {
  if (!text.trim()) return null
  const canvas = document.createElement("canvas")
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!
  const setup = () => {
    ctx.font = font
    ctx.textBaseline = "alphabetic"
    ctx.textAlign = "left"
    if ("letterSpacing" in ctx) {
      ;(ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${letterSpacingEm * FONT_PX}px`
    }
  }
  setup()
  const m = ctx.measureText(text)
  const left = Math.ceil(m.actualBoundingBoxLeft) + PAD
  const ascent = Math.ceil(m.actualBoundingBoxAscent) + PAD
  const width = Math.max(1, left + Math.ceil(m.actualBoundingBoxRight) + PAD)
  const height = Math.max(1, ascent + Math.ceil(m.actualBoundingBoxDescent) + PAD)
  canvas.width = width
  canvas.height = height
  setup() // redimensionar zera o contexto
  ctx.fillStyle = "#000"
  ctx.fillText(text, left, ascent)

  const { data } = ctx.getImageData(0, 0, width, height)
  const alpha = new Uint8Array(width * height)
  let any = false
  for (let i = 0; i < alpha.length; i++) {
    alpha[i] = data[i * 4 + 3]
    if (alpha[i] > 127) any = true
  }
  return any ? { width, height, alpha } : null
}

export function rasterizeEmoji(emoji: string): Mask | null {
  return rasterizeText(emoji, `${FONT_PX}px ${EMOJI_FONT}`)
}
