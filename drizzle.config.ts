import { config } from "dotenv"
import { defineConfig } from "drizzle-kit"

config({ path: ".env.local" })

// O drizzle-kit dispara várias queries de introspecção em paralelo na mesma
// conexão; o pooler em transaction mode (porta 6543) embaralha as respostas
// (ver db/index.ts) e o push quebra com "reading 'replace'". Aqui usamos o
// session mode (porta 5432 do mesmo pooler), ou DATABASE_MIGRATION_URL se
// definida. O app continua no transaction mode.
const url =
  process.env.DATABASE_MIGRATION_URL ??
  process.env.DATABASE_URL!.replace(/:6543\//, ":5432/")

export default defineConfig({
  schema: "./db/schema/index.ts",
  out: "./db/migrations",
  dialect: "postgresql",
  schemaFilter: ["core", "crm", "catalog", "sales"],
  dbCredentials: { url },
})
