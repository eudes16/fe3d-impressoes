import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d"

import { drawingSection, signedArea, size3, withPool, type Keep, type Size3 } from "@/lib/cookie-cutter/build"
import type { Drawing } from "@/lib/cookie-cutter/drawing"
import { traceMask, type Mask } from "@/lib/keychain/trace"

/**
 * Chaveiro de nome: texto (e ícones) sobre uma base que contorna as letras,
 * com argola. Impressão deitada, base na mesa.
 *
 * Cores: cada parte (base, texto, ícones) vira um filamento; o .3mf leva a
 * cor de cada triângulo (paint_color), então o fatiador já abre colorido.
 */

/** Desenho de um elemento: máscara rasterizada (texto, emoji) ou SVG vetorial. */
export type KeychainShape = { kind: "mask"; mask: Mask } | { kind: "drawing"; drawing: Drawing }

export type KeychainInput = {
  text: KeychainShape | null
  startIcon: KeychainShape | null
  endIcon: KeychainShape | null
}

export type KeychainParams = {
  /** Altura das letras (mm, do ponto mais alto ao mais baixo). */
  textHeight: number
  /** Ícone do início em relação à altura do texto (%). */
  startIconScale: number
  /** Ícone do fim em relação à altura do texto (%). */
  endIconScale: number
  /** Espaço entre o ícone do início e o texto (mm). */
  startIconGap: number
  /** Espaço entre o texto e o ícone do fim (mm). */
  endIconGap: number

  /** Quanto a base passa das letras (mm). */
  border: number
  /** Arredonda reentrâncias da base (mm). */
  smooth: number
  baseThickness: number
  /** "relief": letras saltadas; "flat": superfície lisa, cores só na última camada. */
  style: "relief" | "flat"
  reliefHeight: number
  /** Camada colorida no estilo plano (mm). */
  inlayDepth: number

  hole: boolean
  holeSide: "left" | "right"
  holeAlign: "center" | "top"
  holeDiameter: number
  ringWidth: number
  /** Desloca a argola para fora (+) ou para dentro (−) (mm). */
  holeOffset: number
}

export const DEFAULT_KEYCHAIN_PARAMS: KeychainParams = {
  textHeight: 14,
  startIconScale: 100,
  endIconScale: 100,
  startIconGap: 1.5,
  endIconGap: 1.5,
  border: 3,
  smooth: 1.5,
  baseThickness: 3,
  style: "relief",
  reliefHeight: 1.6,
  inlayDepth: 0.6,
  hole: true,
  holeSide: "left",
  holeAlign: "top",
  holeDiameter: 4.5,
  ringWidth: 2.5,
  holeOffset: 0,
}

/** Partes coloridas, na ordem dos filamentos sugeridos. */
export const KEYCHAIN_PARTS = ["base", "text", "icons"] as const
export type KeychainPart = (typeof KEYCHAIN_PARTS)[number]

export type KeychainResult = {
  positions: Float32Array
  indices: Uint32Array
  /** Parte (índice em KEYCHAIN_PARTS) de cada triângulo. */
  triPart: Uint8Array
  size: Size3
  warnings: string[]
}

const SEGMENTS = 64

function shapeSection(wasm: ManifoldToplevel, shape: KeychainShape, k: Keep): CrossSection | null {
  if (shape.kind === "drawing") return drawingSection(wasm, shape.drawing, k)
  const loops = traceMask(shape.mask)
  if (loops.length === 0) return null
  // Tolerância de ~0,3 px: tira os degraus da grade sem perder a forma.
  const cs = k(k(new wasm.CrossSection(loops, "EvenOdd")).simplify(0.3))
  return cs.isEmpty() ? null : cs
}

/** Escala para a altura `h` e alinha: centro vertical em y = 0, x começando em 0. */
function fitHeight(cs: CrossSection, h: number, k: Keep): CrossSection {
  const b = cs.bounds()
  const height = b.max[1] - b.min[1]
  const f = height > 0 ? h / height : 1
  return k(k(cs.translate([-b.min[0], -(b.min[1] + b.max[1]) / 2])).scale(f))
}

const outerOnly = (wasm: ManifoldToplevel, cs: CrossSection, k: Keep) =>
  k(new wasm.CrossSection(cs.toPolygons().filter((p) => signedArea(p) > 0), "NonZero"))

export function buildKeychain(
  wasm: ManifoldToplevel,
  input: KeychainInput,
  p: KeychainParams
): KeychainResult {
  const { CrossSection: CS, Manifold: M } = wasm
  const warnings: string[] = []

  return withPool((k) => {
    // 1. Elementos lado a lado: [ícone] texto [ícone], centrados na vertical.
    let x = 0
    let text: CrossSection | null = null
    const icons: CrossSection[] = []

    // `gap` é o espaço antes do elemento; só vale se já houver algo à esquerda.
    let placedAny = false
    const place = (cs: CrossSection | null, h: number, gap: number) => {
      if (!cs) return null
      const fitted = fitHeight(cs, h, k)
      const b = fitted.bounds()
      if (placedAny) x += gap
      const placed = k(fitted.translate([x, 0]))
      x += b.max[0] - b.min[0]
      placedAny = true
      return placed
    }

    const start = input.startIcon
      ? place(shapeSection(wasm, input.startIcon, k), (p.textHeight * p.startIconScale) / 100, 0)
      : null
    if (start) icons.push(start)
    if (input.text) {
      text = place(shapeSection(wasm, input.text, k), p.textHeight, p.startIconGap)
      if (!text) warnings.push("O texto não gerou nenhuma forma — a fonte está instalada?")
    }
    const end = input.endIcon
      ? place(shapeSection(wasm, input.endIcon, k), (p.textHeight * p.endIconScale) / 100, p.endIconGap)
      : null
    if (end) icons.push(end)

    const tops = [text, ...icons].filter((c): c is CrossSection => !!c)
    if (tops.length === 0) throw new Error("Digite um nome ou escolha um ícone.")
    const all = tops.length === 1 ? tops[0] : k(CS.union(tops))
    const ab = all.bounds()

    // 2. Base: contorno externo das letras afastado pela borda.
    let base = outerOnly(wasm, k(all.offset(p.border, "Round", 2, SEGMENTS)), k)

    // 3. Argola: anel encostado na lateral, furo fora das letras.
    let hole: CrossSection | null = null
    if (p.hole) {
      const r = p.holeDiameter / 2
      const R = r + p.ringWidth
      const clearance = 1 + p.holeOffset
      const cx = p.holeSide === "left" ? ab.min[0] - r - clearance : ab.max[0] + r + clearance
      const cy = p.holeAlign === "top" ? ab.max[1] - R + p.border * 0.5 : (ab.min[1] + ab.max[1]) / 2
      base = k(base.add(k(k(CS.circle(R, SEGMENTS)).translate([cx, cy]))))
      hole = k(k(CS.circle(r, SEGMENTS)).translate([cx, cy]))
      if (k(hole.intersect(all)).area() > 0.01) {
        warnings.push("O furo encosta nas letras: afaste a argola.")
      }
    }

    // Fechamento morfológico: arredonda os cantos internos (entre letras e argola).
    if (p.smooth > 0) {
      base = k(k(base.offset(p.smooth, "Round", 2, SEGMENTS)).offset(-p.smooth, "Round", 2, SEGMENTS))
      base = outerOnly(wasm, base, k)
    }
    if (hole) base = k(base.subtract(hole))
    if (base.decompose().map(k).length > 1) {
      warnings.push("A base ficou em partes separadas: aumente a borda ou aproxime os elementos.")
    }

    // 4. Sólidos, um ID por parte para colorir os triângulos depois.
    const parts: { solid: Manifold; part: number }[] = []
    const T = p.baseThickness
    const topIcons = icons.length ? (icons.length === 1 ? icons[0] : k(CS.union(icons))) : null
    if (p.style === "relief") {
      parts.push({ solid: k(base.extrude(T)), part: 0 })
      if (text) parts.push({ solid: k(k(text.extrude(p.reliefHeight)).translate([0, 0, T])), part: 1 })
      if (topIcons) parts.push({ solid: k(k(topIcons.extrude(p.reliefHeight)).translate([0, 0, T])), part: 2 })
    } else {
      const d = Math.min(p.inlayDepth, T - 0.4)
      parts.push({ solid: k(base.extrude(T - d)), part: 0 })
      parts.push({ solid: k(k(k(base.subtract(all)).extrude(d)).translate([0, 0, T - d])), part: 0 })
      if (text) parts.push({ solid: k(k(k(text.intersect(base)).extrude(d)).translate([0, 0, T - d])), part: 1 })
      if (topIcons) {
        parts.push({ solid: k(k(k(topIcons.intersect(base)).extrude(d)).translate([0, 0, T - d])), part: 2 })
      }
    }

    const idToPart = new Map<number, number>()
    const tagged = parts.map(({ solid, part }) => {
      const t = k(solid.asOriginal())
      idToPart.set(t.originalID(), part)
      return t
    })
    let model = tagged.length === 1 ? tagged[0] : k(M.union(tagged))
    // Centraliza na mesa.
    const bb = model.boundingBox()
    model = k(model.translate([-(bb.min[0] + bb.max[0]) / 2, -(bb.min[1] + bb.max[1]) / 2, -bb.min[2]]))

    const mesh = model.getMesh()
    const { numProp, vertProperties, triVerts, runIndex, runOriginalID } = mesh
    const count = vertProperties.length / numProp
    const positions = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      positions[i * 3] = vertProperties[i * numProp]
      positions[i * 3 + 1] = vertProperties[i * numProp + 1]
      positions[i * 3 + 2] = vertProperties[i * numProp + 2]
    }
    const triPart = new Uint8Array(triVerts.length / 3)
    for (let r = 0; r < runOriginalID.length; r++) {
      const part = idToPart.get(runOriginalID[r]) ?? 0
      triPart.fill(part, runIndex[r] / 3, runIndex[r + 1] / 3)
    }

    return {
      positions,
      indices: new Uint32Array(triVerts),
      triPart,
      size: size3(model),
      warnings,
    }
  })
}
