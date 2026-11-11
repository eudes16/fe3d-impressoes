import QRCode from "qrcode"

export type QrSvgOptions = {
  foreground: string
  /** null = fundo transparente. */
  background: string | null
  /** Zona de silêncio, em módulos (o padrão da norma é 4). */
  margin: number
  logo?: {
    /** Data URL da imagem (fica embutida no próprio .svg). */
    dataUrl: string
    /** Fração da largura do QR ocupada pela logo (0.1–0.3). */
    size: number
    /** Desenha um quadro de fundo atrás da logo. */
    backdrop: boolean
  }
}

function escapeAttr(value: string) {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")
}

/**
 * Gera o QR code como SVG autocontido. Com logo, usa correção de erro H (até
 * ~30% do código pode ficar coberto) e remove os módulos atrás da logo para
 * ela não ficar por cima de "pontinhos".
 */
export function renderQrSvg(text: string, options: QrSvgOptions): string {
  const { logo } = options
  const qr = QRCode.create(text, { errorCorrectionLevel: logo ? "H" : "M" })
  const count = qr.modules.size
  const margin = options.margin
  const full = count + margin * 2

  // Área da logo, em módulos, centralizada e alinhada à grade.
  let hole: { start: number; end: number } | null = null
  if (logo) {
    let side = Math.ceil(count * logo.size)
    if ((count - side) % 2 !== 0) side += 1
    const start = (count - side) / 2
    hole = { start, end: start + side }
  }
  const inHole = (r: number, c: number) =>
    hole !== null && r >= hole.start && r < hole.end && c >= hole.start && c < hole.end

  let path = ""
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.modules.get(r, c) && !inHole(r, c)) {
        path += `M${c + margin} ${r + margin}h1v1h-1z`
      }
    }
  }

  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${full} ${full}" width="1024" height="1024" shape-rendering="crispEdges">`,
  ]
  if (options.background) {
    parts.push(`<rect width="${full}" height="${full}" fill="${escapeAttr(options.background)}"/>`)
  }
  parts.push(`<path d="${path}" fill="${escapeAttr(options.foreground)}"/>`)

  if (logo && hole) {
    const side = hole.end - hole.start
    const pos = hole.start + margin
    if (logo.backdrop) {
      parts.push(
        `<rect x="${pos}" y="${pos}" width="${side}" height="${side}" rx="${side * 0.15}" fill="${escapeAttr(options.background ?? "#ffffff")}" shape-rendering="geometricPrecision"/>`
      )
    }
    // Pequena folga para a logo não encostar nos módulos.
    const pad = logo.backdrop ? side * 0.1 : 0
    const href = escapeAttr(logo.dataUrl)
    parts.push(
      `<image x="${pos + pad}" y="${pos + pad}" width="${side - pad * 2}" height="${side - pad * 2}" href="${href}" xlink:href="${href}" preserveAspectRatio="xMidYMid meet"/>`
    )
  }

  parts.push("</svg>")
  return parts.join("")
}
