import type { ManifoldToplevel, Vec2 } from "manifold-3d"

import { isSimplePolygon, keep, normalize, planeBasis, release, signedArea, type Ctx } from "@/lib/split3mf/geom"
import { boundsOf } from "@/lib/split3mf/plane"
import type { Piece } from "@/lib/split3mf/read3mf"
import { MIN_PART_VOLUME, inheritPaint, pieceManifold, toPiece, type SplitPart } from "@/lib/split3mf/split"

type Vec3 = [number, number, number]
export type SketchRay = { origin: Vec3; direction: Vec3 }

/** Douglas-Peucker: tira os pontos quase alinhados do traço à mão. */
function simplify(pts: [number, number][], eps: number): [number, number][] {
  if (pts.length < 3) return pts
  const [ax, ay] = pts[0]
  const [bx, by] = pts[pts.length - 1]
  const len = Math.hypot(bx - ax, by - ay) || 1
  let worst = 0
  let index = 0
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / len
    if (d > worst) [worst, index] = [d, i]
  }
  if (worst <= eps) return [pts[0], pts[pts.length - 1]]
  return [...simplify(pts.slice(0, index + 1), eps).slice(0, -1), ...simplify(pts.slice(index), eps)]
}

/**
 * Corta as peças pela linha desenhada na tela: a linha, estendida além das
 * pontas, separa a vista em dois lados; o sólido de um lado (ao longo dos
 * raios da câmera, atravessando a peça toda) divide a malha.
 * `offsets` = deslocamento de cada peça na tela (peças afastadas).
 */
export function sketchCut(
  wasm: ManifoldToplevel,
  pieces: Piece[],
  offsets: (Vec3 | null)[],
  rays: SketchRay[],
  onProgress: (stage: string) => void = () => {}
): { replaced: Map<number, SplitPart[]>; warnings: string[] } {
  if (rays.length < 2) throw new Error("Desenhe uma linha atravessando a peça.")
  const eye = rays[0].origin
  const forward = normalize(
    rays.reduce<Vec3>((s, r) => {
      const d = normalize(r.direction)
      return [s[0] + d[0], s[1] + d[1], s[2] + d[2]]
    }, [0, 0, 0])
  )
  const [u, v] = planeBasis(forward)
  // Cada raio vira um ponto no plano a 1 de distância do olho (tangentes).
  let line: [number, number][] = rays.map(({ direction: d }) => {
    const f = d[0] * forward[0] + d[1] * forward[1] + d[2] * forward[2]
    return [(d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / f, (d[0] * v[0] + d[1] * v[1] + d[2] * v[2]) / f]
  })
  const span = Math.max(...line.map(([x, y]) => Math.hypot(x - line[0][0], y - line[0][1])))
  if (span < 1e-4) throw new Error("A linha ficou curta demais.")
  line = simplify(line, span * 0.004)

  // Estende as pontas e fecha o polígono por um dos lados.
  const FAR = 6
  const extend = (p: [number, number], q: [number, number]): [number, number] => {
    const dx = p[0] - q[0], dy = p[1] - q[1]
    const len = Math.hypot(dx, dy) || 1
    return [p[0] + (dx / len) * FAR, p[1] + (dy / len) * FAR]
  }
  const start = extend(line[0], line[1])
  const end = extend(line[line.length - 1], line[line.length - 2])
  const cx = end[0] - start[0], cy = end[1] - start[1]
  const clen = Math.hypot(cx, cy) || 1
  const side: [number, number] = [(-cy / clen) * FAR * 2, (cx / clen) * FAR * 2]
  let polygon: [number, number][] = [start, ...line, end, [end[0] + side[0], end[1] + side[1]], [start[0] + side[0], start[1] + side[1]]]
  if (!isSimplePolygon(polygon)) throw new Error("A linha se cruza. Desenhe um traço sem voltas.")
  if (signedArea(polygon) < 0) polygon = polygon.reverse()

  const ctx: Ctx = { wasm, trash: [] }
  const warnings: string[] = []
  const replaced = new Map<number, SplitPart[]>()
  try {
    const cap = wasm.triangulate([polygon.map(([x, y]) => [x, y] as Vec2)])
    pieces.forEach((piece, index) => {
      const offset = offsets[index]
      if (!offset) return // oculta
      onProgress(`Cortando ${piece.name}`)
      // Profundidade: a peça inteira entre o plano perto e o longe.
      const { min, max } = boundsOf(piece.positions)
      const c: Vec3 = [(min[0] + max[0]) / 2 + offset[0], (min[1] + max[1]) / 2 + offset[1], (min[2] + max[2]) / 2 + offset[2]]
      const radius = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2 + 1
      const along = (c[0] - eye[0]) * forward[0] + (c[1] - eye[1]) * forward[1] + (c[2] - eye[2]) * forward[2]
      const near = Math.max(along - radius * 1.5, radius * 1e-3)
      const far = along + radius * 1.5
      const m = polygon.length
      const verts = new Float32Array(m * 6)
      polygon.forEach(([x, y], i) => {
        for (const [k, depth] of [[0, near], [1, far]] as const) {
          for (let a = 0; a < 3; a++) {
            // Ponto no espaço da peça (sem o deslocamento da tela).
            verts[(k * m + i) * 3 + a] = eye[a] + (forward[a] + u[a] * x + v[a] * y) * depth - offset[a]
          }
        }
      })
      const tris: number[] = []
      // u × v = forward: o polígono anti-horário em (u, v) olha para o olho;
      // a tampa de perto aponta contra forward, a de longe a favor.
      for (const [a, b, cc] of cap) tris.push(cc, b, a, m + a, m + b, m + cc)
      for (let i = 0; i < m; i++) {
        const j = (i + 1) % m
        tris.push(i, j, m + j, i, m + j, m + i)
      }
      let solid
      try {
        const mesh = new wasm.Mesh({ numProp: 3, vertProperties: verts, triVerts: Uint32Array.from(tris) })
        mesh.merge()
        solid = keep(ctx, new wasm.Manifold(mesh))
        if (solid.volume() < 0) throw new Error()
      } catch {
        throw new Error("Não consegui montar o corte a partir dessa linha. Tente um traço mais simples.")
      }
      const { m: body, id } = pieceManifold(ctx, piece)
      const [inside, outside] = body.split(solid)
      keep(ctx, inside)
      keep(ctx, outside)
      if (inside.isEmpty() || outside.isEmpty()) return
      const paint = inheritPaint(piece, id)
      const parts: SplitPart[] = []
      for (const [half, label, sign] of [[inside, "A", 1], [outside, "B", -1]] as const) {
        const fragments = half.decompose().map((f) => keep(ctx, f)).filter((f) => f.volume() >= MIN_PART_VOLUME)
        fragments.forEach((f, i) => {
          const suffix = fragments.length > 1 ? `${label}${i + 1}` : label
          const axis = normalize([u[0] * side[0] + v[0] * side[1], u[1] * side[0] + v[1] * side[1], u[2] * side[0] + v[2] * side[1]].map((x) => x * sign) as Vec3)
          parts.push({
            ...toPiece(f, { id: `${piece.id}.${suffix}`, name: `${piece.name} (${suffix})`, baseExtruder: piece.baseExtruder }, paint),
            axis,
          })
        })
      }
      if (parts.length >= 2) replaced.set(index, parts)
    })
    if (!replaced.size) warnings.push("A linha não atravessou nenhuma peça visível.")
    return { replaced, warnings }
  } finally {
    release(ctx)
  }
}
