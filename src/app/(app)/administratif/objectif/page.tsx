import { PhoneFold } from "@/components/ui/phone-fold";
import type { Metadata } from "next";
import { FileText } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { pathHidden, viewOf } from "@/lib/modules/packs";
import { hasPermission } from "@/lib/auth/permissions";
import { cents, monthTitle, ofMonth, shiftMonth } from "@/lib/administratif/objectives";
import { objectiveMonth } from "@/lib/services/administratif/administratif-objectifs";
import { quizDaysOf } from "@/lib/services/administratif/administratif-objectifs-envois";
import { todayParis } from "@/lib/web/scope";
import { Alert, EmptyState } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { pickEstablishment } from "../../rh/rh-shell";
import { linkButton } from "../link-button";
import { GoalButton } from "./goal-button";
import { ObjectifShell, PeriodNav, Provenance } from "./parts";
import { shownMonth } from "./periods";
import { Chiffres, Hours, JoursEtCreneaux, Leviers, Semaines } from "./parties";

export const metadata: Metadata = { title: "Administratif · Objectif et analyses" };
/** Administratif › Objectif et analyses (v0.805) : un chiffre tapé, le mois découpé en jours, créneaux, semaines et heures. */
export default async function ObjectifPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("compliance.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  if (!hasPermission(s.ctx, "sales.view"))
    return (
      <EmptyState title="Réservé aux comptes qui voient les ventes">Demandez l&apos;accès à la direction.</EmptyState>
    );
  const today = todayParis();
  const month = shownMonth(sp.mois, today.slice(0, 7));
  const [o, quiz] = await Promise.all([objectiveMonth(s.ctx, est.id, month, today), quizDaysOf(s.ctx, est.id)]);
  const manage = hasPermission(s.ctx, "budget.manage");
  const g = o.goal;
  const link = (m: string) => `/administratif/objectif?e=${est.id}&mois=${m}`;
  const pdf = `/administratif/objectif/pdf?e=${est.id}&mois=${month}`;
  return (
    <ObjectifShell
      tab=""
      description="Vous tapez un seul chiffre : le mois se découpe tout seul avec vos ventes, votre planning et le calendrier."
      est={est}
      ests={scope.establishments}
      actions={
        <>
          {manage && (
            <GoalButton
              establishmentId={est.id}
              month={month}
              title={`Objectif ${ofMonth(month)} ${month.slice(0, 4)}`}
              initial={
                g
                  ? { ttc: g.ttc.replace(/\.00$/, "").replace(".", ","), covers: g.coversTyped ? String(g.covers) : "" }
                  : null
              }
              askHt={!o.canConvert}
              average={o.recentAverage && cents(o.recentAverage)}
            />
          )}
          {g && (
            <a href={pdf} target="_blank" rel="noopener" className={linkButton("primary")}>
              <FileText className="h-4 w-4" aria-hidden />
              Plan du mois (PDF)
            </a>
          )}
        </>
      }
    >
      <PeriodNav
        title={`Objectif ${ofMonth(month)} ${month.slice(0, 4)}`}
        before={{ href: link(shiftMonth(month, -1)), label: `Mois d'avant : ${monthTitle(shiftMonth(month, -1))}` }}
        after={{ href: link(shiftMonth(month, 1)), label: `Mois d'après : ${monthTitle(shiftMonth(month, 1))}` }}
      />
      {!g ? (
        <Alert
          tone="info"
          title={o.goalWithoutVat ? "Objectif connu hors taxes seulement" : "Pas encore d'objectif pour ce mois"}
        >
          {o.goalWithoutVat
            ? "Sans vente importée, ALTAIR ne connaît pas votre TVA : tapez l'objectif TTC pour l'afficher ici."
            : manage
              ? "Tapez le chiffre d'affaires à faire dans le mois : les jours, les semaines, les couverts et les heures se remplissent."
              : "La direction le fixe ici. Les ventes déjà faites restent visibles dans Semaine et Bilan du mois."}
        </Alert>
      ) : (
        <>
          <Chiffres o={o} g={g} month={month} payroll={hasPermission(s.ctx, "finance.view")} />
          {!o.profileKnown && (
            <p className="mt-3 text-sm text-muted" data-equal-days>
              Moins de deux semaines de ventes avant ce mois : l&apos;objectif est partagé à égalité entre les jours. Il
              suivra vos vrais jours forts dès que les ventes seront là.
            </p>
          )}
          <JoursEtCreneaux o={o} />
          <Semaines weeks={o.weeks} goal={g.ttc} today={today} />
          {hasPermission(s.ctx, "finance.view") && o.maxPct && (
            <PhoneFold label="Heures de planning à ne pas dépasser" className="max-sm:mt-5">
              <Hours
                o={o}
                estId={est.id}
                plan={hasPermission(s.ctx, "team.manage") && !pathHidden("/planning", viewOf(s.org!))}
                team={hasPermission(s.ctx, "team.view") && !pathHidden("/rh/objectifs", viewOf(s.org!))}
              />
            </PhoneFold>
          )}
          <PhoneFold label="Leviers et plan d'action" className="max-sm:mt-3">
            <Leviers g={g} openDays={o.openDays} est={est.id} quizDays={quiz.quizDays} />
          </PhoneFold>
        </>
      )}
      <Provenance source={o.source}>
        L&apos;objectif est réparti d&apos;après les ventes des 8 semaines avant le mois (ou des 8 dernières, pour un
        mois préparé à l&apos;avance), les fermetures et les événements saisis.
      </Provenance>
    </ObjectifShell>
  );
}
