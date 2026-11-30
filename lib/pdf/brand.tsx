import { readFileSync } from "node:fs"
import path from "node:path"
import { Image as PdfImage, Text, View } from "@react-pdf/renderer"
import { pdfStyles as s } from "./styles"

export const BRAND_NAME = "F&E Impressões 3D"
export const BRAND_INSTAGRAM = "@feimpressoes3d"
export const BRAND_WHATSAPP = "(48) 98459-5157"

// Logo recortada (sem a margem branca) e reduzida, só para os PDFs.
// Lida do disco uma vez; se faltar o arquivo, o cabeçalho sai só com o nome.
let logo: Buffer | null | undefined
function loadLogo() {
  if (logo === undefined) {
    try {
      logo = readFileSync(path.join(process.cwd(), "public", "logo-pdf.png"))
    } catch {
      logo = null
    }
  }
  return logo
}

/** Logo + nome da empresa, à esquerda do cabeçalho dos relatórios. */
export function PdfBrand() {
  const data = loadLogo()
  return (
    <View style={s.brandRow}>
      {data ? <PdfImage src={{ data, format: "png" }} style={s.brandLogo} /> : null}
      <Text style={s.brand}>{BRAND_NAME}</Text>
    </View>
  )
}
