-- Photos de produits (Wikipédia) gardées en base : plus de retéléchargement après chaque mise en ligne (v0.232). Table commune, sans organization_id.
CREATE TABLE "product_photos" (
	"word" text PRIMARY KEY NOT NULL,
	"data" "bytea",
	"mime" text,
	"source" text,
	"credit" jsonb,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
