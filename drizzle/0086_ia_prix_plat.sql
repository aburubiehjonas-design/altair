ALTER TABLE "ai_actions" DROP CONSTRAINT "ai_actions_kind_ck";--> statement-breakpoint
ALTER TABLE "ai_actions" DROP CONSTRAINT "ai_actions_status_ck";--> statement-breakpoint
ALTER TABLE "ai_actions" ADD CONSTRAINT "ai_actions_kind_ck" CHECK ("ai_actions"."kind" IN ('negotiation_email', 'price_change'));--> statement-breakpoint
ALTER TABLE "ai_actions" ADD CONSTRAINT "ai_actions_status_ck" CHECK ("ai_actions"."status" IN ('pending', 'sent', 'applied', 'done_manual', 'discarded'));