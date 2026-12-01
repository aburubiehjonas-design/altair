ALTER TABLE "employee_contracts" ADD COLUMN "hire_time" text;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "birth_department" text;--> statement-breakpoint
ALTER TABLE "employee_contracts" ADD CONSTRAINT "employee_contracts_hire_time_ck" CHECK ("employee_contracts"."hire_time" IS NULL OR "employee_contracts"."hire_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_birth_department_ck" CHECK ("employees"."birth_department" IS NULL OR "employees"."birth_department" ~ '^([0-9]{2}|2[AB]|9[78][0-9])$');