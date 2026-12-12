CREATE TABLE "product_photo_library" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"folder" text DEFAULT '' NOT NULL,
	"mime" text NOT NULL,
	"data" "bytea" NOT NULL,
	"size" integer NOT NULL,
	"sha256" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "product_photo_library_key_uq" ON "product_photo_library" USING btree ("name_key");--> statement-breakpoint
CREATE UNIQUE INDEX "product_photo_library_sha_uq" ON "product_photo_library" USING btree ("sha256");