CREATE TABLE "establishment_group_establishments" (
	"group_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	CONSTRAINT "establishment_group_establishments_group_id_establishment_id_pk" PRIMARY KEY("group_id","establishment_id")
);
--> statement-breakpoint
CREATE TABLE "establishment_group_managers" (
	"group_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "establishment_group_managers_group_id_user_id_pk" PRIMARY KEY("group_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "establishment_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "via_group" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "establishment_group_establishments" ADD CONSTRAINT "establishment_group_establishments_group_id_establishment_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."establishment_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "establishment_group_establishments" ADD CONSTRAINT "establishment_group_establishments_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "establishment_group_managers" ADD CONSTRAINT "establishment_group_managers_group_id_establishment_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."establishment_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "establishment_group_managers" ADD CONSTRAINT "establishment_group_managers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "establishment_groups" ADD CONSTRAINT "establishment_groups_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "establishment_group_establishments_est_idx" ON "establishment_group_establishments" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "establishment_group_managers_user_idx" ON "establishment_group_managers" USING btree ("user_id");