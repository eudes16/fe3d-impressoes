ALTER TABLE "catalog"."printers" ADD COLUMN "connection_type" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog"."printers" ADD COLUMN "host" text;--> statement-breakpoint
ALTER TABLE "catalog"."printers" ADD COLUMN "moonraker_port" integer;--> statement-breakpoint
ALTER TABLE "catalog"."printers" ADD COLUMN "web_ui_port" integer;--> statement-breakpoint
ALTER TABLE "catalog"."printers" ADD COLUMN "ssh_port" integer;