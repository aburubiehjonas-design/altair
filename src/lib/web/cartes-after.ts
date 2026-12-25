import { after } from "next/server";
import { refreshCustomerCards, refreshProgramCards } from "@/lib/services/marketing/loyalty-cards";
import { withoutTenant } from "@/lib/db/tenant";
import { todayParis } from "@/lib/web/scope";

/** Carte de fidélité rangée dans le téléphone du client : mise à jour juste après la réponse, sans faire patienter l'équipe. */
export function refreshCardsAfterResponse(organizationId: string, customerId: string) {
  // Lecture limitée à cette organisation par `refreshCustomerCards` ; hors isolation de la requête, déjà terminée (ADR-180).
  after(() => withoutTenant(() => refreshCustomerCards(organizationId, customerId, todayParis())));
}

/** Programme modifié : toutes les cartes de l'établissement rangées dans un téléphone, de la même façon. */
export function refreshProgramAfterResponse(organizationId: string, establishmentId: string) {
  after(() => withoutTenant(() => refreshProgramCards(organizationId, establishmentId, todayParis())));
}
