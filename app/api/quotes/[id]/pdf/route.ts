import { NextResponse } from "next/server"
import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer"
import { createElement, type ReactElement } from "react"
import { loadQuotePdfData } from "@/lib/pdf/quote-pdf-data"
import { ProductionQuotePdf } from "@/lib/pdf/ProductionQuotePdf"
import { requireProfile } from "@/lib/current-user"

// PDF de produção do projeto. O PDF para o cliente é do pedido
// (app/api/orders/[id]/pdf).
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireProfile()

  const { id } = await params
  const data = await loadQuotePdfData(id)
  if (!data) {
    return NextResponse.json({ error: "Projeto não encontrado." }, { status: 404 })
  }

  // ProductionQuotePdf é um wrapper fino que renderiza um <Document>; as
  // tipagens do renderToBuffer querem um ReactElement<DocumentProps>.
  const doc = createElement(ProductionQuotePdf, { data }) as unknown as ReactElement<DocumentProps>
  const buffer = await renderToBuffer(doc)

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="projeto-${id.slice(0, 8)}-producao.pdf"`,
    },
  })
}
