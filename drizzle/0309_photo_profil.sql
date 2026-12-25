CREATE TABLE "user_photos" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"data" "bytea" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "photo_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user_photos" ADD CONSTRAINT "user_photos_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
-- Nouvelle colonne de users lisible sous le rôle de cloisonnement (règle de la migration 0287).
SELECT altair_grant_users_columns();
--> statement-breakpoint
-- Les photos ne se lisent que hors isolation, pour leur titulaire. RLS sans aucune règle : altair_tenant ne voit et n'écrit
-- rien, même quand scripts/db-roles.ts lui redonne les droits sur toutes les tables à chaque déploiement (un REVOKE, lui,
-- serait annulé). Le compte de l'application (BYPASSRLS) et le propriétaire ne sont pas concernés.
ALTER TABLE "user_photos" ENABLE ROW LEVEL SECURITY;
