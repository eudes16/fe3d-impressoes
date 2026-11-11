-- "Orçamentos" viram "Projetos": status passam a ser Rascunho / Pronto / Arquivado.
-- A baixa de estoque deixa de ser inferida pelo status e vira um marcador.
ALTER TABLE "sales"."quotes" ADD COLUMN "stock_deducted_at" timestamp with time zone;--> statement-breakpoint
-- Estoque já baixado: status de produção antigos ou movimentos no ledger.
UPDATE "sales"."quotes" q SET "stock_deducted_at" = COALESCE(
	(SELECT min(m."created_at") FROM "sales"."stock_movements" m WHERE m."quote_id" = q."id"),
	q."updated_at"
)
WHERE q."status" IN ('in_production', 'completed')
	OR EXISTS (SELECT 1 FROM "sales"."stock_movements" m WHERE m."quote_id" = q."id");--> statement-breakpoint
ALTER TABLE "sales"."quotes" ALTER COLUMN "status" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "sales"."quotes" ALTER COLUMN "status" SET DATA TYPE text;--> statement-breakpoint
-- Rascunho continua; rejeitado vira arquivado; o resto (enviado, aprovado,
-- em produção, concluído) já tinha a ficha completa → pronto.
UPDATE "sales"."quotes" SET "status" = CASE "status"
	WHEN 'draft' THEN 'draft'
	WHEN 'rejected' THEN 'archived'
	ELSE 'ready'
END;--> statement-breakpoint
DROP TYPE "sales"."quote_status";--> statement-breakpoint
CREATE TYPE "sales"."quote_status" AS ENUM('draft', 'ready', 'archived');--> statement-breakpoint
ALTER TABLE "sales"."quotes" ALTER COLUMN "status" SET DATA TYPE "sales"."quote_status" USING "status"::"sales"."quote_status";--> statement-breakpoint
ALTER TABLE "sales"."quotes" ALTER COLUMN "status" SET DEFAULT 'draft'::"sales"."quote_status";
