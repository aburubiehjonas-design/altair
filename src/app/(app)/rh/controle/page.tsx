import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listRhShares, rhInspectionCheck } from "@/lib/services/team/rh-inspection";
import { PACK_PIECES, addMonths, isPackInspector } from "@/lib/team/inspection-pack";
import { todayParis } from "@/lib/web/scope";
import { Card, CardTitle, EmptyState } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment } from "../rh-shell";
import { RhShareForm } from "./share-form";
import { AFaire, Choix, DUREES_DU_LIEN, LiensDonnes, PERIODS, ParSalarie, Resume, groupes } from "./parties";

export const metadata: Metadata = { title: "RH · Contrôle URSSAF" };

/**
 * RH › Contrôle URSSAF (v0.394, lot RH D, demande de Jonas du 13/12/2026) : choisir l'organisme et la période, puis un bouton
 * pour le dossier complet (ZIP) et un pour le lien en lecture seule + QR code. Ce qui manque est listé, avec le lien pour corriger.
 */
export default async function RhControlePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const manage = hasPermission(s.ctx, "team.manage");
  const inspector = isPackInspector(sp.org) ? sp.org : "urssaf";
  const n = PERIODS.find((p) => String(p.n) === sp.p)?.n ?? 3;
  const to = todayParis().slice(0, 7),
    from = addMonths(to, -(n - 1));
  const c = await rhInspectionCheck(s.ctx, est.id, { from, to }, undefined, undefined, inspector);
  const shares = manage ? await listRhShares(s.ctx, est.id) : [];
  const zip = `/rh/controle/dossier?e=${est.id}&org=${inspector}&du=${from}&au=${to}`;
  const pieces = PACK_PIECES.filter((p) => p.code !== "visite" || inspector === "inspection_travail");
  const fix = (code: string, id: string) =>
    code === "planning"
      ? (lienOuvrable(s.ctx, `/planning/signatures?e=${est.id}`) ?? `/planning?e=${est.id}`)
      : code === "presence"
        ? `/rh/presence?e=${est.id}`
        : `/equipe/${id}${code === "dpae" || code === "contrat" ? "?onglet=contrats" : ""}`;

  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="controle"
      title="Contrôle URSSAF"
      description="Le dossier du personnel prêt pour un contrôle."
    >
      <Choix est={est.id} inspector={inspector} n={n} />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-5">
          <Resume summary={c.summary} zip={manage ? zip : null} />

          <AFaire groups={groupes(pieces, c.gaps)} href={fix} />

          <ParSalarie rows={c.rows} pieces={pieces} />
        </div>

        {manage && (
          <div className="space-y-5">
            <Card>
              <CardTitle>Lien pour le contrôleur</CardTitle>
              <RhShareForm
                establishmentId={est.id}
                inspector={inspector}
                from={from}
                to={to}
                durations={DUREES_DU_LIEN}
              />
            </Card>
            {shares.length > 0 && <LiensDonnes shares={shares} est={est.id} />}
          </div>
        )}
      </div>
      <p className="mt-6 text-xs text-muted">
        Liste ALTAIR à valider par un professionnel. Jamais transmis : bulletins, n° de sécurité sociale, IBAN, fichiers
        de santé, « À faire ».
      </p>
    </RhShell>
  );
}
