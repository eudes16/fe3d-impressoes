import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // "Orçamentos" virou "Projetos" (/quotes → /projects). Links antigos
  // (favoritos, observações de pedidos) continuam funcionando.
  async redirects() {
    return [
      { source: "/quotes", destination: "/projects", permanent: true },
      { source: "/quotes/:path*", destination: "/projects/:path*", permanent: true },
    ];
  },
};

export default nextConfig;
