import type { Metadata } from "next";
import { Square, SquareCheck } from "lucide-react";
import Link from "next/link";
import { phraseExoneration } from "@/lib/team/transport";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { needsAction, transportBoard } from "@/lib/services/team/transport";
import { todayParis } from "@/lib/web/scope";
import { Ailleurs } from "@/components/ui/ailleurs";
import { pluriel } from "@/lib/format/pluriel";
import "@/components/ui/phone-cards.css";
import { ActionForm } from "@/components/ui/action-form";
import { Card, EmptyState } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment } from "../rh-shell";
import { sendRequestsAction } from "./actions";
import { btn, type Adresse } from "./commun";
import { ChoixDuMois, Totaux } from "./resume";
import { Tableau } from "./tableau";
import { Dossier } from "./dossier";
import { Ajout } from "./ajout";

export const metadata: Metadata = { title: "RH · Navigo et transports" };

const MONTH = /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/;

/**
 * RH › Navigo et transports (audit RH du 20/12, maquette validée) : tous les salariés sur une page, l'état de leur
 * justificatif, le montant à mettre sur la paie et les actions (vérifier, relancer, ajouter). Rien n'est demandé deux fois.
 */
export default async function RhTransportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const today = todayParis();
  const month = typeof sp.mois === "string" && MONTH.test(sp.mois) ? sp.mois : today.slice(0, 7);
  const all = sp.tout === "1";
  const canManage = hasPermission(s.ctx, "team.manage");
  const board = await transportBoard(s.ctx, est.id, month, today);
  const shown = all ? board.rows : board.rows.filter((r) => needsAction(r.status));
  const actionCount = board.rows.filter((r) => needsAction(r.status)).length;
  const openId = typeof sp.salarie === "string" ? sp.salarie : null;
  const sel = board.rows.find((r) => r.employeeId === openId) ?? null;
  const q: Adresse = (extra) => {
    const p = new URLSearchParams({ e: est.id, mois: month, ...(all ? { tout: "1" } : {}) });
    for (const [k, v] of Object.entries(extra))
      if (v === null) p.delete(k);
      else p.set(k, v);
    return `/rh/transports?${p.toString()}`;
  };
  const missing = board.totals.manquant + board.totals.expire;
  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="transports"
      title="Navigo et transports"
      description="Abonnements des salariés, justificatifs et montant à mettre sur la paie. Rien n'est demandé deux fois."
    >
      <ChoixDuMois month={month} sent={board.sent} href={q} />
      <Ailleurs
        here={est.id}
        restaurants={scope.establishments}
        count={async (id) => (await transportBoard(s.ctx, id, month, today)).totals.a_verifier}
        label={(n) => `${pluriel(n, "justificatif")} à vérifier`}
        href={(id) => `/rh/transports?e=${id}&mois=${month}`}
      />
      <Totaux totals={board.totals} payrollTotal={board.payrollTotal} month={month} />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <Link
          href={all ? q({ tout: null }) : q({ tout: "1" })}
          className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted hover:text-fg"
          data-transport-filter
        >
          {/* Audit design D-26 (v0.755) : icônes de la bibliothèque au lieu des caractères ☐/☑ et ◀/▶. */}
          {all ? (
            <Square className="h-4 w-4" aria-hidden />
          ) : (
            <SquareCheck className="h-4 w-4 text-accent" aria-hidden />
          )}
          Seulement ceux qui demandent une action ({actionCount})
        </Link>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            {missing + board.totals.expire_bientot > 0 && (
              <ActionForm
                action={sendRequestsAction}
                hidden={{ establishmentId: est.id, month }}
                submit={`Relancer ${missing + board.totals.expire_bientot === 1 ? "le salarié" : `les ${missing + board.totals.expire_bientot}`}`}
                buttonClass={`${btn} bg-accent text-white`}
                className="space-y-0"
              />
            )}
            <Link href={q({ salarie: "nouveau" }) + "#panneau"} className={`${btn} border border-border`}>
              Ajouter un abonnement
            </Link>
          </div>
        )}
      </div>
      <Card>
        {!shown.length ? (
          <p className="text-sm text-muted" data-transport-empty>
            {!board.rows.length
              ? "Aucun salarié sous contrat ce mois-ci."
              : board.rows.every((r) => r.status === "non_concerne")
                ? "Rien à faire ce mois-ci : aucun abonnement n'est suivi."
                : "Rien à faire ce mois-ci : tous les dossiers sont à jour."}
          </p>
        ) : (
          <Tableau
            rows={shown}
            sensitive={board.sensitive}
            establishmentId={est.id}
            month={month}
            canManage={canManage}
            href={q}
          />
        )}

        {sel && <Dossier sel={sel} sensitive={board.sensitive} canManage={canManage} href={q} />}

        {canManage && (sel || openId === "nouveau") && <Ajout sel={sel} rows={board.rows} month={month} />}
      </Card>
      <p className="mt-3 text-xs text-muted" data-transport-rules>
        Prise en charge minimale 50 % (art. L3261-2, R3261-1). Titre annuel payé par part mensuelle (R3261-4). Temps
        partiel sous le mi-temps : au prorata (R3261-9). {phraseExoneration(month)} Un justificatif n&apos;est jamais
        validé automatiquement.
      </p>
    </RhShell>
  );
}
