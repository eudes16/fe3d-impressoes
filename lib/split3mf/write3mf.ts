import JSZip from "jszip"

import { encodeState } from "@/lib/split3mf/paint"
import { boundsOf } from "@/lib/split3mf/plane"
import type { Piece } from "@/lib/split3mf/read3mf"

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>
`

const RELS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>
`

function escapeXml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

// Espaço entre as peças quando elas são espalhadas na mesa (mm).
const GAP = 5
// Largura máxima de uma fileira de peças espalhadas (mm).
const ROW_WIDTH = 220

/**
 * Deslocamento de cada peça para espalhá-las na mesa: apoiadas em z = 0, lado
 * a lado em fileiras, sem se sobrepor.
 */
export function arrangement(pieces: Piece[]) {
  let x = 0
  let y = 0
  let rowDepth = 0
  return pieces.map((piece) => {
    const { min, max } = boundsOf(piece.positions)
    const w = max[0] - min[0]
    const d = max[1] - min[1]
    if (x > 0 && x + w > ROW_WIDTH) {
      x = 0
      y += rowDepth + GAP
      rowDepth = 0
    }
    const offset = [x - min[0], y - min[1], -min[2]]
    x += w + GAP
    rowDepth = Math.max(rowDepth, d)
    return offset
  })
}

/**
 * Gera um .3mf com uma peça por objeto — nas posições originais (`inPlace`)
 * ou espalhadas lado a lado na mesa. Cada triângulo leva `paint_color`
 * explícito (inclusive os da cor base do objeto), então as cores aparecem
 * certas no Orca/Bambu/Anycubic Slicer Next/Creality Print sem depender do
 * filamento configurado no objeto.
 */
export async function write3mf(pieces: Piece[], { inPlace = true }: { inPlace?: boolean } = {}): Promise<Uint8Array> {
  const offsets = inPlace ? pieces.map(() => [0, 0, 0]) : arrangement(pieces)
  const parts: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n`,
    ` <metadata name="Application">FE3D-Split</metadata>\n <resources>\n`,
  ]
  pieces.forEach((piece, i) => {
    parts.push(`  <object id="${i + 1}" name="${escapeXml(piece.name)}" type="model">\n   <mesh>\n    <vertices>\n`)
    const P = piece.positions
    const [ox, oy, oz] = offsets[i]
    const chunk: string[] = []
    for (let v = 0; v < P.length; v += 3) {
      chunk.push(`     <vertex x="${P[v] + ox}" y="${P[v + 1] + oy}" z="${P[v + 2] + oz}"/>\n`)
    }
    parts.push(chunk.join(""), `    </vertices>\n    <triangles>\n`)
    const base = encodeState(piece.baseExtruder)
    const I = piece.indices
    const tris: string[] = []
    for (let t = 0; t < I.length / 3; t++) {
      const paint = piece.paint[t] || base // sem pintura ou face de corte → cor base
      tris.push(
        `     <triangle v1="${I[t * 3]}" v2="${I[t * 3 + 1]}" v3="${I[t * 3 + 2]}"${paint ? ` paint_color="${paint}"` : ""}/>\n`
      )
    }
    parts.push(tris.join(""), `    </triangles>\n   </mesh>\n  </object>\n`)
  })
  parts.push(` </resources>\n <build>\n`)
  pieces.forEach((_, i) => parts.push(`  <item objectid="${i + 1}"/>\n`))
  parts.push(` </build>\n</model>\n`)

  const zip = new JSZip()
  zip.file("[Content_Types].xml", CONTENT_TYPES)
  zip.file("_rels/.rels", RELS)
  zip.file("3D/3dmodel.model", parts.join(""))
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 6 } })
}
