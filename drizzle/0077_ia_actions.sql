CREATE TABLE "ai_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"source_key" text NOT NULL,
	"title" text NOT NULL,
	"payload" jsonb NOT NULL,
	"source_href" text,
	"created_by" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"discard_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_actions_kind_ck" CHECK ("ai_actions"."kind" IN ('negotiation_email')),
	CONSTRAINT "ai_actions_status_ck" CHECK ("ai_actions"."status" IN ('pending', 'sent', 'done_manual', 'discarded')),
	CONSTRAINT "ai_actions_decided_ck" CHECK ("ai_actions"."status" = 'pending' OR "ai_actions"."decided_at" IS NOT NULL),
	CONSTRAINT "ai_actions_discarded_ck" CHECK ("ai_actions"."status" <> 'discarded' OR "ai_actions"."discard_reason" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "ai_actions" ADD CONSTRAINT "ai_actions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_actions" ADD CONSTRAINT "ai_actions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_actions" ADD CONSTRAINT "ai_actions_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_actions_org_idx" ON "ai_actions" USING btree ("organization_id","status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_actions_pending_uq" ON "ai_actions" USING btree ("organization_id","source_key") WHERE "ai_actions"."status" = 'pending';