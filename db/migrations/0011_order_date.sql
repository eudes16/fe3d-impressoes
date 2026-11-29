ALTER TABLE "sales"."orders" ADD COLUMN "order_date" date DEFAULT (now() at time zone 'America/Sao_Paulo')::date NOT NULL;--> statement-breakpoint
-- Pedidos existentes: a data do pedido é o dia em que foram criados (fuso de SP).
UPDATE "sales"."orders" SET "order_date" = ("created_at" at time zone 'America/Sao_Paulo')::date;--> statement-breakpoint
CREATE INDEX "orders_order_date_idx" ON "sales"."orders" USING btree ("order_date");
