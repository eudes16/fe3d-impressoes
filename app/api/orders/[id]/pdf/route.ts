import { NextResponse } from "next/server"
import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer"
import { createElement, type ReactElement } from "react"
import { loadOrderPdfData } from "@/lib/pdf/order-pdf-data"
import { OrderClientPdf } from "@/lib/pdf/OrderClientPdf"
import { requireProfile } from "@/lib/current-user"

// Orçamento para o cliente: todos os projetos do pedido.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireProfile()

  const { id } = await params
  const data = await loadOrderPdfData(id)
  if (!data) {
    return NextResponse.json({ error: "Pedido não encontrado." }, { status: 404 })
  }

  const doc = createElement(OrderClientPdf, { data }) as unknown as ReactElement<DocumentProps>
  const buffer = await renderToBuffer(doc)

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="orcamento-pedido-${data.order.number}.pdf"`,
    },
  })
}
