import type { Manifold, ManifoldToplevel, Mat4 } from "manifold-3d"

import { addScaled, dot, keep, normalize, planeBasis, release, sub, type Ctx } from "@/lib/split3mf/geom"
import type { Bounds } from "@/lib/split3mf/plane"
import { Grid } from "@/lib/split3mf/raster"
import { CUT_FACE, type Piece } from "@/lib/split3mf/read3mf"
import { MIN_PART_VOLUME, inheritPaint, pieceManifold, toPiece, type MeshGL, type SplitPart } from "@/lib/split3mf/split"

type Vec3 = [number, number, number]

export type FitPlane = { axis: 0 | 1 | 2; value: number }

export type PrinterPreset = { name: string; size: [number, number, number] }

/** Volume de impressão (mm) de impressoras comuns. */
export const PRINTER_PRESETS: PrinterPreset[] = [
  { name: "Anycubic Kobra S1", size: [250, 250, 250] },
  { name: "Anycubic Kobra 3", size: [250, 250, 260] },
  { name: "Anycubic Kobra 2 Max", size: [420, 420, 500] },
  { name: "Bambu Lab A1", size: [256, 256, 256] },
  { name: "Bambu Lab A1 mini", size: [180, 180, 180] },
  { name: "Bambu Lab P1S / P1P / X1C", size: [256, 256, 256] },
  { name: "Bambu Lab H2D", size: [350, 320, 325] },
  { name: "Creality Ender-3 V3", size: [220, 220, 250] },
  { name: "Creality K1 / K1C", size: [220, 220, 250] },
  { name: "Creality K1 Max", size: [300, 300, 300] },
  { name: "Creality K2 Plus", size: [350, 350, 350] },
  { name: "Elegoo Neptune 4 Pro", size: [225, 225, 265] },
  { name: "Elegoo Centauri Carbon", size: [256, 256, 256] },
  { name: "Prusa MK4 / MK4S", size: [250, 210, 220] },
  { name: "Prusa Core One", size: [250, 220, 270] },
  { name: "Prusa MINI+", size: [180, 180, 180] },
  { name: "Qidi Q1 Pro", size: [245, 245, 240] },
  { name: "Qidi Plus4", size: [305, 305, 280] },
  { name: "Voron 2.4 (350)", size: [350, 350, 340] },
]

/**
 * Planos que dividem a caixa em pedaços que cabem no volume (menos a margem
 * nas bordas da mesa), igualmente espaçados em cada eixo.
 */
export function suggestPlanes({ min, max }: Bounds, bed: [number, number, number], margin: number): FitPlane[] {
  const planes: FitPlane[] = []
  for (const axis of [0, 1, 2] as const) {
    const usable = Math.max(1, bed[axis] - (axis === 2 ? 0 : 2 * margin))
    const extent = max[axis] - min[axis]
    const n = Math.ceil((extent - 1e-6) / usable)
    for (let i = 1; i < n; i++) planes.push({ axis, value: min[axis] + (extent * i) / n })
  }
  return planes
}

export type FitParams = {
  connectors: boolean
  /** Área de face de corte por conector (cm²); até 9 por face. */
  cm2PerConnector: number
  /** Lado da base quadrada do conector (mm). */
  size: number
  /** Altura de cada pirâmide (mm). */
  height: number
  /** Folga do rebaixo, por lado (mm). */
  tolerance: number
}

const MAX_PER_FACE = 9

/** Duas pirâmides de base quadrada unidas pela base, centradas em `c` no plano (n). */
function diamond(ctx: Ctx, c: Vec3, n: Vec3, u: Vec3, v: Vec3, side: number, height: number) {
  const h = side / 2
  const pts: Vec3[] = [
    addScaled(addScaled(c, u, h), v, h),
    addScaled(addScaled(c, u, -h), v, h),
    addScaled(addScaled(c, u, -h), v, -h),
    addScaled(addScaled(c, u, h), v, -h),
    addScaled(c, n, height),
    addScaled(c, n, -height),
  ]
  return keep(ctx, ctx.wasm.Manifold.hull(pts))
}

/** Seções do corte de `m` no plano: polígonos em (u, v). */
function sections(ctx: Ctx, m: Manifold, origin: Vec3, n: Vec3, u: Vec3, v: Vec3) {
  const inverse = [
    u[0], v[0], n[0], 0,
    u[1], v[1], n[1], 0,
    u[2], v[2], n[2], 0,
    -dot(u, origin), -dot(v, origin), -dot(n, origin), 1,
  ] as Mat4
  const moved = keep(ctx, m.transform(inverse))
  const slice = moved.slice(0)
  const out: [number, number][][][] = []
  for (const part of slice.decompose()) {
    out.push(part.toPolygons().map((poly) => poly.map(([x, y]) => [x, y] as [number, number])))
    part.delete()
  }
  slice.delete()
  return out
}

/**
 * Corta as peças pelos planos, um de cada vez, e põe conectores (losangos
 * impressos à parte) em cada junta: um por `cm2PerConnector` de face, até 9,
 * espalhados, com rebaixo dos dois lados.
 */
export function fitCut(
  wasm: ManifoldToplevel,
  pieces: Piece[],
  planes: FitPlane[],
  params: FitParams,
  onProgress: (stage: string) => void = () => {}
): { pieces: SplitPart[]; warnings: string[] } {
  const ctx: Ctx = { wasm, trash: [] }
  const warnings: string[] = []
  try {
    // Cada peça vira um Manifold; a pintura volta pela origem de cada face.
    const sources = new Map<number, { piece: Piece; paint: ReturnType<typeof inheritPaint> }>()
    let parts: Manifold[] = pieces.map((p) => {
      const { m, id } = pieceManifold(ctx, p)
      sources.set(id, { piece: p, paint: inheritPaint(p, id) })
      return m
    })
    const connectors: Manifold[] = []
    let skipped = 0

    planes.forEach((plane, index) => {
      onProgress(`Cortando (${index + 1}/${planes.length})`)
      const n: Vec3 = [0, 0, 0]
      n[plane.axis] = 1
      const origin: Vec3 = [0, 0, 0]
      origin[plane.axis] = plane.value
      const [u, v] = planeBasis(n)
      const next: Manifold[] = []
      for (const m of parts) {
        const box = m.boundingBox()
        if (box.min[plane.axis] >= plane.value - 1e-4 || box.max[plane.axis] <= plane.value + 1e-4) {
          next.push(m)
          continue
        }
        const [above, below] = m.splitByPlane(n, plane.value)
        keep(ctx, above)
        keep(ctx, below)
        if (above.isEmpty() || below.isEmpty()) {
          next.push(m)
          continue
        }
        let up: Manifold = above
        let down: Manifold = below
        if (params.connectors) {
          const recesses: Manifold[] = []
          const reach = Math.min(above.boundingBox().max[plane.axis] - plane.value, plane.value - below.boundingBox().min[plane.axis])
          for (const polys of sections(ctx, m, origin, n, u, v)) {
            const flat = polys.flat()
            const grid = Grid.around(flat.flat())
            grid.fillPolygons(polys)
            const areaCm2 = grid.area / 100
            const count = Math.min(MAX_PER_FACE, Math.max(1, Math.ceil(areaCm2 / params.cm2PerConnector)))
            let height = Math.min(params.height, reach * 0.45)
            let side = Math.min(params.size, height * 0.75)
            let points: [number, number][] = []
            for (let attempt = 0; attempt < 4 && side >= 3; attempt++) {
              points = grid.spread(count, (side / 2) * Math.SQRT2 + params.tolerance + 1.5, side * 1.6)
              if (points.length) break
              side *= 0.7
              height *= 0.7
            }
            if (!points.length || side < 3) {
              skipped++
              continue
            }
            for (const [x, y] of points) {
              const c = addScaled(addScaled(origin, u, x), v, y)
              connectors.push(diamond(ctx, c, n, u, v, side, height))
              recesses.push(diamond(ctx, c, n, u, v, side + 2 * params.tolerance, height + params.tolerance))
            }
          }
          if (recesses.length) {
            const all = recesses.length === 1 ? recesses[0] : keep(ctx, wasm.Manifold.union(recesses))
            up = keep(ctx, up.subtract(all))
            down = keep(ctx, down.subtract(all))
          }
        }
        for (const side of [up, down]) {
          for (const f of side.decompose()) {
            keep(ctx, f)
            if (f.volume() >= MIN_PART_VOLUME) next.push(f)
          }
        }
      }
      parts = next
    })
    if (skipped) warnings.push(`${skipped} junta(s) pequena(s) ou fina(s) demais ficaram sem conector.`)

    onProgress("Gerando as malhas")
    const paintFor = (mesh: MeshGL, t: number, run: number) => {
      const source = sources.get(mesh.runOriginalID[run])
      return source ? source.paint(mesh, t, run) : CUT_FACE
    }
    const base = pieces[0]?.baseExtruder ?? 1
    const center = (m: Manifold): Vec3 => {
      const b = m.boundingBox()
      return [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2]
    }
    const all = parts.map(center)
    const middle: Vec3 = [0, 1, 2].map((k) => all.reduce((s, c) => s + c[k], 0) / (all.length || 1)) as Vec3
    const out: SplitPart[] = parts.map((m, i) => {
      // Cor base da peça: a da origem com mais triângulos nela.
      const mesh = m.getMesh()
      const votes = new Map<number, number>()
      for (let r = 0; r + 1 < mesh.runIndex.length; r++) {
        const s = sources.get(mesh.runOriginalID[r])
        if (s) votes.set(s.piece.baseExtruder, (votes.get(s.piece.baseExtruder) ?? 0) + mesh.runIndex[r + 1] - mesh.runIndex[r])
      }
      const extruder = [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? base
      const piece = toPiece(m, { id: `fit.${i}`, name: `Parte ${i + 1}`, baseExtruder: extruder }, paintFor)
      return { ...piece, axis: normalize(sub(center(m), middle)) }
    })
    connectors.forEach((m, i) => {
      const piece = toPiece(m, { id: `fit.c${i}`, name: `Conector ${i + 1}`, baseExtruder: base }, () => null)
      out.push({ ...piece, axis: [0, 0, 1] })
    })
    return { pieces: out, warnings }
  } finally {
    release(ctx)
  }
}
