import { BufferAttribute, BufferGeometry, DoubleSide, Ray, Vector3 } from "three"
import { MeshBVH } from "three-mesh-bvh"

import type { Piece } from "@/lib/split3mf/read3mf"

type Vec3 = [number, number, number]

/**
 * Mede a espessura do modelo: de um ponto da superfície, quanto dá para andar
 * para dentro (contra a normal) até sair do outro lado. Usa uma BVH, então
 * serve para centenas de milhares de consultas em malhas grandes.
 */
export class ThicknessProbe {
  private bvh: MeshBVH
  private ray = new Ray()

  constructor(piece: Piece) {
    const geometry = new BufferGeometry()
    geometry.setAttribute("position", new BufferAttribute(piece.positions, 3))
    // A BVH reordena o índice; usa uma cópia para não mexer na peça.
    geometry.setIndex(new BufferAttribute(new Uint32Array(piece.indices), 1))
    this.bvh = new MeshBVH(geometry)
  }

  /**
   * Menor espessura no centro e em 8 pontos de um círculo de raio `radius` em
   * volta de `p` (no plano tangente). Um ponto do círculo fora do modelo, ou
   * com a superfície mais de `drop` abaixo do plano (borda, degrau), conta
   * como espessura zero — é onde um pino vazaria pela lateral.
   */
  around(p: Vec3, n: Vec3, radius: number, drop: number): number {
    let min = this.inward(p, n)
    const helper: Vec3 = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]
    const u = new Vector3(...helper).cross(new Vector3(...n)).normalize()
    const v = new Vector3(...n).cross(u)
    for (let k = 0; k < 8 && min > 0; k++) {
      const a = (k * Math.PI) / 4
      const q = new Vector3(...p)
        .addScaledVector(u, Math.cos(a) * radius)
        .addScaledVector(v, Math.sin(a) * radius)
      // Começa `radius` acima do plano tangente e desce.
      this.ray.origin.copy(q).addScaledVector(new Vector3(...n), radius)
      this.ray.direction.set(-n[0], -n[1], -n[2])
      const hits = this.bvh
        .raycast(this.ray, DoubleSide)
        .map((h) => h.distance - radius)
        .sort((x, y) => x - y)
        .filter((d, i, all) => i === 0 || d - all[i - 1] > 1e-4)
      if (hits.length < 2 || hits[0] > drop) return 0
      min = Math.min(min, hits[1])
    }
    return min
  }

  /** O ponto está dentro do modelo? (paridade de cruzamentos de um raio) */
  contains(p: Vec3): boolean {
    this.ray.origin.set(p[0], p[1], p[2])
    // Direção "torta" para não passar exatamente por arestas alinhadas aos eixos.
    this.ray.direction.set(0.5773, 0.5774, 0.5775).normalize()
    const hits = this.bvh
      .raycast(this.ray, DoubleSide)
      .map((h) => h.distance)
      .sort((a, b) => a - b)
      .filter((d, i, all) => i === 0 || d - all[i - 1] > 1e-5)
    return hits.length % 2 === 1
  }

  /** Espessura em `p` ao longo de -`n` (n unitário). Infinity se não achar o outro lado. */
  inward(p: Vec3, n: Vec3): number {
    const start = 1e-3
    this.ray.origin.set(p[0] - n[0] * start, p[1] - n[1] * start, p[2] - n[2] * start)
    this.ray.direction.copy(new Vector3(-n[0], -n[1], -n[2]))
    const hit = this.bvh.raycastFirst(this.ray, DoubleSide)
    return hit ? hit.distance + start : Infinity
  }
}
