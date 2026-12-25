ALTER TABLE "tasks" ADD COLUMN "snoozed_until" integer;
--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "snoozed_until" integer;
