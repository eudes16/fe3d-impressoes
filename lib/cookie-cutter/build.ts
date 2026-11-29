import type { CrossSection, Manifold, ManifoldToplevel, SimplePolygon, Vec2 } from "manifold-3d"

import type { Drawing } from "@/lib/cookie-cutter/drawing"

/**
 * Cortador de biscoito com marcador, a partir de um desenho 2D.
 *
 * ORIENTAÇÃO DE IMPRESSÃO
 *  - Cortador: aba na mesa, fio de corte para cima.
 *  - Marcador: placa na mesa, relevo para cima.
 * Para usar, as duas peças são viradas — então o biscoito sai espelhado em
 * relação ao que se vê impresso. Com `readable`, as peças já saem espelhadas
 * para o biscoito ficar igual ao desenho (importa para texto e formas
 * assimétricas). O marcador cabe dentro do cortador com a folga indicada.
 */
export type CutterParams = {
  /** Tamanho final (mm) da dimensão escolhida em `measure`. */
  size: number
  measure: "max" | "width" | "height"
  /** "outline" segue o desenho; "hull" usa a envoltória convexa. */
  contour: "outline" | "hull"
  /** Fecha recortes do contorno mais estreitos que 2× este valor (mm). */
  smooth: number
  readable: boolean

  totalHeight: number
  wall: number
  bladeHeight: number
  bladeThickness: number
  flangeWidth: number
  flangeHeight: number

  marker: boolean
  /** Folga entre o marcador e a face interna do cortador (mm). */
  clearance: number
  plateThickness: number
  reliefHeight: number
  /** Faixa sem relevo junto à borda do marcador (mm). */
  margin: number
  /** Engrossa os traços do desenho (mm, soma nos dois lados). */
  thicken: number
  /** Relevo mais fino que isto é descartado (mm). */
  minFeature: number
  /** Relevo no fundo, desenho rebaixado. */
  invert: boolean
}

export const DEFAULT_CUTTER_PARAMS: CutterParams = {
  size: 70,
  measure: "max",
  contour: "outline",
  smooth: 0,
  readable: true,
  totalHeight: 15,
  wall: 1.2,
  bladeHeight: 4,
  bladeThickness: 0.8,
  flangeWidth: 4,
  flangeHeight: 2,
  marker: true,
  clearance: 0.6,
  plateThickness: 2,
  reliefHeight: 3,
  margin: 1.5,
  thicken: 0,
  minFeature: 0.8,
  invert: false,
}

export type MeshData = { positions: Float32Array; indices: Uint32Array }
export type Size3 = [number, number, number]

export type CutterResult = {
  cutter: MeshData
  marker: MeshData | null
  cutterSize: Size3
  markerSize: Size3 | null
  warnings: string[]
}

const SEGMENTS = 64
/** Distância entre o cortador e o marcador na mesa (mm). */
const GAP = 8

export function signedArea(poly: readonly Vec2[]) {
  let a = 0
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i]
    const [x2, y2] = poly[(i + 1) % poly.length]
    a += x1 * y2 - x2 * y1
  }
  return a / 2
}

const ccw = (poly: Vec2[]) => (signedArea(poly) < 0 ? poly.slice().reverse() : poly)

/** Polígono de uma linha grossa: um retângulo por segmento + um disco em cada vértice. */
function strokePolygons(pts: Vec2[], closed: boolean, width: number): SimplePolygon[] {
  const r = width / 2
  const polys: SimplePolygon[] = []
  const disc = (c: Vec2): Vec2[] =>
    Array.from({ length: 16 }, (_, i): Vec2 => {
      const t = (i / 16) * Math.PI * 2
      return [c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)]
    })
  const n = pts.length
  const segments = closed ? n : n - 1
  for (let i = 0; i < segments; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % n]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (len < 1e-9) continue
    const nx = (-(b[1] - a[1]) / len) * r
    const ny = ((b[0] - a[0]) / len) * r
    polys.push(
      ccw([
        [a[0] + nx, a[1] + ny],
        [a[0] - nx, a[1] - ny],
        [b[0] - nx, b[1] - ny],
        [b[0] + nx, b[1] + ny],
      ])
    )
  }
  for (const p of pts) polys.push(disc(p))
  return polys
}

export function meshData(m: Manifold): MeshData {
  const mesh = m.getMesh()
  const { numProp, vertProperties, triVerts } = mesh
  const count = vertProperties.length / numProp
  const positions = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    positions[i * 3] = vertProperties[i * numProp]
    positions[i * 3 + 1] = vertProperties[i * numProp + 1]
    positions[i * 3 + 2] = vertProperties[i * numProp + 2]
  }
  return { positions, indices: new Uint32Array(triVerts) }
}

export function size3(m: Manifold): Size3 {
  const { min, max } = m.boundingBox()
  return [max[0] - min[0], max[1] - min[1], max[2] - min[2]]
}

/** Objetos do wasm criados passam por `k`, que os libera no fim. */
export type Keep = <T extends { delete(): void }>(x: T) => T

/** Desenho (preenchimentos + traços com a largura do SVG) como uma área 2D. */
export function drawingSection(wasm: ManifoldToplevel, drawing: Drawing, k: Keep): CrossSection {
  const CS = wasm.CrossSection
  const parts: CrossSection[] = []
  for (const f of drawing.fills) {
    parts.push(k(new CS(f.contours as Vec2[][], f.evenOdd ? "EvenOdd" : "NonZero")))
  }
  for (const s of drawing.strokes) {
    const polys = s.lines.flatMap((l) =>
      l.pts.length >= 2 ? strokePolygons(l.pts as Vec2[], l.closed, s.width) : []
    )
    if (polys.length) parts.push(k(new CS(polys, "NonZero")))
  }
  if (parts.length === 0) throw new Error("O SVG não tem formas preenchidas nem traços visíveis.")
  const art = parts.length === 1 ? parts[0] : k(CS.union(parts))
  if (art.isEmpty()) throw new Error("O SVG não tem formas preenchidas nem traços visíveis.")
  return art
}

/** Executa `fn` liberando no fim todo objeto do wasm registrado com `k`. */
export function withPool<T>(fn: (k: Keep) => T): T {
  const pool: { delete(): void }[] = []
  const k: Keep = (x) => {
    pool.push(x)
    return x
  }
  try {
    return fn(k)
  } finally {
    for (const o of pool) {
      try {
        o.delete()
      } catch {
        // já liberado
      }
    }
  }
}

export function buildCookieCutter(
  wasm: ManifoldToplevel,
  drawing: Drawing,
  p: CutterParams
): CutterResult {
  const { CrossSection: CS, Manifold: M } = wasm
  // Objetos do wasm não são coletados pelo GC: tudo passa por `k` e é
  // liberado no fim.
  const pool: { delete(): void }[] = []
  const k = <T extends { delete(): void }>(x: T): T => {
    pool.push(x)
    return x
  }
  const warnings: string[] = []

  try {
    // 1. Desenho como área 2D (preenchimentos + traços engrossados).
    let art = drawingSection(wasm, drawing, k)

    // 2. Centraliza, escala e espelha.
    const b = art.bounds()
    const w = b.max[0] - b.min[0]
    const h = b.max[1] - b.min[1]
    const ref = p.measure === "width" ? w : p.measure === "height" ? h : Math.max(w, h)
    if (!(ref > 0)) throw new Error("O desenho não tem área.")
    const f = p.size / ref
    art = k(art.translate([-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2]))
    art = k(art.scale(f))
    if (p.readable) art = k(art.mirror([1, 0]))

    // 3. Contorno: só os contornos externos (furos preenchidos).
    let contour: CrossSection
    if (p.contour === "hull") {
      contour = k(art.hull())
    } else {
      const outers = art.toPolygons().filter((poly) => signedArea(poly) > 0)
      contour = k(new CS(outers, "NonZero"))
    }
    if (p.smooth > 0) {
      contour = k(k(contour.offset(p.smooth, "Round", 2, SEGMENTS)).offset(-p.smooth, "Round", 2, SEGMENTS))
    }
    contour = k(contour.simplify(0.005))

    // 4. Cortador: a face interna da lâmina coincide com o contorno.
    const ring = (d: number) => k(k(contour.offset(d, "Round", 2, SEGMENTS)).subtract(contour))
    const flangeH = Math.min(p.flangeHeight, p.totalHeight)
    const bladeH = Math.min(Math.max(p.bladeHeight, 0), p.totalHeight - flangeH)
    const wallH = p.totalHeight - bladeH
    const solids: Manifold[] = [k(ring(p.wall).extrude(wallH))]
    if (bladeH > 0) {
      solids.push(k(k(ring(Math.min(p.bladeThickness, p.wall)).extrude(bladeH)).translate([0, 0, wallH])))
    }
    if (p.flangeWidth > 0 && flangeH > 0) {
      solids.push(k(ring(p.wall + p.flangeWidth).extrude(flangeH)))
    }
    const cutter = solids.length === 1 ? solids[0] : k(M.union(solids))
    const cutterBox = cutter.boundingBox()

    // 5. Marcador: placa um pouco menor que o contorno + relevo do desenho.
    let marker: Manifold | null = null
    if (p.marker) {
      const plate = k(contour.offset(-p.clearance, "Round", 2, SEGMENTS))
      if (plate.isEmpty()) {
        warnings.push("Folga grande demais para o tamanho: o marcador ficou vazio.")
      } else {
        const area = k(contour.offset(-(p.clearance + p.margin), "Round", 2, SEGMENTS))
        const lines = p.thicken > 0 ? k(art.offset(p.thicken / 2, "Round", 2, SEGMENTS)) : art
        let relief = p.invert ? k(area.subtract(lines)) : k(lines.intersect(area))
        // Abertura morfológica: some com filetes mais finos que minFeature.
        if (p.minFeature > 0 && !relief.isEmpty()) {
          const r = p.minFeature / 2
          relief = k(k(relief.offset(-r, "Round", 2, SEGMENTS)).offset(r, "Round", 2, SEGMENTS))
        }
        const solidsM: Manifold[] = [k(plate.extrude(p.plateThickness))]
        if (relief.isEmpty()) {
          warnings.push(
            "O marcador ficou sem relevo. Reduza a margem da borda, engrosse os traços ou use um SVG com detalhes internos."
          )
        } else if (p.reliefHeight > 0) {
          solidsM.push(k(k(relief.extrude(p.reliefHeight)).translate([0, 0, p.plateThickness])))
        }
        const joined = solidsM.length === 1 ? solidsM[0] : k(M.union(solidsM))
        const mb = joined.boundingBox()
        marker = k(joined.translate([cutterBox.max[0] - mb.min[0] + GAP, 0, 0]))
      }
    }

    return {
      cutter: meshData(cutter),
      marker: marker ? meshData(marker) : null,
      cutterSize: size3(cutter),
      markerSize: marker ? size3(marker) : null,
      warnings,
    }
  } finally {
    for (const o of pool) {
      try {
        o.delete()
      } catch {
        // já liberado
      }
    }
  }
}
