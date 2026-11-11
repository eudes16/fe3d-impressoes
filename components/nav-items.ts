import {
  LayoutDashboard,
  Users,
  Printer,
  Boxes,
  Package,
  Box,
  Settings,
  QrCode,
  Shapes,
  Scissors,
  Wallet,
  Wrench,
  Megaphone,
  ClipboardList,
} from "lucide-react"

export const NAV_ITEMS = [
  { href: "/dashboard", label: "Painel", icon: LayoutDashboard },
  { href: "/financeiro", label: "Financeiro", icon: Wallet },
  { href: "/orders", label: "Pedidos", icon: ClipboardList },
  { href: "/projects", label: "Projetos", icon: Box },
  { href: "/clients", label: "Clientes", icon: Users },
  { href: "/printers", label: "Impressoras", icon: Printer },
  { href: "/filaments", label: "Filamentos", icon: Boxes },
  { href: "/consumables", label: "Consumíveis", icon: Package },
  { href: "/posters", label: "Posters", icon: Megaphone },
  { href: "/utilitarios", label: "Utilitários", icon: Wrench },
  { href: "/settings", label: "Configurações", icon: Settings },
]

/** Ferramentas avulsas do módulo Utilitários (cada uma é uma subpágina). */
export const UTILITIES = [
  {
    href: "/utilitarios/qrcode",
    label: "Gerador de QR code",
    description: "WhatsApp, PIX, Wi-Fi, Instagram ou link, com logo no centro e download em .svg.",
    icon: QrCode,
  },
  {
    href: "/utilitarios/imagem-svg",
    label: "Imagem para SVG",
    description: "Vetoriza PNG/JPEG em SVG: logos, silhuetas para laser/vinil e relevo no fatiador.",
    icon: Shapes,
  },
  {
    href: "/utilitarios/separar-3mf",
    label: "Separar .3mf por cor",
    description:
      "Separe um modelo pintado em peças por cor, pinte STL/OBJ, ajuste bordas, corte para caber na impressora, ponha conectores e repare a malha.",
    icon: Scissors,
  },
]

export function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`)
}

/**
 * Breadcrumb + título da página atual, derivados da rota (o header fica no
 * layout e não recebe nada das páginas).
 */
export function pageTrail(pathname: string): { crumbs: string[]; title: string } {
  const section = NAV_ITEMS.find((item) => isActive(pathname, item.href))
  if (!section) return { crumbs: ["Páginas"], title: "F&E 3D" }

  if (section.href === "/projects" && pathname !== "/projects") {
    const title = pathname === "/projects/new" ? "Novo projeto" : "Detalhes do projeto"
    return { crumbs: ["Páginas", section.label], title }
  }
  if (section.href === "/orders" && pathname !== "/orders") {
    const title = pathname === "/orders/new" ? "Novo pedido" : "Detalhes do pedido"
    return { crumbs: ["Páginas", section.label], title }
  }
  if (section.href === "/utilitarios" && pathname !== "/utilitarios") {
    const tool = UTILITIES.find((u) => isActive(pathname, u.href))
    return { crumbs: ["Páginas", section.label], title: tool?.label ?? section.label }
  }
  return { crumbs: ["Páginas"], title: section.label }
}
