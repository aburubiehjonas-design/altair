CREATE TABLE "platform_contract_trames" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" text NOT NULL,
	"trame_title" text NOT NULL,
	"classification" text,
	"file_name" text NOT NULL,
	"docx" "bytea" NOT NULL,
	"uploaded_by" uuid,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "platform_contract_trames" ADD CONSTRAINT "platform_contract_trames_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "platform_contract_trames_position_uq" ON "platform_contract_trames" USING btree ("position");