DROP INDEX "answers_user_normalized";--> statement-breakpoint
ALTER TABLE "answers" ADD COLUMN "company" text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "answers_user_normalized_company" ON "answers" USING btree ("user_id","normalized","company");