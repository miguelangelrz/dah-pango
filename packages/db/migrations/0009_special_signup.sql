CREATE TABLE "special_signup" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"signed_up_by" uuid,
	"signed_up_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "attendance" DROP CONSTRAINT "attendance_origin_check";--> statement-breakpoint
ALTER TABLE "special_signup" ADD CONSTRAINT "special_signup_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."session"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "special_signup" ADD CONSTRAINT "special_signup_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "special_signup" ADD CONSTRAINT "special_signup_signed_up_by_person_id_fk" FOREIGN KEY ("signed_up_by") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "special_signup" ADD CONSTRAINT "special_signup_cancelled_by_person_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "special_signup_live_unique" ON "special_signup" USING btree ("session_id","person_id") WHERE "special_signup"."cancelled_at" is null;--> statement-breakpoint
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_origin_check" CHECK ("attendance"."origin" in ('enrolled','makeup','walk_in','signup'));