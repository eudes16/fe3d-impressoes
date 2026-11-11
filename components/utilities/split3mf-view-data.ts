import type { DisplayPiece, Vec3 } from "@/components/utilities/split3mf.worker"

/**
 * Embrulho para arrays grandes passados como props. Em desenvolvimento, o
 * React 19 registra as props que mudaram nas trilhas de desempenho com um
 * `for...in` — num Float32Array de milhões de posições isso trava a tela por
 * segundos a cada repintura. Campo privado não aparece no `for...in`.
 */
export class Hidden<T> {
  readonly #value: T
  constructor(value: T) {
    this.#value = value
  }
  get value() {
    return this.#value
  }
}

/** Peça para a tela, com os dados escondidos do React (ver `Hidden`) e a caixa em cache. */
export class ViewPiece {
  readonly #data: DisplayPiece
  #bounds: { min: Vec3; max: Vec3 } | null = null
  constructor(data: DisplayPiece) {
    this.#data = data
  }
  get id() {
    return this.#data.id
  }
  get name() {
    return this.#data.name
  }
  get positions() {
    return this.#data.positions
  }
  get extruders() {
    return this.#data.extruders
  }
  get baseExtruder() {
    return this.#data.baseExtruder
  }
  get axis() {
    return this.#data.axis
  }
  get bounds() {
    if (!this.#bounds) {
      const P = this.#data.positions
      const min: Vec3 = [Infinity, Infinity, Infinity]
      const max: Vec3 = [-Infinity, -Infinity, -Infinity]
      for (let i = 0; i < P.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          const v = P[i + k]
          if (v < min[k]) min[k] = v
          if (v > max[k]) max[k] = v
        }
      }
      this.#bounds = { min, max }
    }
    return this.#bounds
  }
}
