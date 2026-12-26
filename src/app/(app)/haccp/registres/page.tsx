import type { Metadata } from "next";
import { Suspense } from "react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { HACCP_REGISTER_GROUPS } from "@/lib/haccp/sections";
import { hubStatuses, mergeHubStatuses, type HubStatus } from "@/lib/haccp/hub";
import { haccpVisiteBlanche } from "@/lib/services/haccp/haccp-visite-blanche";
import { PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { HaccpHub } from "./hub";

export const metadata: Metadata = { title: "Tout le HACCP" };

/**
 * « Tout le HACCP » (UX-005, refait en v0.507) : registres, dossier de contrôle et réglages en cartes avec icône, phrase
 * visible, recherche, vues par partie et pastille d'état. La page s'affiche tout de suite ; les pastilles (visite blanche,
 * 30 jours) arrivent juste après, sans la bloquer.
 */
export default async function HaccpRegistersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  // Gestion des tablettes, heures et rappels : responsables HACCP seulement (v0.383 : ces liens étaient montrés à tous).
  // Audit UX v0.625 (A2) : « Accès contrôleur » aussi (page réservée aux responsables, la tablette cuisine tombait sur
  // « Accès refusé »).
  const manageOnly = new Set(["/haccp/appareils", "/haccp/heures", "/haccp/controleur", "/haccp/importer"]);
  const canManage = hasPermission(s.ctx, "haccp.manage");
  const canRecord = hasPermission(s.ctx, "haccp.record");
  const allowed = HACCP_REGISTER_GROUPS.flatMap((g) => g.items.map((i) => i.href)).filter(
    (h) =>
      (canManage || !manageOnly.has(h)) &&
      (canRecord || h !== "/haccp/alerte") &&
      !(s.tablet && h === "/haccp/dossier"),
  );
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: true, allowEmpty: true });
  const all = scope.selection === "all" && scope.establishments.length > 1;
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const one = (id: string) => haccpVisiteBlanche(s.ctx, id).then(hubStatuses, () => null);
  // « Tous les établissements » (OPS-07) : pire état par registre parmi les sites (6 au plus, comme l'accueil).
  const sites = all ? scope.establishments.slice(0, 6) : [];
  const statuses: Promise<{ statuses: Record<string, HubStatus>; notEvaluated: string[] } | null> = all
    ? Promise.all(sites.map(async (e) => ({ id: e.id, name: e.name, statuses: await one(e.id) }))).then(
        mergeHubStatuses,
      )
    : est
      ? one(est.id).then((r) => (r ? { statuses: r, notEvaluated: [] } : null))
      : Promise.resolve(null);
  const computedAt = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date());
  const statusFor = all
    ? `tous les établissements${scope.establishments.length > 6 ? ` (6 sur ${scope.establishments.length})` : ""}`
    : scope.establishments.length > 1
      ? est?.name
      : undefined;
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="Tout le HACCP" description="Toutes les pages HACCP." />
      <Suspense fallback={<HaccpHub allowed={allowed} statuses={null} />}>
        <WithStatuses allowed={allowed} statuses={statuses} statusFor={statusFor} computedAt={computedAt} />
      </Suspense>
    </>
  );
}

async function WithStatuses({
  allowed,
  statuses,
  statusFor,
  computedAt,
}: {
  allowed: string[];
  statuses: Promise<{ statuses: Record<string, HubStatus>; notEvaluated: string[] } | null>;
  statusFor?: string;
  computedAt: string;
}) {
  const r = await statuses;
  return (
    <HaccpHub
      allowed={allowed}
      statuses={r?.statuses ?? null}
      statusFor={statusFor}
      computedAt={computedAt}
      notEvaluated={r?.notEvaluated ?? []}
    />
  );
}
