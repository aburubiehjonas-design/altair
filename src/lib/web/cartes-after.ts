import { after } from "next/server";
import { refreshCard, refreshCustomerCards, refreshProgramCards } from "@/lib/services/marketing/loyalty-cards";
import { closeGoogleCards } from "@/lib/services/marketing/wallet-close";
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

/** Tampon ou récompense : l'équipe ne patiente pas devant le client pendant que Google ou Apple répondent (C10-187). */
export function refreshCardAfterResponse(organizationId: string, code: string) {
  after(() => withoutTenant(() => refreshCard(organizationId, code, todayParis())));
}

/** Fiches fusionnées : cartes en double à désactiver chez Google, trois essais chacune, résultat au journal. */
export function closeCardsAfterResponse(who: { organizationId: string; userId: string | null }, cardIds: string[]) {
  if (cardIds.length) after(() => withoutTenant(() => closeGoogleCards(who, cardIds)));
}
