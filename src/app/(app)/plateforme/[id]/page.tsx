import { offerShown } from "@/lib/billing/switch";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { BillingCard, SansOffreCard } from "./billing-card";
import { CustomerRefsCard } from "./customer-refs-card";
import { Assistances, Comptes, ModulesEtUsage } from "./fiche-activite";
import { QuiAppeler } from "./fiche-contact";
import { lireFicheClient } from "./fiche-donnees";
import { EnTete } from "./fiche-entete";
import { Etablissements } from "./fiche-etablissements";
import { GestesSensibles } from "./fiche-gestes";
import { SuppliersCard } from "./suppliers-card";

export const generateMetadata = platformMetadata("Client · Administration ALTAIR");
export const dynamic = "force-dynamic";

/** Fiche d'un client : actions (se connecter, suspendre, supprimer), établissements et comptes. */
export default async function PlatformClientPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const { id } = await params;
  const { c, base, refs, protectedOrg, visits, usage, billing, sansOffre, packs, owner, allGroups } =
    await lireFicheClient(s.user.id, id);
  // Qui appeler : en haut sur téléphone, dans la colonne de droite à l'ordinateur.
  return (
    <>
      <Link
        href="/plateforme"
        className="mb-3 inline-flex min-h-8 items-center gap-1.5 text-sm text-muted hover:text-fg pointer-coarse:min-h-11"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Tous les clients
      </Link>
      <EnTete c={c} packs={packs} owner={owner} protectedOrg={protectedOrg} />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="grid min-w-0 gap-6">
          <div className="lg:hidden">
            <QuiAppeler c={c} owner={owner} />
          </div>
          <Etablissements c={c} allGroups={allGroups} />
          <ModulesEtUsage c={c} packs={packs} usage={usage} />
          <Comptes c={c} protectedOrg={protectedOrg} />
          <Assistances visits={visits} />
          {base && c.modulePacks.includes("achats") && (
            <SuppliersCard
              organizationId={c.id}
              restricted={base.restricted}
              assigned={base.assigned}
              suppliers={base.suppliers}
            />
          )}
          {refs && (
            <CustomerRefsCard
              organizationId={c.id}
              establishments={refs.establishments}
              suppliers={refs.suppliers}
              refs={refs.refs}
              missing={refs.missing}
            />
          )}
        </div>
        <aside aria-label="Contact et gestes sensibles" className="grid gap-6">
          <div className="hidden lg:block">
            <QuiAppeler c={c} owner={owner} />
          </div>
          {offerShown() && billing && <BillingCard billing={billing} organizationId={c.id} />}
          {offerShown() && sansOffre && <SansOffreCard organizationId={c.id} />}
          <GestesSensibles c={c} protectedOrg={protectedOrg} billing={billing} usage={usage} />
        </aside>
      </div>
    </>
  );
}
