import { deMois } from "@/lib/home/dates";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { MONTH_RE, monthTitle, previousMonth, reportLines } from "@/lib/marketing/monthly-report";
import { marketingMonthlyReport, monthlyReportSetting } from "@/lib/services/marketing/monthly-report";
import { ActionForm } from "@/components/ui/action-form";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { PrintButton } from "@/components/ui/print-button";
import { Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { setMonthlyReportAction } from "./actions";

export const metadata: Metadata = { title: "Rapport du mois" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/**
 * Marketing › Aujourd'hui › Rapport du mois (v0.635, audit Marketing lot 2, MKX-14) : avis, fiche Google, réseaux et
 * clients d'un mois, imprimable, et envoi par e-mail le 1er du mois à la personne qui le demande.
 */
export default async function MonthlyReportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  // Ni les avis ni le marketing : page « Accès refusé » au lieu d'une erreur (chantier 13, C13-004).
  if (!hasPermission(s.ctx, "reviews.view") && !hasPermission(s.ctx, "marketing.view"))
    redirect("/acces-refuse?permission=marketing.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const current = todayParis().slice(0, 7);
  const asked = one(sp.mois);
  // Mois réaliste seulement (« ?mois=0001-01 » donnait une erreur 500, tour 8 Marketing).
  const month = MONTH_RE.test(asked) && asked >= "2000-01" && asked <= current ? asked : previousMonth(current);
  const [r, setting] = await Promise.all([
    marketingMonthlyReport(s.ctx, est.id, month),
    monthlyReportSetting(s.ctx, est.id),
  ]);
  const manage = hasPermission(s.ctx, "marketing.manage");
  const nav = (m: string) => `/marketing-aujourdhui/rapport?${new URLSearchParams({ e: est.id, mois: m })}`;
  const next = (() => {
    let y = Number(month.slice(0, 4)),
      m = Number(month.slice(5, 7)) + 1;
    if (m === 13) {
      m = 1;
      y += 1;
    }
    const k = `${y}-${String(m).padStart(2, "0")}`;
    return k <= current ? k : null;
  })();
  const link = "inline-flex min-h-11 items-center rounded-lg px-3 text-sm underline lg:min-h-0";
  return (
    <>
      <PageHeader
        eyebrow={`Marketing · ${est.name}`}
        title={`Rapport ${deMois(monthTitle(month))}`}
        description={month === current ? "Mois en cours : les chiffres ne sont pas définitifs." : undefined}
        actions={
          <>
            <EstablishmentPicker
              action="/marketing-aujourdhui/rapport"
              establishments={scope.establishments}
              selected={est.id}
              keep={{ mois: month }}
            />
            <PrintButton />
          </>
        }
      />
      <nav className="mb-4 flex flex-wrap gap-2 print:hidden" aria-label="Choisir le mois">
        <Link href={nav(previousMonth(month))} className={link}>
          ← {monthTitle(previousMonth(month))}
        </Link>
        {next && (
          <Link href={nav(next)} className={link}>
            {monthTitle(next)} →
          </Link>
        )}
      </nav>
      <div className="grid gap-4 md:grid-cols-2" data-monthly-report={month}>
        {reportLines(r).map((sec) => (
          <Card key={sec.title}>
            <CardTitle>{sec.title}</CardTitle>
            <ul className="mt-2 space-y-1 text-sm">
              {sec.lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
      <Card className="mt-4 print:hidden" data-monthly-mail={setting.receives ? "on" : "off"}>
        <CardTitle hint="Le 1er de chaque mois à partir de 8 h, pour le mois écoulé. Seule la personne qui le demande le reçoit, avec ses droits.">
          Recevoir ce résumé par e-mail
        </CardTitle>
        <p className="mt-1 text-sm text-muted">
          {setting.by
            ? !setting.receives
              ? `${setting.byName ?? "La personne qui le recevait"} n'a plus accès à ce résumé : personne ne le reçoit.`
              : setting.mine
                ? "Vous le recevez chaque mois."
                : `${setting.byName ?? "Une autre personne"} le reçoit chaque mois.${manage ? " Il part à une seule personne : si vous le demandez, vous le recevrez à sa place." : ""}`
            : "Aucun envoi pour l'instant."}
          {setting.last ? ` Dernier envoi : ${monthTitle(setting.last)}.` : ""}
        </p>
        {manage && (
          <div className="mt-3">
            <ActionForm
              action={setMonthlyReportAction}
              hidden={{ establishmentId: est.id, on: setting.mine ? "0" : "1" }}
              submit={setting.mine ? "Ne plus le recevoir" : "Le recevoir chaque mois"}
            />
          </div>
        )}
      </Card>
    </>
  );
}
