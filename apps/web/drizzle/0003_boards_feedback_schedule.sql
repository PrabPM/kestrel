CREATE TABLE "boards" (
	"source" text NOT NULL,
	"board" text NOT NULL,
	"origin" text NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"postings" integer DEFAULT 0 NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	"last_error" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"checked_at" timestamp with time zone,
	CONSTRAINT "boards_source_board_pk" PRIMARY KEY("source","board")
);
--> statement-breakpoint
CREATE TABLE "discovery_state" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "job_feedback" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"job_id" text NOT NULL,
	"vote" real NOT NULL,
	"features" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "autopilot" SET DEFAULT '{"mode":"review","hybridMin":75,"dailyCap":10,"acceptConsent":false,"autoDraft":true,"schedule":{"enabled":false,"time":"09:00","count":10}}'::jsonb;--> statement-breakpoint
ALTER TABLE "job_feedback" ADD CONSTRAINT "job_feedback_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "boards_status" ON "boards" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "job_feedback_user_job" ON "job_feedback" USING btree ("user_id","job_id");