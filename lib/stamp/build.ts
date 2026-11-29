import type { CrossSection, Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"

import {
  drawingSection,
  meshData,
  signedArea,
  size3,
  withPool,
  type MeshData,
  type Size3,
} from "@/lib/cookie-cutter/build"
import type { Drawing } from "@/lib/cookie-cutter/drawing"

/**
 * Carimbo para docinho (fondant, pasta americana, brigadeiro).
 *
 * ORIENTAÇÃO DE IMPRESSÃO
 *  - Com cabo: peça única com o relevo na mesa e o cabo para cima. O carimbo é
 *    usado do jeito que sai da impressora, então o desenho NÃO é espelhado; a
 *    face do relevo fica lisa por ser a primeira camada.
 *  - Sem cabo: placa na mesa e relevo para cima. Para usar, a peça é virada —
 *    por isso o desenho é espelhado, e o docinho sai igual ao SVG.
 */
export const STAMP_SHAPES = ["circle", "square", "hexagon", "heart", "outline"] as const
export type StampShape = (typeof STAMP_SHAPES)[number]

export const STAMP_SHAPE_LABELS: Record<StampShape, string> = {
  circle: "Redondo",
  square: "Quadrado",
  hexagon: "Hexágono",
  heart: "Coração",
  outline: "Contorno do desenho",
}

export type StampParams = {
  shape: StampShape
  /** Tamanho da placa (mm): diâmetro, lado ou maior dimensão. */
  size: number
  /** Raio dos cantos do quadrado (mm). */
  corner: number
  /** Maior dimensão do desenho, em % do tamanho da placa. */
  artScale: number
  /** Só no formato "contorno": borda da placa em volta do desenho (mm). */
  margin: number

  plateThickness: number
  reliefHeight: number
  /** Aro em relevo na borda (mm de largura, 0 = sem aro). */
  rimWidth: number

  thicken: number
  minFeature: number
  /** Desenho rebaixado: o docinho fica com o desenho em alto-relevo. */
  invert: boolean

  handle: boolean
  handleHeight: number
  handleDiameter: number
}

export const DEFAULT_STAMP_PARAMS: StampParams = {
  shape: "circle",
  size: 35,
  corner: 3,
  artScale: 70,
  margin: 2,
  plateThickness: 3,
  reliefHeight: 1.5,
  rimWidth: 1,
  thicken: 0,
  minFeature: 0.5,
  invert: false,
  handle: true,
  handleHeight: 25,
  handleDiameter: 14,
}

export type StampResult = { stamp: MeshData; size: Size3; warnings: string[] }

const SEGMENTS = 96
/** Espaço entre o aro e o desenho (mm). */
const RIM_GAP = 0.8

function heart(size: number): Vec2[] {
  const pts: Vec2[] = []
  for (let i = 0; i < 160; i++) {
    const t = (i / 160) * Math.PI * 2
    pts.push([
      16 * Math.pow(Math.sin(t), 3),
      13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t),
    ])
  }
  // O coração paramétrico mede ~32 × 29 unidades.
  const f = size / 32
  const scaled = pts.map(([x, y]): Vec2 => [x * f, (y + 2.5) * f])
  return signedArea(scaled) < 0 ? scaled.reverse() : scaled
}

export function buildStamp(wasm: ManifoldToplevel, drawing: Drawing, p: StampParams): StampResult {
  const { CrossSection: CS, Manifold: M } = wasm
  const warnings: string[] = []

  return withPool((k) => {
    // 1. Desenho centralizado e escalado.
    let art = drawingSection(wasm, drawing, k)
    const b = art.bounds()
    const w = b.max[0] - b.min[0]
    const h = b.max[1] - b.min[1]
    if (!(Math.max(w, h) > 0)) throw new Error("O desenho não tem área.")
    const artMax = p.shape === "outline" ? p.size - 2 * p.margin : (p.size * p.artScale) / 100
    if (artMax <= 0) throw new Error("Borda grande demais para o tamanho do carimbo.")
    art = k(art.translate([-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2]))
    art = k(art.scale(artMax / Math.max(w, h)))
    if (!p.handle) art = k(art.mirror([1, 0]))

    // 2. Placa.
    let plate: CrossSection
    switch (p.shape) {
      case "circle":
        plate = k(CS.circle(p.size / 2, SEGMENTS))
        break
      case "hexagon":
        plate = k(CS.circle(p.size / 2, 6))
        break
      case "square": {
        const c = Math.min(Math.max(p.corner, 0), p.size / 2 - 0.1)
        plate = k(CS.square(p.size - 2 * c, true))
        if (c > 0) plate = k(plate.offset(c, "Round", 2, SEGMENTS))
        break
      }
      case "heart":
        plate = k(new CS([heart(p.size)], "NonZero"))
        break
      case "outline": {
        const outers = art.toPolygons().filter((poly) => signedArea(poly) > 0)
        plate = k(k(new CS(outers, "NonZero")).offset(p.margin, "Round", 2, SEGMENTS))
        break
      }
    }

    // 3. Relevo: desenho recortado na área útil + aro.
    const rim = p.rimWidth > 0 ? k(plate.subtract(k(plate.offset(-p.rimWidth, "Round", 2, SEGMENTS)))) : null
    const inset = rim ? p.rimWidth + RIM_GAP : 0.3
    const area = k(plate.offset(-inset, "Round", 2, SEGMENTS))
    if (area.isEmpty()) throw new Error("Aro largo demais para o tamanho do carimbo.")
    const lines = p.thicken > 0 ? k(art.offset(p.thicken / 2, "Round", 2, SEGMENTS)) : art
    let relief = p.invert ? k(area.subtract(lines)) : k(lines.intersect(area))
    if (p.minFeature > 0 && !relief.isEmpty()) {
      const r = p.minFeature / 2
      relief = k(k(relief.offset(-r, "Round", 2, SEGMENTS)).offset(r, "Round", 2, SEGMENTS))
    }
    if (relief.isEmpty()) {
      warnings.push(
        "O desenho sumiu do relevo: aumente o desenho, engrosse os traços ou reduza a largura mínima."
      )
    }
    if (p.shape !== "outline" && !p.invert) {
      const ab = art.bounds()
      const pb = area.bounds()
      if (ab.min[0] < pb.min[0] || ab.max[0] > pb.max[0] || ab.min[1] < pb.min[1] || ab.max[1] > pb.max[1]) {
        warnings.push("Parte do desenho passa da borda e foi cortada. Reduza o tamanho do desenho.")
      }
    }
    const reliefAll = rim ? k(relief.add(rim)) : relief

    // 4. Sólidos.
    const solids: Manifold[] = []
    const rH = p.reliefHeight
    const plateZ = p.handle ? rH : 0
    solids.push(k(k(plate.extrude(p.plateThickness)).translate([0, 0, plateZ])))
    if (!reliefAll.isEmpty()) {
      const reliefZ = p.handle ? 0 : p.plateThickness
      solids.push(k(k(reliefAll.extrude(rH)).translate([0, 0, reliefZ])))
    }

    if (p.handle) {
      // Cabo "cogumelo": base alargada, pescoço, cone a 45° e tampo.
      const pb = plate.bounds()
      const fit = Math.min(pb.max[0] - pb.min[0], pb.max[1] - pb.min[1]) / 2
      const topR = Math.min(p.handleDiameter / 2, fit)
      const neckR = Math.max(topR * 0.55, 2.5)
      const flareR = Math.min(neckR * 1.6, fit)
      const flareH = Math.max(flareR - neckR, 0)
      const coneH = Math.max(topR - neckR, 0)
      const capH = Math.min(4, p.handleHeight / 4)
      const neckH = Math.max(p.handleHeight - flareH - coneH - capH, 1)
      if (p.handleHeight < flareH + coneH + capH + 1) {
        warnings.push("Cabo baixo para o diâmetro escolhido: o pescoço foi ajustado ao mínimo.")
      }
      const z0 = plateZ + p.plateThickness
      const segs = 64
      const pieces: Manifold[] = []
      let z = z0
      if (flareH > 0) {
        pieces.push(k(k(M.cylinder(flareH, flareR, neckR, segs)).translate([0, 0, z])))
        z += flareH
      }
      pieces.push(k(k(M.cylinder(neckH, neckR, neckR, segs)).translate([0, 0, z])))
      z += neckH
      if (coneH > 0) {
        pieces.push(k(k(M.cylinder(coneH, neckR, topR, segs)).translate([0, 0, z])))
        z += coneH
      }
      pieces.push(k(k(M.cylinder(capH, topR, topR, segs)).translate([0, 0, z])))
      // Centro do cabo no centro da placa (formas assimétricas).
      const cx = (pb.min[0] + pb.max[0]) / 2
      const cy = (pb.min[1] + pb.max[1]) / 2
      for (const piece of pieces) solids.push(k(piece.translate([cx, cy, 0])))
    }

    const stamp = k(M.union(solids))
    return { stamp: meshData(stamp), size: size3(stamp), warnings }
  })
}
