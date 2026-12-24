CREATE TABLE "counter_sales" (
	"tenant_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"invoice_id" varchar(30) NOT NULL,
	"request_body" jsonb NOT NULL,
	CONSTRAINT "counter_sales_tenant_id_request_id_pk" PRIMARY KEY("tenant_id","request_id"),
	CONSTRAINT "counter_sales_invoice_id_unique" UNIQUE("invoice_id")
);
--> statement-breakpoint
CREATE TABLE "instruments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"serial" varchar(80) NOT NULL,
	"kind" varchar(10) NOT NULL,
	"direction" varchar(10) NOT NULL,
	"party" varchar(255) NOT NULL,
	"due" date NOT NULL,
	"amount" numeric(15, 2) NOT NULL,
	"currency" varchar(3) NOT NULL,
	"rate" numeric(15, 6) NOT NULL,
	"status" varchar(16) DEFAULT 'open' NOT NULL,
	"author" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"closing_rate" numeric(15, 6),
	CONSTRAINT "instruments_tenant_id_kind_direction_serial_unique" UNIQUE("tenant_id","kind","direction","serial")
);
--> statement-breakpoint
CREATE TABLE "journal_closings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"through" date NOT NULL,
	"author" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journal_closings_tenant_id_through_unique" UNIQUE("tenant_id","through")
);
--> statement-breakpoint
CREATE TABLE "journal_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"date" date NOT NULL,
	"reference" varchar(80) NOT NULL,
	"note" varchar(500) NOT NULL,
	"lines" jsonb NOT NULL,
	"reversal_of" uuid,
	"author" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journal_entries_tenant_id_number_unique" UNIQUE("tenant_id","number"),
	CONSTRAINT "journal_entries_tenant_id_reference_unique" UNIQUE("tenant_id","reference"),
	CONSTRAINT "journal_entries_tenant_id_reversal_of_unique" UNIQUE("tenant_id","reversal_of"),
	CONSTRAINT "journal_entries_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "journal_number_positive" CHECK ("journal_entries"."number" > 0),
	CONSTRAINT "journal_line_count" CHECK (jsonb_typeof("journal_entries"."lines") = 'array' AND jsonb_array_length("journal_entries"."lines") BETWEEN 2 AND 100)
);
--> statement-breakpoint
ALTER TABLE "counter_sales" ADD CONSTRAINT "counter_sales_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "counter_sales" ADD CONSTRAINT "counter_sales_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instruments" ADD CONSTRAINT "instruments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_closings" ADD CONSTRAINT "journal_closings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_tenant_reversal_fk" FOREIGN KEY ("tenant_id","reversal_of") REFERENCES "public"."journal_entries"("tenant_id","id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
CREATE INDEX "instrument_due_idx" ON "instruments" USING btree ("tenant_id","due");