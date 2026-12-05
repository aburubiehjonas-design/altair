-- v0.191 : retrait complet de la messagerie entre membres (demande du porteur, 05/12/2026).
-- Supprime la messagerie d'équipe (conversations, participants, messages, rappel e-mail des non-lus) et l'entraide
-- (forum interne : sujets, réponses, ambassadeurs). Les notifications qui pointaient vers ces pages sont retirées.
-- La boîte à idées (idées, votes, commentaires) et le cahier de liaison restent.
DELETE FROM "notifications" WHERE "kind" IN ('forum_sujet', 'forum_reponse', 'forum_solution', 'forum_ambassadeur')
  OR "href" LIKE '/messages%' OR "href" LIKE '/idees/entraide%';--> statement-breakpoint
DROP TABLE "conversation_members" CASCADE;--> statement-breakpoint
DROP TABLE "conversations" CASCADE;--> statement-breakpoint
DROP TABLE "feedback_ambassadors" CASCADE;--> statement-breakpoint
DROP TABLE "forum_replies" CASCADE;--> statement-breakpoint
DROP TABLE "forum_topics" CASCADE;--> statement-breakpoint
DROP TABLE "messages" CASCADE;--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "message_emails";
