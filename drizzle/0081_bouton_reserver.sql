CREATE TABLE "booking_button_clicks" (
	"establishment_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"day" date NOT NULL,
	"placement" text NOT NULL,
	"target" text NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "booking_button_clicks_establishment_id_day_placement_target_pk" PRIMARY KEY("establishment_id","day","placement","target"),
	CONSTRAINT "booking_button_clicks_placement_ck" CHECK ("booking_button_clicks"."placement" IN ('instagram', 'google', 'site')),
	CONSTRAINT "booking_button_clicks_target_ck" CHECK ("booking_button_clicks"."target" IN ('altair', 'thefork', 'opentable', 'zenchef'))
);
--> statement-breakpoint
CREATE TABLE "booking_channels" (
	"establishment_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"instagram_target" text DEFAULT 'altair' NOT NULL,
	"google_target" text DEFAULT 'altair' NOT NULL,
	"site_target" text DEFAULT 'altair' NOT NULL,
	"thefork_url" text,
	"opentable_url" text,
	"zenchef_url" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_channels_targets_ck" CHECK ("booking_channels"."instagram_target" IN ('altair', 'thefork', 'opentable', 'zenchef') AND "booking_channels"."google_target" IN ('altair', 'thefork', 'opentable', 'zenchef') AND "booking_channels"."site_target" IN ('altair', 'thefork', 'opentable', 'zenchef')),
	CONSTRAINT "booking_channels_urls_ck" CHECK (("booking_channels"."thefork_url" IS NULL OR "booking_channels"."thefork_url" LIKE 'https://%') AND ("booking_channels"."opentable_url" IS NULL OR "booking_channels"."opentable_url" LIKE 'https://%') AND ("booking_channels"."zenchef_url" IS NULL OR "booking_channels"."zenchef_url" LIKE 'https://%'))
);
--> statement-breakpoint
ALTER TABLE "booking_button_clicks" ADD CONSTRAINT "booking_button_clicks_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_button_clicks" ADD CONSTRAINT "booking_button_clicks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_channels" ADD CONSTRAINT "booking_channels_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_channels" ADD CONSTRAINT "booking_channels_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_channels" ADD CONSTRAINT "booking_channels_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;