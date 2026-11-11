CREATE TYPE "sales"."order_status" AS ENUM('requested', 'quoted', 'in_production', 'produced', 'delivered', 'cancelled');--> statement-breakpoint
CREATE TABLE "sales"."orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "sales"."orders_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"title" text NOT NULL,
	"client_id" uuid,
	"status" "sales"."order_status" DEFAULT 'requested' NOT NULL,
	"due_date" date,
	"discount" numeric DEFAULT 0 NOT NULL,
	"notes" text,
	"cancellation_reason" text,
	"delivered_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales"."quotes" ADD COLUMN "order_id" uuid;--> statement-breakpoint
ALTER TABLE "sales"."orders" ADD CONSTRAINT "orders_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "crm"."clients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales"."orders" ADD CONSTRAINT "orders_created_by_profiles_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "orders_status_idx" ON "sales"."orders" USING btree ("status");--> statement-breakpoint
CREATE INDEX "orders_created_at_idx" ON "sales"."orders" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "sales"."quotes" ADD CONSTRAINT "quotes_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "sales"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "quotes_order_id_idx" ON "sales"."quotes" USING btree ("order_id");