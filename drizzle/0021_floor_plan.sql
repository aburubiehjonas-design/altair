CREATE TABLE "floor_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"room_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"shape" text,
	"label" text,
	"seats" integer,
	"x" integer NOT NULL,
	"y" integer NOT NULL,
	"w" integer NOT NULL,
	"h" integer NOT NULL,
	"rotation" integer DEFAULT 0 NOT NULL,
	"color" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "floor_items_kind_ck" CHECK ("floor_items"."kind" IN ('table', 'wall', 'bar', 'door', 'window', 'pillar', 'plant', 'zone', 'text')),
	CONSTRAINT "floor_items_table_ck" CHECK ("floor_items"."kind" <> 'table' OR ("floor_items"."shape" IN ('round', 'square', 'rect') AND "floor_items"."label" IS NOT NULL AND "floor_items"."seats" BETWEEN 1 AND 40)),
	CONSTRAINT "floor_items_size_ck" CHECK ("floor_items"."w" BETWEEN 5 AND 10000 AND "floor_items"."h" BETWEEN 5 AND 10000 AND "floor_items"."rotation" BETWEEN 0 AND 359)
);
--> statement-breakpoint
CREATE TABLE "floor_rooms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"name" text NOT NULL,
	"width_cm" integer DEFAULT 1200 NOT NULL,
	"height_cm" integer DEFAULT 800 NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "floor_rooms_size_ck" CHECK ("floor_rooms"."width_cm" BETWEEN 200 AND 10000 AND "floor_rooms"."height_cm" BETWEEN 200 AND 10000)
);
--> statement-breakpoint
ALTER TABLE "floor_items" ADD CONSTRAINT "floor_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "floor_items" ADD CONSTRAINT "floor_items_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "floor_items" ADD CONSTRAINT "floor_items_room_id_floor_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."floor_rooms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "floor_rooms" ADD CONSTRAINT "floor_rooms_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "floor_rooms" ADD CONSTRAINT "floor_rooms_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "floor_rooms" ADD CONSTRAINT "floor_rooms_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "floor_items_room_idx" ON "floor_items" USING btree ("room_id");--> statement-breakpoint
CREATE UNIQUE INDEX "floor_items_table_label_uq" ON "floor_items" USING btree ("establishment_id",lower("label")) WHERE "floor_items"."kind" = 'table' AND "floor_items"."archived_at" IS NULL;--> statement-breakpoint
CREATE INDEX "floor_rooms_est_idx" ON "floor_rooms" USING btree ("organization_id","establishment_id");