ALTER TABLE "users" ALTER COLUMN "autopilot" SET DEFAULT '{"mode":"review","hybridMin":75,"dailyCap":10,"acceptConsent":false,"autoDraft":true,"agent":true,"schedule":{"enabled":false,"time":"09:00","count":10},"guard":{"perCompany":3,"companyDays":30,"minFit":55,"reapplyDays":180}}'::jsonb;--> statement-breakpoint
ALTER TABLE "autopilot_runs" ADD COLUMN "ats" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "autopilot_runs" ADD COLUMN "stop" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "autopilot_runs" ADD COLUMN "steps" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "autopilot_runs" ADD COLUMN "capture" jsonb;