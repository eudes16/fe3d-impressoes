/**
 * Grade 2D de uma face plana (cortes, juntas), para achar onde cabe um
 * conector: célula = 1 dentro da face. `distance` dá, por célula, a distância
 * (mm) até a borda — o máximo é o ponto mais "folgado" da face.
 */
export class Grid {
  readonly cells: Uint8Array
  readonly nx: number
  readonly ny: number

  constructor(
    readonly minX: number,
    readonly minY: number,
    maxX: number,
    maxY: number,
    readonly h: number,
    dims?: [number, number]
  ) {
    this.nx = dims ? dims[0] : Math.max(1, Math.ceil((maxX - minX) / h) + 2)
    this.ny = dims ? dims[1] : Math.max(1, Math.ceil((maxY - minY) / h) + 2)
    this.cells = new Uint8Array(this.nx * this.ny)
  }

  /** Grade vazia com as mesmas dimensões. */
  blank() {
    return new Grid(this.minX, this.minY, 0, 0, this.h, [this.nx, this.ny])
  }

  /** Grade com ~`resolution` células no lado maior, envolvendo os pontos. */
  static around(points: ArrayLike<number>, resolution = 240) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (let i = 0; i < points.length; i += 2) {
      minX = Math.min(minX, points[i]); maxX = Math.max(maxX, points[i])
      minY = Math.min(minY, points[i + 1]); maxY = Math.max(maxY, points[i + 1])
    }
    const h = Math.max(0.05, Math.max(maxX - minX, maxY - minY) / resolution)
    return new Grid(minX - h, minY - h, maxX, maxY, h)
  }

  x(i: number) {
    return this.minX + (i + 0.5) * this.h
  }
  y(j: number) {
    return this.minY + (j + 0.5) * this.h
  }
  cellAt(x: number, y: number) {
    const i = Math.floor((x - this.minX) / this.h)
    const j = Math.floor((y - this.minY) / this.h)
    return i < 0 || j < 0 || i >= this.nx || j >= this.ny ? -1 : j * this.nx + i
  }

  /** Marca as células cujo centro cai no triângulo (x0 y0 x1 y1 x2 y2). */
  fillTriangle(t: ArrayLike<number>, o = 0, value = 1) {
    const [x0, y0, x1, y1, x2, y2] = [t[o], t[o + 1], t[o + 2], t[o + 3], t[o + 4], t[o + 5]]
    const i0 = Math.max(0, Math.floor((Math.min(x0, x1, x2) - this.minX) / this.h))
    const i1 = Math.min(this.nx - 1, Math.floor((Math.max(x0, x1, x2) - this.minX) / this.h))
    const j0 = Math.max(0, Math.floor((Math.min(y0, y1, y2) - this.minY) / this.h))
    const j1 = Math.min(this.ny - 1, Math.floor((Math.max(y0, y1, y2) - this.minY) / this.h))
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
    if (!area) return
    for (let j = j0; j <= j1; j++) {
      const y = this.y(j)
      for (let i = i0; i <= i1; i++) {
        const x = this.x(i)
        const w0 = ((x1 - x) * (y2 - y) - (x2 - x) * (y1 - y)) / area
        const w1 = ((x2 - x) * (y0 - y) - (x0 - x) * (y2 - y)) / area
        if (w0 >= -1e-9 && w1 >= -1e-9 && 1 - w0 - w1 >= -1e-9) this.cells[j * this.nx + i] = value
      }
    }
  }

  /** Marca o interior de polígonos (par-ímpar: furos ficam de fora). */
  fillPolygons(polys: [number, number][][]) {
    for (let j = 0; j < this.ny; j++) {
      const y = this.y(j)
      const xs: number[] = []
      for (const poly of polys) {
        for (let k = 0; k < poly.length; k++) {
          const [ax, ay] = poly[k]
          const [bx, by] = poly[(k + 1) % poly.length]
          if ((ay <= y && y < by) || (by <= y && y < ay)) xs.push(ax + ((y - ay) * (bx - ax)) / (by - ay))
        }
      }
      xs.sort((a, b) => a - b)
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const from = Math.max(0, Math.ceil((xs[k] - this.minX) / this.h - 0.5))
        const to = Math.min(this.nx - 1, Math.floor((xs[k + 1] - this.minX) / this.h - 0.5))
        for (let i = from; i <= to; i++) this.cells[j * this.nx + i] = 1
      }
    }
  }

  get area() {
    let n = 0
    for (const c of this.cells) n += c ? 1 : 0
    return n * this.h * this.h
  }

  /** Distância (mm, chanfro 3-4) de cada célula até a célula de fora mais próxima. */
  distance(): Float32Array {
    const { nx, ny } = this
    const d = new Float32Array(nx * ny)
    const BIG = 1e9
    for (let k = 0; k < d.length; k++) d[k] = this.cells[k] ? BIG : 0
    const relax = (k: number, other: number, cost: number) => {
      if (d[other] + cost < d[k]) d[k] = d[other] + cost
    }
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i
        if (!d[k]) continue
        if (i === 0 || j === 0 || i === nx - 1 || j === ny - 1) d[k] = 3
        if (i > 0) relax(k, k - 1, 3)
        if (j > 0) relax(k, k - nx, 3)
        if (i > 0 && j > 0) relax(k, k - nx - 1, 4)
        if (i < nx - 1 && j > 0) relax(k, k - nx + 1, 4)
      }
    }
    for (let j = ny - 1; j >= 0; j--) {
      for (let i = nx - 1; i >= 0; i--) {
        const k = j * nx + i
        if (!d[k]) continue
        if (i < nx - 1) relax(k, k + 1, 3)
        if (j < ny - 1) relax(k, k + nx, 3)
        if (i < nx - 1 && j < ny - 1) relax(k, k + nx + 1, 4)
        if (i > 0 && j < ny - 1) relax(k, k + nx - 1, 4)
      }
    }
    for (let k = 0; k < d.length; k++) d[k] = (d[k] / 3) * this.h
    return d
  }

  /**
   * Até `count` pontos bem espalhados com folga ≥ `clearance` até a borda:
   * o primeiro é o mais folgado; os seguintes maximizam a distância aos já
   * escolhidos (amostragem do ponto mais distante), a pelo menos `spacing`.
   */
  spread(count: number, clearance: number, spacing: number): [number, number][] {
    const dist = this.distance()
    const candidates: number[] = []
    for (let k = 0; k < dist.length; k++) if (dist[k] >= clearance) candidates.push(k)
    if (!candidates.length) return []
    let best = candidates[0]
    for (const k of candidates) if (dist[k] > dist[best]) best = k
    const at = (k: number): [number, number] => [this.x(k % this.nx), this.y(Math.floor(k / this.nx))]
    const chosen: [number, number][] = [at(best)]
    const nearest = new Float64Array(candidates.length).fill(Infinity)
    while (chosen.length < count) {
      const [cx, cy] = chosen[chosen.length - 1]
      let pick = -1
      let far = -1
      candidates.forEach((k, idx) => {
        const [x, y] = at(k)
        nearest[idx] = Math.min(nearest[idx], Math.hypot(x - cx, y - cy))
        if (nearest[idx] > far) [far, pick] = [nearest[idx], idx]
      })
      if (pick < 0 || far < spacing) break
      chosen.push(at(candidates[pick]))
    }
    return chosen
  }
}
