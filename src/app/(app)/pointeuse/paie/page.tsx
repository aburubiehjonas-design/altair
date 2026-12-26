import "@/components/ui/phone-cards.css";
import { deMois } from "@/lib/home/dates";
import { Ensuite } from "@/components/ui/ensuite";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { payrollMonth } from "@/lib/services/team/payroll";
import { Alert, EmptyState, PageHeader } from "@/components/ui/primitives";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { hasPermission } from "@/lib/auth/permissions";
import { DeductionsCard } from "./deductions-card";
import { nomCherche } from "../staff-search";
import { AVerifier } from "./a-verifier";
import { ChoixMois } from "./choix-mois";
import { fr } from "./paie-commun";
import { TableauPaie } from "./tableau-paie";

export const metadata: Metadata = { title: "Préparation de la paie" };
const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];

export default async function PayrollPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("clock.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const today = todayParis();
  const raw = typeof sp.m === "string" ? sp.m : "";
  const defaultMonth = (() => {
    const d = new Date(`${today.slice(0, 7)}-01T12:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - (Number(today.slice(8, 10)) <= 10 ? 1 : 0));
    return d.toISOString().slice(0, 7);
  })();
  const month = /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(raw) ? raw : defaultMonth;
  const p = est ? await payrollMonth(s.ctx, est.id, month) : null;
  const label = `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
  const cherche = nomCherche(sp.q);
  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Préparation de la paie"
        description="Tout ce que la comptable doit savoir pour la paie du mois : heures travaillées, heures complémentaires et supplémentaires, repas pris sur place, absences. Le bulletin reste fait par votre cabinet."
        actions={<ChoixMois establishments={scope.establishments} estId={est?.id} month={month} />}
      />
      {!est || !p ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="space-y-4">
          <Alert tone="info" title="Pour envoyer à la comptable : RH › Fin de mois">
            Cette page détaille le calcul. L&apos;envoi se fait en un seul endroit, avec les contrôles et le fichier
            Excel.{" "}
            <Link href={`/rh/fin-de-mois?e=${est.id}&mois=${month}`} className="font-medium underline">
              Ouvrir la Fin de mois
            </Link>
            <br />« Sup. » = heures au-delà du contrat, à ajouter au bulletin ; « Majorées du contrat » = déjà dans le
            salaire mensuel.
          </Alert>
          <p className="text-sm text-muted">
            {est.name} · paie {deMois(label)} : semaines du lundi {fr(p.from)} au dimanche {fr(p.to)} ({p.weeks}{" "}
            semaines dont le lundi tombe dans le mois). Absences&nbsp;: mois civil.
          </p>
          {p.hourBank && (
            <Alert tone="info" title="Bande d'heures activée">
              Chaque salarié est payé sur la base de son contrat : seules les heures majorées prévues au contrat (39 h :
              de la 36e à la 39e heure) sont comptées, dans la colonne « Majorées du contrat ». L&apos;écart de chaque
              semaine va au compteur, dans{" "}
              <Link href={`/planning/bande-heures?e=${est.id}`} className="underline">
                Bande d&apos;heures
              </Link>
              .
            </Alert>
          )}
          <AVerifier rows={p.rows} estId={est.id} />
          {!p.rows.length ? (
            <EmptyState title="Aucune heure ce mois-ci">
              Rien n&apos;est planifié, validé ni pointé sur ces semaines.
            </EmptyState>
          ) : (
            <TableauPaie p={p} estId={est.id} month={month} cherche={cherche} />
          )}
          {hasPermission(s.ctx, "team.sensitive") && (
            <Ensuite telephone>
              <DeductionsCard
                ctx={s.ctx}
                establishmentId={est.id}
                month={month}
                employees={p.rows.map((r) => ({ id: r.employee.id, name: r.employee.name }))}
              />
            </Ensuite>
          )}
        </div>
      )}
    </>
  );
}
