// Desenho 2D de entrada do cortador: preenchimentos e traços já em pontos.
// A leitura do SVG fica na thread principal (o SVGLoader usa DOMParser, que
// não existe no worker); a geometria é montada no worker a partir disto.

export type Pt = [number, number]

export type DrawingFill = { contours: Pt[][]; evenOdd: boolean }
export type DrawingStroke = { lines: { pts: Pt[]; closed: boolean }[]; width: number }

export type Drawing = { fills: DrawingFill[]; strokes: DrawingStroke[] }

export function isDrawingEmpty(d: Drawing) {
  return d.fills.length === 0 && d.strokes.length === 0
}

function heartPoints(scale: number, n = 120): Pt[] {
  const pts: Pt[] = []
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2
    const x = 16 * Math.pow(Math.sin(t), 3)
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)
    pts.push([x * scale, y * scale + 1.5 * (1 - scale)])
  }
  return pts
}

/** Exemplo usado enquanto nenhum SVG é enviado: coração com um coração menor dentro. */
export function sampleDrawing(): Drawing {
  return {
    fills: [],
    strokes: [
      { width: 0.6, lines: [{ pts: heartPoints(1), closed: true }] },
      { width: 0.9, lines: [{ pts: heartPoints(0.5), closed: true }] },
    ],
  }
}

/** Exemplo do carimbo de docinho: coração preenchido com um coração vazado dentro. */
export function sampleStampDrawing(): Drawing {
  const inner = heartPoints(0.45).reverse()
  return { fills: [{ contours: [heartPoints(1), inner], evenOdd: true }], strokes: [] }
}
