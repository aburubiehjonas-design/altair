CREATE TABLE "product_photo_folders" (
	"folder" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "product_photo_library" ADD COLUMN "aliases" text[] DEFAULT '{}'::text[] NOT NULL;