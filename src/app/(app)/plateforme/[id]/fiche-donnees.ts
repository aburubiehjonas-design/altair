import { notFound } from "next/navigation";
import { normalizePacks } from "@/lib/modules/packs";
import { BASE_ACHATS_ACTIVE } from "@/lib/purchasing/central";
import { listEstablishmentGroups } from "@/lib/services/account/establishment-groups";
import { clientBilling } from "@/lib/services/billing/billing-admin";
import { canReceiveOffer } from "@/lib/services/billing/billing-run";
import { PlatformActionError } from "@/lib/services/platform/platform";
import { clientUsage } from "@/lib/services/platform/platform-accounts";
import { assistanceHistory, getPlatformClient } from "@/lib/services/platform/platform-admin";
import { listOrganizationSuppliers } from "@/lib/services/platform/platform-catalog";
import { listCustomerRefs } from "@/lib/services/purchasing/supplier-customer-refs";

/** Tout ce que la fiche d'un client affiche, relu pour l'administrateur connecté. Client inconnu : page introuvable. */
export async function lireFicheClient(userId: string, id: string) {
  const c = await getPlatformClient(userId, id).catch((e) => {
    if (e instanceof PlatformActionError) notFound();
    throw e;
  });
  // Fournisseurs attribués (v0.231) : réservé au super-administrateur (service relu en base).
  // Base Achats retirée (v0.336) : ni attribution de fournisseurs ni numéros client ici, le restaurant les gère lui-même.
  const base = BASE_ACHATS_ACTIVE ? await listOrganizationSuppliers(userId, id) : null;
  // Numéros client par établissement (v0.296) : super-administrateur, comptes Achats.
  const refs = BASE_ACHATS_ACTIVE && c.modulePacks.includes("achats") ? await listCustomerRefs(userId, id) : null;
  const protectedOrg = c.isTest || c.members.some((m) => m.platformAdmin);
  // Historique des assistances (AD-12) : relu dans le journal du client.
  const [visits, usage, billing, sansOffre] = await Promise.all([
    assistanceHistory(userId, id),
    clientUsage(userId, id),
    clientBilling(userId, id),
    canReceiveOffer(userId, id),
  ]);
  // Qui appeler (AD-11) : le propriétaire (premier inscrit) et les coordonnées de chaque établissement.
  // Un propriétaire désactivé ne répond plus : le suivant d'abord (C14-052).
  const owners = c.members.filter((m) => m.role === "owner" && !m.platformAdmin);
  const owner = owners.find((m) => !m.disabled) ?? owners[0] ?? null;
  // Lier à un groupe depuis la fiche (AD-18) : tous les groupes, sauf pour le compte de démonstration (refusé).
  const allGroups = c.isDemo ? [] : await listEstablishmentGroups(userId);
  return {
    c,
    base,
    refs,
    protectedOrg,
    visits,
    usage,
    billing,
    /** Inscrit avant l'offre payante : elle peut lui être donnée seul. */
    sansOffre,
    packs: normalizePacks(c.modulePacks),
    owner,
    allGroups,
  };
}
export type FicheClient = Awaited<ReturnType<typeof lireFicheClient>>;
export type Client = FicheClient["c"];
