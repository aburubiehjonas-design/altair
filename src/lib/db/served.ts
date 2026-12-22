import { and, isNull } from "drizzle-orm";
import { organizations } from "@/lib/db/schema/socle";

/**
 * Compte à servir par les traitements automatiques (publications, réponses aux avis, synchronisations, e-mails) : ni
 * suspendu par ALTAIR, ni arrêté faute d'abonnement. À joindre à `organizations`.
 */
export const servedOrg = () => and(isNull(organizations.suspendedAt), isNull(organizations.serviceStoppedAt));
