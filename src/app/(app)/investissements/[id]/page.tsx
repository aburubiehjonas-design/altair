import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  DSCR_COMFORT,
  SCENARIO_STATUSES,
  VERDICT_LABEL,
  scenarioKindLabel,
  scenarioStatusLabel,
} from "@/lib/investments/rules";
import { ScenarioError, getScenario } from "@/lib/services/finance/investments";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, PageHeader, tableClass } from "@/components/ui/primitives";
import { duplicateScenarioAction, scenarioStatusAction } from "../actions";
import { STATUS_TONE, eur, fr } from "../ui";

export const metadata: Metadata = { title: "Simulation" };
const btn =
  "inline-flex h-11 items-center gap-1.5 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-sm disabled:opacity-50 lg:h-9";

const EXPLAIN: Record<string, string> = {
  confortable: `L'argent disponible couvre les échéances avec une marge d'au moins ${DSCR_COMFORT.replace(".", ",")} fois : c'est le repère que demandent souvent les banques (à confirmer avec la vôtre).`,
  juste:
    "L'argent disponible couvre les échéances, mais avec peu de marge : un mauvais trimestre suffit à créer une tension. Augmentez l'apport, allongez la durée ou négociez le prix.",
  insuffisant:
    "L'argent disponible ne couvre pas les échéances : en l'état, l'affaire ne peut pas rembourser cet emprunt.",
  sans_emprunt: "L'apport couvre tout le besoin : aucun emprunt n'est nécessaire.",
  inconnu: "Saisissez l'EBE de l'affaire pour savoir si elle peut rembourser l'emprunt.",
};

export default async function ScenarioPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("investments.view");
  const { id } = await params;
  const g = await getScenario(s.ctx, id).catch((e) => {
    if (e instanceof ScenarioError) notFound();
    throw e;
  });
  const r = g.scenario,
    sim = g.sim;
  const manage = hasPermission(s.ctx, "investments.manage");
  const hid = { id: r.id };
  const row = (label: string, value: string, strong = false) => (
    <div className="flex justify-between gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className={`num ${strong ? "font-semibold" : ""}`}>{value}</dd>
    </div>
  );
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Investissements"
        title={r.name}
        description={`${scenarioKindLabel(r.kind)}${g.establishmentName ? ` · ${g.establishmentName}` : ""} · emprunt sur ${r.loanYears} ans à ${fr(r.loanRatePct.replace(/\.?0+$/, ""), " %")}`}
        actions={
          manage ? (
            <div className="flex flex-wrap gap-2">
              <Link href={`/investissements/${r.id}/modifier`} className={btn}>
                <Pencil className="h-4 w-4" aria-hidden />
                Modifier
              </Link>
              <ActionForm
                action={duplicateScenarioAction}
                hidden={hid}
                submit="Créer une variante"
                buttonClass={btn}
                className="space-y-0"
              />
            </div>
          ) : undefined
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Badge tone={STATUS_TONE[r.status] ?? "neutral"}>{scenarioStatusLabel(r.status)}</Badge>
        <Badge tone="info">Simulation : estimation, hors comptabilité</Badge>
      </div>
      <div className="mb-6">
        <Alert
          tone={
            sim.verdict === "confortable"
              ? "success"
              : sim.verdict === "juste"
                ? "warning"
                : sim.verdict === "insuffisant"
                  ? "danger"
                  : "info"
          }
          title={`${VERDICT_LABEL[sim.verdict]}${sim.dscr ? ` : couverture de ${fr(sim.dscr)}` : ""}`}
        >
          {EXPLAIN[sim.verdict]}
        </Alert>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Card>
          <p className="text-xs text-muted">Mensualité</p>
          <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">{eur(sim.monthly)}</p>
          <p className="text-xs text-muted">{eur(sim.annualDebt)} par an</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Reste après remboursement</p>
          <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">{eur(sim.afterDebt)}</p>
          <p className="text-xs text-muted">par an, après votre rémunération</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Prix / EBE</p>
          <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">{fr(sim.multiple, " ×")}</p>
          <p className="text-xs text-muted">années d&apos;EBE pour payer le prix</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Emprunt possible</p>
          <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">{eur(sim.maxLoanComfort)}</p>
          <p className="text-xs text-muted">
            avec une couverture de {DSCR_COMFORT.replace(".", ",")} à ce taux et cette durée
          </p>
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardTitle>Financement</CardTitle>
          <dl className="space-y-1.5 text-sm">
            {row("Prix d'achat", eur(r.price))}
            {row("Frais d'acquisition", eur(r.fees))}
            {row("Travaux et équipement", eur(r.works))}
            {row("Stock et trésorerie de départ", eur(r.workingCapital))}
            <div className="border-t border-border pt-1.5">{row("Besoin total", eur(sim.needs), true)}</div>
            {row(`Apport${sim.equityPct ? ` (${fr(sim.equityPct, " %")} du besoin)` : ""}`, eur(sim.equity))}
            {row("Emprunt", eur(sim.loan), true)}
            {row("Intérêts sur la durée", eur(sim.totalInterest))}
            {row("Coût total du crédit (capital + intérêts)", eur(sim.totalCost))}
          </dl>
          <p className="mt-3 text-xs text-muted">
            Hors assurance emprunteur, garanties et frais de dossier : demandez-les à la banque et ajoutez-les aux
            frais.
          </p>
        </Card>
        <Card>
          <CardTitle>Capacité de remboursement (par an)</CardTitle>
          <dl className="space-y-1.5 text-sm">
            {row("Chiffre d'affaires HT", eur(r.revenueHt))}
            {row("EBE", eur(r.ebe))}
            {row("Retraitements", eur(r.adjustments))}
            {row(
              `EBE retraité${sim.ebeMarginPct ? ` (${fr(sim.ebeMarginPct, " %")} du CA)` : ""}`,
              eur(sim.adjustedEbe),
              true,
            )}
            {row("Votre rémunération", `− ${eur(r.ownerPay)}`)}
            {row("Renouvellement du matériel", `− ${eur(r.maintenanceCapex)}`)}
            <div className="border-t border-border pt-1.5">
              {row("Disponible pour rembourser", eur(sim.available), true)}
            </div>
            {row("Échéances de l'emprunt", `− ${eur(sim.annualDebt)}`)}
            {row("Reste", eur(sim.afterDebt), true)}
            {row("Rendement de l'apport", fr(sim.returnOnEquityPct, " % par an"))}
          </dl>
          <p className="mt-3 text-xs text-muted">
            Avant impôt sur les bénéfices : l&apos;expert-comptable chiffrera l&apos;impôt selon la structure retenue.
          </p>
        </Card>
        <Card>
          <CardTitle hint="Couverture de la dette si les hypothèses se dégradent.">
            Et si ça se passe moins bien ?
          </CardTitle>
          <dl className="space-y-1.5 text-sm">
            {row("Hypothèses saisies", fr(sim.dscr))}
            {row("EBE en baisse de 10 %", fr(sim.sensitivity.ebeMinus10))}
            {row("EBE en baisse de 20 %", fr(sim.sensitivity.ebeMinus20))}
            {row("Taux plus élevé d'un point", fr(sim.sensitivity.ratePlus1))}
          </dl>
          <p className="mt-3 text-xs text-muted">En dessous de 1, l&apos;affaire ne rembourse plus ses échéances.</p>
        </Card>
        {sim.schedule.length > 0 && (
          <Card className="min-w-0 overflow-x-auto p-0">
            <div className="px-4 pt-4">
              <CardTitle>Tableau d&apos;amortissement</CardTitle>
            </div>
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>Année</th>
                  <th className="text-right">Échéances</th>
                  <th className="text-right">Intérêts</th>
                  <th className="text-right">Capital</th>
                  <th className="text-right">Reste dû</th>
                </tr>
              </thead>
              <tbody>
                {sim.schedule.map((y) => (
                  <tr key={y.year}>
                    <td>{y.year}</td>
                    <td className="num text-right">{eur(y.payments)}</td>
                    <td className="num text-right">{eur(y.interest)}</td>
                    <td className="num text-right">{eur(y.principal)}</td>
                    <td className="num text-right">{eur(y.remaining)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </div>
      {r.notes && (
        <Card className="mt-6">
          <CardTitle>Notes</CardTitle>
          <p className="whitespace-pre-line text-sm">{r.notes}</p>
        </Card>
      )}
      {manage && (
        <Card className="mt-6">
          <CardTitle>Statut</CardTitle>
          <div className="flex flex-wrap gap-2">
            {SCENARIO_STATUSES.filter((x) => x.code !== r.status).map((x) => (
              <ActionForm
                key={x.code}
                action={scenarioStatusAction}
                hidden={{ ...hid, status: x.code }}
                submit={x.label}
                buttonClass={btn}
                className="space-y-0"
              />
            ))}
          </div>
        </Card>
      )}
    </>
  );
}
