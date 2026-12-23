DROP INDEX "planning_notices_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "planning_notices_uq" ON "planning_notices" USING btree ("employee_id","week_start","establishment_id");