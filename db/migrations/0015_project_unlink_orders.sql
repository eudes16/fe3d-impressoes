ALTER TABLE "sales"."quotes" DROP CONSTRAINT "quotes_order_id_orders_id_fk";
--> statement-breakpoint
DROP INDEX "sales"."quotes_order_id_idx";--> statement-breakpoint
ALTER TABLE "sales"."quotes" DROP COLUMN "order_id";--> statement-breakpoint
ALTER TABLE "sales"."quotes" DROP COLUMN "order_units";--> statement-breakpoint
ALTER TABLE "sales"."quotes" DROP COLUMN "stock_deducted_at";