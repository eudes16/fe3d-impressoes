import { SVGLoader } from "three/examples/jsm/loaders/SVGLoader.js"

import type { Drawing, Pt } from "@/lib/cookie-cutter/drawing"

const CURVE_DIVISIONS = 16

function visible(color: unknown) {
  return typeof color === "string" && color !== "none" && color !== "transparent"
}

/**
 * Lê o SVG em preenchimentos e traços. O eixo Y do SVG cresce para baixo; aqui
 * ele é invertido para o desenho ficar no sentido certo no espaço 3D.
 */
export function parseSvgDrawing(text: string): Drawing {
  const { paths } = new SVGLoader().parse(text)
  const drawing: Drawing = { fills: [], strokes: [] }

  for (const path of paths) {
    const style = (path.userData?.style ?? {}) as {
      fill?: string
      fillOpacity?: number
      fillRule?: string
      stroke?: string
      strokeOpacity?: number
      strokeWidth?: number
      opacity?: number
    }
    if (style.opacity === 0) continue

    const subPaths = path.subPaths
      .map((sp) => ({
        pts: sp.getPoints(CURVE_DIVISIONS).map((v): Pt => [v.x, -v.y]),
        closed: sp.autoClose,
      }))
      .filter((sp) => sp.pts.length >= 2)
    if (subPaths.length === 0) continue

    if (visible(style.fill) && style.fillOpacity !== 0) {
      const contours = subPaths.map((sp) => sp.pts).filter((pts) => pts.length >= 3)
      if (contours.length) {
        drawing.fills.push({ contours, evenOdd: style.fillRule === "evenodd" })
      }
    }

    const width = Number(style.strokeWidth ?? 0)
    if (visible(style.stroke) && style.strokeOpacity !== 0 && width > 0) {
      drawing.strokes.push({
        width,
        lines: subPaths.map((sp) => {
          const [a, b] = [sp.pts[0], sp.pts[sp.pts.length - 1]]
          const closes = Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9
          return { pts: closes ? sp.pts.slice(0, -1) : sp.pts, closed: sp.closed || closes }
        }),
      })
    }
  }
  return drawing
}
