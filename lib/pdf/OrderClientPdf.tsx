import { Document, Page, Text, View, Image as PdfImage } from "@react-pdf/renderer"
import { pdfStyles as s } from "./styles"
import { BRAND_INSTAGRAM, BRAND_NAME, BRAND_WHATSAPP, PdfBrand } from "./brand"
import type { OrderPdfData } from "./order-pdf-data"
import { formatOrderNumber } from "@/lib/validation/order"

const money = (currency: string, n: number) =>
  `${currency} ${n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

function formatDate(iso: string) {
  const [y, m, d] = iso.split("-")
  return `${d}/${m}/${y}`
}

/** Orçamento enviado ao cliente: todos os itens do pedido com preço de venda. */
export function OrderClientPdf({ data }: { data: OrderPdfData }) {
  const { order, client, items, subtotal, discount, total, currency } = data
  const contact = [client?.email, client?.phone].filter(Boolean).join(" · ")

  return (
    <Document title={`Orçamento ${formatOrderNumber(order.number)}`}>
      <Page size="A4" style={s.page}>
        <View style={s.headerRow}>
          <PdfBrand />
          <View>
            <Text style={s.docLabel}>Orçamento</Text>
            <Text style={s.docLabel}>Pedido {formatOrderNumber(order.number)}</Text>
          </View>
        </View>

        <View style={s.section}>
          <Text style={s.sectionTitle}>Detalhes</Text>
          <View style={s.row}>
            <Text style={s.rowLabel}>Cliente</Text>
            <Text style={s.rowValue}>{client?.name ?? "—"}</Text>
          </View>
          {contact ? (
            <View style={s.row}>
              <Text style={s.rowLabel}>Contato</Text>
              <Text style={s.rowValue}>{contact}</Text>
            </View>
          ) : null}
          <View style={s.row}>
            <Text style={s.rowLabel}>Pedido</Text>
            <Text style={s.rowValue}>{order.title}</Text>
          </View>
          <View style={s.row}>
            <Text style={s.rowLabel}>Data</Text>
            <Text style={s.rowValue}>{new Date().toLocaleDateString("pt-BR")}</Text>
          </View>
          {order.dueDate ? (
            <View style={s.row}>
              <Text style={s.rowLabel}>Prazo de entrega</Text>
              <Text style={s.rowValue}>{formatDate(order.dueDate)}</Text>
            </View>
          ) : null}
        </View>

        <View style={s.section}>
          <Text style={s.sectionTitle}>Itens</Text>
          <View style={s.tableHeaderRow}>
            <Text style={s.itemName}>Descrição</Text>
            <Text style={s.itemNum}>Qtd.</Text>
            <Text style={s.itemMoney}>Unitário</Text>
            <Text style={s.itemMoney}>Total</Text>
          </View>
          {items.map((item, i) => (
            <View key={i} style={s.itemRow} wrap={false}>
              <View style={s.itemNameCell}>
                {item.thumbnailUrl ? (
                  <PdfImage src={item.thumbnailUrl} style={s.itemThumb} />
                ) : null}
                <View style={{ flex: 1 }}>
                  <Text>{item.description}</Text>
                  {item.notes ? (
                    <Text style={{ fontSize: 8, color: "#666", marginTop: 2 }}>{item.notes}</Text>
                  ) : null}
                </View>
              </View>
              <Text style={s.itemNum}>{item.quantity}</Text>
              <Text style={s.itemMoney}>{money(currency, item.unitPrice)}</Text>
              <Text style={s.itemMoney}>{money(currency, item.total)}</Text>
            </View>
          ))}
        </View>

        <View style={s.section}>
          {discount > 0 ? (
            <>
              <View style={s.row}>
                <Text style={s.rowLabel}>Subtotal</Text>
                <Text style={s.rowValue}>{money(currency, subtotal)}</Text>
              </View>
              <View style={s.row}>
                <Text style={s.rowLabel}>Desconto</Text>
                <Text style={s.rowValue}>− {money(currency, discount)}</Text>
              </View>
            </>
          ) : null}
          <View style={s.strongRow}>
            <Text>Total</Text>
            <Text>{money(currency, total)}</Text>
          </View>
        </View>

        <View wrap={false}>
          <Text style={s.footer}>Orçamento gerado por {BRAND_NAME}</Text>
          <Text style={s.footerContact}>
            Instagram {BRAND_INSTAGRAM} · WhatsApp {BRAND_WHATSAPP}
          </Text>
        </View>
      </Page>
    </Document>
  )
}
