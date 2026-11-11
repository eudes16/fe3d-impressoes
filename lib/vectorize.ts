import ImageTracer, { type TraceColor, type TraceOptions } from "imagetracerjs"

export const VECTORIZE_MODES = ["color", "mono", "detailed"] as const
export type VectorizeMode = (typeof VECTORIZE_MODES)[number]

export const VECTORIZE_MODE_LABELS: Record<VectorizeMode, string> = {
  color: "Logo / ilustração",
  mono: "Preto e branco",
  detailed: "Detalhado",
}

export type VectorizeOptions = {
  mode: VectorizeMode
  /** Quantidade de cores da paleta (modos color/detailed). */
  colors: number
  /** Limiar 0–255 do preto e branco: abaixo vira preto. */
  threshold: number
  /** Manchas com menos pixels que isso são descartadas. */
  despeckle: number
  /** Raio do desfoque antes de traçar (0 = nenhum); suaviza ruído de JPEG. */
  smooth: number
  /** Remove a cor do fundo (a dos cantos da imagem) e as áreas transparentes. */
  removeBackground: boolean
}

export type VectorizeResult = { svg: string; paths: number; colors: number }

type Pixels = { width: number; height: number; data: Uint8ClampedArray }

const BLACK: TraceColor = { r: 0, g: 0, b: 0, a: 255 }
const WHITE: TraceColor = { r: 255, g: 255, b: 255, a: 255 }

/** Escala de cinza + limiar; transparente vira branco (fundo). */
function toMonochrome(img: Pixels, threshold: number): Pixels {
  const data = new Uint8ClampedArray(img.data)
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3] / 255
    // Compõe sobre branco antes de medir a luminância.
    const lum =
      (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) * alpha + 255 * (1 - alpha)
    const v = lum < threshold ? 0 : 255
    data[i] = data[i + 1] = data[i + 2] = v
    data[i + 3] = 255
  }
  return { width: img.width, height: img.height, data }
}

function colorDistance(a: TraceColor, b: TraceColor) {
  return (a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2 + (a.a - b.a) ** 2
}

/** Cor mais frequente entre os quatro cantos — tomada como o fundo. */
function cornerColor(img: Pixels): TraceColor {
  const { width: w, height: h, data } = img
  const corners = [0, w - 1, (h - 1) * w, h * w - 1].map((p) => ({
    r: data[p * 4],
    g: data[p * 4 + 1],
    b: data[p * 4 + 2],
    a: data[p * 4 + 3],
  }))
  return corners.reduce((best, c) =>
    corners.filter((o) => colorDistance(o, c) < 900).length >
    corners.filter((o) => colorDistance(o, best) < 900).length
      ? c
      : best
  )
}

function nearestIndex(palette: TraceColor[], color: TraceColor) {
  let best = 0
  for (let i = 1; i < palette.length; i++) {
    if (colorDistance(palette[i], color) < colorDistance(palette[best], color)) best = i
  }
  return best
}

export function vectorize(source: Pixels, opts: VectorizeOptions): VectorizeResult {
  const mono = opts.mode === "mono"
  const img = mono ? toMonochrome(source, opts.threshold) : source

  const trace: TraceOptions = {
    numberofcolors: mono ? 2 : opts.colors,
    pal: mono ? [BLACK, WHITE] : undefined,
    colorsampling: mono ? 0 : 2,
    colorquantcycles: mono ? 1 : 3,
    pathomit: opts.despeckle,
    blurradius: opts.smooth,
    blurdelta: 64,
    ltres: opts.mode === "detailed" ? 0.5 : 1,
    qtres: opts.mode === "detailed" ? 0.5 : 1,
    roundcoords: opts.mode === "detailed" ? 2 : 1,
    // Contorno da mesma cor fecha as frestas entre camadas vizinhas.
    strokewidth: mono ? 0 : 1,
    viewbox: true,
  }

  const data = ImageTracer.imagedataToTracedata(img, trace)

  if (opts.removeBackground) {
    const bg = mono ? WHITE : cornerColor(source)
    const bgIndex = nearestIndex(data.palette, bg)
    data.layers = data.layers.map((layer, i) =>
      i === bgIndex || data.palette[i].a < 128 ? [] : layer
    )
  }

  const paths = data.layers.reduce((n, layer) => n + layer.length, 0)
  const colors = data.layers.filter((layer) => layer.length > 0).length

  const svg = ImageTracer.getsvgstring(data, trace)
    // Remove o atributo "desc" (inválido no <svg>) e define o tamanho em px.
    .replace(/ desc="[^"]*"/, "")
    .replace("<svg ", `<svg width="${data.width}" height="${data.height}" `)
    .replace(/ opacity="1" /g, " ")

  return { svg, paths, colors }
}
