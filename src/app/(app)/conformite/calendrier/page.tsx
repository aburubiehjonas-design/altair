import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { DEADLINE_KIND_LABEL, RETENTION_RULES, dsnDayFor } from "@/lib/admin/calendar";
import { adminCalendar } from "@/lib/services/finance/admin-calendar";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  Label,
  PageHeader,
  Select,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import { saveCalendarSettingsAction } from "./actions";

export const metadata: Metadata = { title: "Calendrier fiscal et social" };
const fr = (iso: string) => iso.split("-").reverse().join("/");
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
const KIND_TONE = {
  tva: "info",
  social: "warning",
  impot_societes: "neutral",
  cfe: "neutral",
  liasse: "success",
} as const;
const daysUntil = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export default async function CalendrierPage() {
  const s = await requirePage("compliance.view");
  const today = todayParis();
  const manage = hasPermission(s.ctx, "compliance.manage");
  const cal = await adminCalendar(s.ctx, today, 12);
  const byMonth = new Map<string, typeof cal.deadlines>();
  for (const d of cal.deadlines) byMonth.set(d.date.slice(0, 7), [...(byMonth.get(d.date.slice(0, 7)) ?? []), d]);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Conformité"
        title="Calendrier fiscal et social"
        description="TVA, DSN et cotisations URSSAF, impôt sur les sociétés, CFE et comptes annuels pour les 12 prochains mois, calculés depuis vos réglages et l'effectif de l'équipe. Obligations liées à l'effectif et durées de conservation des documents."
        actions={
          <a href="/conformite/calendrier/ics" className={buttonClass("secondary", "sm")} data-testid="ics-link">
            Ajouter à mon agenda (.ics)
          </a>
        }
      />
      <div className="mb-6">
        <Alert tone="info" title="Règles à faire valider par votre expert-comptable et votre cabinet de paie">
          Les dates viennent de références citées sous chaque échéance, mais dépendent de votre entreprise (jour de TVA
          fixé par le service des impôts, exercice, régime). ALTAIR prévient 7 jours avant dans les Alertes ; il ne
          déclare ni ne paie rien.
        </Alert>
      </div>
      {cal.missing.length > 0 && (
        <Card className="mb-6" data-testid="calendar-missing">
          <CardTitle hint="sans ces réglages, l'échéance n'est pas calculée (jamais inventée)">
            Donnée manquante
          </CardTitle>
          <ul className="divide-y divide-border text-sm">
            {cal.missing.map((m) => (
              <li key={m.what} className="py-2.5 first:pt-0 last:pb-0">
                <Link href={m.href} className="font-medium text-accent hover:underline">
                  {m.what}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <Card className="min-w-0">
          <CardTitle hint={`du ${fr(today)} au ${fr(cal.deadlines.at(-1)?.date ?? today)}`}>Échéances</CardTitle>
          {!cal.deadlines.length ? (
            <EmptyState title="Aucune échéance calculable">Complétez les réglages ci-contre.</EmptyState>
          ) : (
            <div className="space-y-5" data-testid="deadlines">
              {[...byMonth].map(([m, list]) => (
                <section key={m}>
                  <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted">
                    {MONTHS[Number(m.slice(5, 7)) - 1]} {m.slice(0, 4)}
                  </h3>
                  <ul className="divide-y divide-border">
                    {list.map((d, i) => {
                      const n = daysUntil(today, d.date);
                      return (
                        <li key={`${d.date}-${d.kind}-${i}`} className="py-3.5 text-sm" data-kind={d.kind}>
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <p className="min-w-0">
                              <span className="num mr-2 font-medium">{fr(d.date)}</span>
                              {d.title}
                            </p>
                            <span className="flex gap-1.5">
                              <Badge tone={KIND_TONE[d.kind]}>{DEADLINE_KIND_LABEL[d.kind]}</Badge>
                              {n <= 7 && <Badge tone="warning">{n === 0 ? "Aujourd'hui" : `Dans ${n} j`}</Badge>}
                            </span>
                          </div>
                          <p className="mt-1.5 text-meta leading-relaxed text-muted">
                            {d.companyName}
                            {d.establishmentName ? ` · ${d.establishmentName}` : ""} · {d.detail}
                          </p>
                          <p className="mt-1 text-xs leading-relaxed text-muted">Règle : {d.source}</p>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </Card>
        <div className="min-w-0 space-y-6">
          {cal.companies.map((c, ci) => (
            <Card key={c.id} id={ci === 0 ? "reglages" : undefined} data-company={c.name}>
              <CardTitle hint="effectif tiré de l'équipe : salariés sous contrat aujourd'hui, hors dirigeants et stagiaires">
                {c.name}
              </CardTitle>
              <p className="mb-3 text-sm">
                Effectif : <span className="num font-semibold">{c.headcount}</span> salarié(s) · DSN le {dsnDayFor(c)}{" "}
                du mois
              </p>
              <ul className="mb-4 space-y-2 text-sm" data-testid="thresholds">
                {c.thresholds.map((t) => (
                  <li key={t.code} data-threshold={t.code} data-state={t.state}>
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-medium">{t.title}</span>
                      <Badge tone={t.state === "atteint" ? "warning" : t.state === "proche" ? "info" : "neutral"}>
                        {t.state === "atteint"
                          ? `Concerné (≥ ${t.min})`
                          : t.state === "proche"
                            ? `Bientôt (${t.min})`
                            : `À partir de ${t.min}`}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted">
                      {t.detail} {t.source}
                    </p>
                  </li>
                ))}
              </ul>
              {manage ? (
                <ActionForm
                  action={saveCalendarSettingsAction}
                  hidden={{ companyId: c.id }}
                  submit="Enregistrer les réglages"
                >
                  <div>
                    <Label htmlFor={`fy-${c.id}`}>Mois de clôture de l&apos;exercice</Label>
                    <Select
                      id={`fy-${c.id}`}
                      name="fiscalYearEndMonth"
                      defaultValue={c.settings?.fiscalYearEndMonth ? String(c.settings.fiscalYearEndMonth) : ""}
                    >
                      <option value="">Donnée manquante</option>
                      {MONTHS.map((m, i) => (
                        <option key={m} value={i + 1}>
                          {m}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor={`is-${c.id}`}>Impôt sur les sociétés</Label>
                    <Select
                      id={`is-${c.id}`}
                      name="corporateTax"
                      defaultValue={
                        c.settings?.corporateTax === true ? "oui" : c.settings?.corporateTax === false ? "non" : ""
                      }
                    >
                      <option value="">Donnée manquante</option>
                      <option value="oui">Oui (SAS, SARL…)</option>
                      <option value="non">Non (impôt sur le revenu)</option>
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor={`dsn-${c.id}`}>Jour de la DSN</Label>
                    <Select
                      id={`dsn-${c.id}`}
                      name="dsnDay"
                      defaultValue={c.settings?.dsnDay ? String(c.settings.dsnDay) : ""}
                    >
                      <option value="">Selon l&apos;effectif (automatique)</option>
                      <option value="5">Le 5</option>
                      <option value="15">Le 15</option>
                    </Select>
                  </div>
                  <p className="text-xs text-muted">
                    TVA : régime et jour par établissement dans{" "}
                    {c.establishments.map((e, i) => (
                      <span key={e.id}>
                        {i > 0 && ", "}
                        <Link href={`/banque?e=${e.id}`} className="text-accent hover:underline">
                          {e.name}
                        </Link>
                        {e.vatRegime
                          ? ` (${e.vatRegime === "monthly" ? "mensuelle" : "trimestrielle"}, le ${e.vatDueDay})`
                          : " (à renseigner)"}
                      </span>
                    ))}
                    .
                  </p>
                </ActionForm>
              ) : (
                <p className="text-xs text-muted">Réglages tenus par la direction.</p>
              )}
            </Card>
          ))}
        </div>
      </div>
      <Card className="mt-6">
        <CardTitle hint="à faire valider (expert-comptable, juriste, DPO) ; ALTAIR n'efface rien de lui-même">
          Durées de conservation
        </CardTitle>
        <div className="overflow-x-auto">
          <table className={tableClass} data-testid="retention">
            <thead>
              <tr>
                <th>Documents</th>
                <th>Durée</th>
                <th>Référence</th>
                <th>Où dans ALTAIR</th>
              </tr>
            </thead>
            <tbody>
              {RETENTION_RULES.map((r) => (
                <tr key={r.code}>
                  <td>{r.what}</td>
                  <td className="whitespace-nowrap">{r.duration}</td>
                  <td className="text-xs text-muted">{r.source}</td>
                  <td>
                    <Link href={r.href} className="text-accent hover:underline">
                      {r.where}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
