CREATE TABLE "sales"."order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"quote_id" uuid,
	"description" text NOT NULL,
	"units" integer DEFAULT 1 NOT NULL,
	"unit_price" numeric DEFAULT 0 NOT NULL,
	"unit_cost" numeric DEFAULT 0 NOT NULL,
	"unit_costs" jsonb NOT NULL,
	"notes" text,
	"stock_deducted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales"."stock_movements" ADD COLUMN "order_item_id" uuid;--> statement-breakpoint
ALTER TABLE "sales"."order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "sales"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales"."order_items" ADD CONSTRAINT "order_items_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "sales"."quotes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_items_order_id_idx" ON "sales"."order_items" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "order_items_quote_id_idx" ON "sales"."order_items" USING btree ("quote_id");--> statement-breakpoint
ALTER TABLE "sales"."stock_movements" ADD CONSTRAINT "stock_movements_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "sales"."order_items"("id") ON DELETE set null ON UPDATE no action;