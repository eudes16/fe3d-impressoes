type Vec3 = [number, number, number]

export const CUT_AXES = ["x", "y", "z"] as const
export type CutAxis = (typeof CUT_AXES)[number]

export type CutSettings = {
  axis: CutAxis
  /** Posição ao longo do eixo, em % da extensão da peça. */
  position: number
  /** Inclinação do plano, em graus. */
  tilt: number
}

export type Bounds = { min: Vec3; max: Vec3 }

export function boundsOf(positions: Float32Array): Bounds {
  const min: Vec3 = [Infinity, Infinity, Infinity]
  const max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      if (positions[i + k] < min[k]) min[k] = positions[i + k]
      if (positions[i + k] > max[k]) max[k] = positions[i + k]
    }
  }
  return { min, max }
}

/**
 * Plano de corte de uma peça: perpendicular ao eixo escolhido, na posição %
 * da caixa da peça, inclinado `tilt` graus (em torno de Y para os eixos X e
 * Z, em torno de X para o eixo Y). `size` é o lado do quadrado de prévia.
 */
export function cutPlane({ min, max }: Bounds, { axis, position, tilt }: CutSettings) {
  const k = CUT_AXES.indexOf(axis)
  const origin: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]
  origin[k] = min[k] + ((max[k] - min[k]) * position) / 100
  const a = (tilt * Math.PI) / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  const normal: Vec3 = axis === "x" ? [c, 0, -s] : axis === "y" ? [0, c, s] : [s, 0, c]
  const size = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) * 1.1
  return { origin, normal, size }
}
