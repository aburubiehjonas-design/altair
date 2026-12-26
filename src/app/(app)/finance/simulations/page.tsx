import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { LateSalesAlert } from "@/components/finance/late-sales";
import { strategyBase } from "@/lib/services/finance/strategy";
import {
  STRATEGY_DISCLAIMER,
  StrategyInputError,
  awaitingInput,
  baseGapsText,
  simulateHire,
  simulateProfitGoal,
  simulateSecondSite,
  type Figure,
} from "@/lib/finance";
import { Alert, Card, CardTitle, Input, Label, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { FigureCard } from "@/components/finance/figure";
import { monthLabel } from "@/lib/finance/fixed-charges";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { pluriel } from "@/lib/format/pluriel";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Simulations" };

const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
const fmtDay = (d: string) => d.split("-").reverse().join("/");

function attempt<T>(fn: () => T, fallback: () => T): { value: T; error: string | null } {
  try {
    return { value: fn(), error: null };
  } catch (e) {
    if (e instanceof StrategyInputError) return { value: fallback(), error: e.message };
    throw e;
  }
}

function Field({
  id,
  name,
  label,
  hint,
  value,
  placeholder,
}: {
  id: string;
  name: string;
  label: string;
  hint?: string;
  value: string;
  placeholder?: string;
}) {
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} name={name} inputMode="decimal" defaultValue={value} placeholder={placeholder} />
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

function Figures({
  figures,
  noSales,
  waiting,
}: {
  figures: Figure[];
  noSales: boolean;
  waiting?: { keys: readonly string[]; ask: string } | null;
}) {
  // Sans aucune vente, l'encadré du haut dit déjà quoi faire : seuls les chiffres connus restent (C19-229).
  const shown = figures.filter((f) => (noSales ? f.value !== null : !waiting?.keys.includes(f.key)));
  return (
    <>
      {waiting && (
        <p className="mt-4 text-sm text-muted" data-sim-waiting>
          {waiting.ask}
        </p>
      )}
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((f, i) => (
          <FigureCard key={f.key} figure={f} emphasis={i === 0} />
        ))}
      </div>
    </>
  );
}

export default async function SimulationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const base = await strategyBase(s.ctx, scope.establishmentIds, todayParis());
  const gaps = baseGapsText(base.gaps, monthLabel);
  const v = (k: string) => str(sp[k]);
  const hireIn = {
    grossMonthly: v("brut"),
    hourlyGross: v("taux"),
    weeklyHours: v("heures"),
    chargePct: v("charges"),
    extraRevenueHt: v("ca"),
  };
  const siteIn = {
    revenueRatioPct: v("ratio"),
    rentHt: v("loyer"),
    investmentHt: v("projet"),
    equity: v("apport"),
    loanRatePct: v("tauxpret"),
    loanYears: v("duree"),
    repaymentSharePct: v("part"),
  };
  const hire = attempt(
    () => simulateHire(base, hireIn),
    () => simulateHire(base, {}),
  );
  const site = attempt(
    () => simulateSecondSite(base, siteIn),
    () => simulateSecondSite(base, {}),
  );
  const goal = attempt(
    () => simulateProfitGoal(base, v("objectif") || null),
    () => simulateProfitGoal(base, null),
  );
  const keepAll = Object.fromEntries(Object.entries(sp).filter(([, x]) => typeof x === "string")) as Record<
    string,
    string
  >;
  const hiddenExcept = (prefixes: string[]) =>
    Object.entries(keepAll)
      .filter(([k]) => !prefixes.includes(k))
      .map(([k, x]) => <input key={k} type="hidden" name={k} value={x} />);

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Finance"
        title="Simulations"
        description={`Réponses chiffrées aux grandes questions, calculées sur la moyenne mensuelle ${base.months > 1 ? `de vos ${base.months} derniers mois complets` : "de votre dernier mois complet"} (${fmtDay(base.period.from)} → ${fmtDay(base.period.to)}) : ventes importées, achats, charges et masse salariale estimée. Rien n'est enregistré.`}
        actions={
          scope.establishments.length > 1 ? (
            <form method="get" action="/finance/simulations" className="flex items-end gap-2">
              {hiddenExcept(["e"])}
              <Select
                name="e"
                defaultValue={scope.selection}
                aria-label="Établissement"
                className="h-9 min-w-48 text-meta"
              >
                <option value="all">Tous les établissements</option>
                {scope.establishments.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
              <SubmitOnChange />
              <button
                data-soc-fallback
                type="submit"
                className="h-10 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-sm"
              >
                Afficher
              </button>
            </form>
          ) : undefined
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}
      {base.salesStart && (
        <div className="mb-4" data-simulation-short-base>
          <Alert
            tone="info"
            title={`Vos ventes commencent le ${fmtDay(base.salesStart)} : la moyenne porte sur ${pluriel(base.months, "mois", "mois")} au lieu de 3. Les réponses seront plus sûres avec le temps.`}
          />
        </div>
      )}
      {!!base.missingMonths?.length && (
        <div className="mb-4" data-simulation-missing-months>
          <Alert
            tone="info"
            title={`Aucun chiffre d'affaires connu en ${base.missingMonths.map((m) => monthLabel(m)).join(", ")} : la moyenne porte sur ${pluriel(base.months, "mois", "mois")} au lieu de 3.`}
          />
        </div>
      )}
      {base.revenueHt !== null && base.sales && (
        <LateSalesAlert
          {...base.sales}
          fromBooks={false}
          names={new Map(scope.establishments.map((e) => [e.id, e.name]))}
          effect="ces réponses sont sans doute trop prudentes"
          holesEffect="ces réponses sont trop prudentes"
        />
      )}
      {base.revenueHt !== null && gaps && (
        <div className="mb-4" data-simulation-gaps>
          <Alert tone="warning" title="Réponses trop optimistes : il manque des charges.">
            Dans la base de calcul : {gaps}. Le vrai résultat est plus bas.{" "}
            <LienIci className="text-accent hover:underline" href="/finance/charges">
              Compléter les charges
            </LienIci>
          </Alert>
        </div>
      )}
      {base.revenueHt === null && (
        <div className="mb-4">
          <Alert tone="info" title="Pas encore de ventes sur les 3 derniers mois.">
            Importez vos ventes dans{" "}
            <LienIci className="text-accent hover:underline" href="/ventes">
              Ventes
            </LienIci>{" "}
            pour obtenir des réponses chiffrées.
          </Alert>
        </div>
      )}

      <Card data-sim-hire>
        <CardTitle hint="Coût chargé = brut × (1 + charges patronales). Le CA à ajouter couvre ce coût avec votre taux de marge sur coûts variables.">
          Puis-je embaucher un salarié de plus ?
        </CardTitle>
        {hire.error && (
          <div className="mb-3">
            <Alert tone="warning" title={hire.error} />
          </div>
        )}
        <form
          method="get"
          action="/finance/simulations"
          className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6"
          aria-label="Hypothèses d'embauche"
        >
          {hiddenExcept(["brut", "taux", "heures", "charges", "ca"])}
          <Field id="h-brut" name="brut" label="Brut mensuel (€)" value={v("brut")} placeholder="ex. 2 100" />
          <Field id="h-taux" name="taux" label="ou taux horaire brut" value={v("taux")} placeholder="ex. 12,50" />
          <Field id="h-heures" name="heures" label="× heures / semaine" value={v("heures")} placeholder="ex. 35" />
          <Field
            id="h-charges"
            name="charges"
            label="Charges patronales (%)"
            value={v("charges")}
            placeholder={base.employerChargePct?.replace(".", ",") ?? "à renseigner"}
            hint="vide = taux des paramètres de masse salariale"
          />
          <Field id="h-ca" name="ca" label="CA HT en plus attendu / mois" value={v("ca")} placeholder="0" />
          <div className="flex items-end">
            <button type="submit" className={buttonClass()}>
              Calculer
            </button>
          </div>
        </form>
        {hire.value.verdict && (
          <p className="mt-4 text-sm font-medium" data-sim-verdict="hire">
            {hire.value.verdict}
          </p>
        )}
        <Figures noSales={base.revenueHt === null} figures={hire.value.figures} waiting={awaitingInput.hire(hireIn)} />
      </Card>

      <Card className="mt-6" data-sim-site>
        <CardTitle hint="Le nouveau restaurant garde vos proportions actuelles (produits, salaires) et vos charges fixes, sauf le loyer. Capacité = votre apport, plus ce que son résultat prévu permet de rembourser.">
          Combien puis-je investir dans un deuxième restaurant ?
        </CardTitle>
        {site.error && (
          <div className="mb-3">
            <Alert tone="warning" title={site.error} />
          </div>
        )}
        <form
          method="get"
          action="/finance/simulations"
          className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8"
          aria-label="Hypothèses du deuxième restaurant"
        >
          {hiddenExcept(["ratio", "loyer", "projet", "apport", "tauxpret", "duree", "part"])}
          <Field id="s-ratio" name="ratio" label="CA vs actuel (%)" value={v("ratio")} placeholder="100" />
          <Field id="s-loyer" name="loyer" label="Loyer HT / mois" value={v("loyer")} placeholder="comme l'actuel" />
          <Field
            id="s-projet"
            name="projet"
            label="Coût du projet (€ HT)"
            value={v("projet")}
            placeholder="ex. 350 000"
          />
          <Field id="s-apport" name="apport" label="Apport (€)" value={v("apport")} placeholder="0" />
          <Field id="s-taux" name="tauxpret" label="Taux annuel (%)" value={v("tauxpret")} placeholder="4" />
          <Field id="s-duree" name="duree" label="Durée (ans)" value={v("duree")} placeholder="7" />
          <Field
            id="s-part"
            name="part"
            label="Part du résultat (%)"
            value={v("part")}
            placeholder="60"
            hint="consacrée au remboursement"
          />
          <div className="flex items-end">
            <button type="submit" className={buttonClass()}>
              Calculer
            </button>
          </div>
        </form>
        {site.value.verdict && (
          <p className="mt-4 text-sm font-medium" data-sim-verdict="site">
            {site.value.verdict}
          </p>
        )}
        <Figures noSales={base.revenueHt === null} figures={site.value.figures} waiting={awaitingInput.site(siteIn)} />
      </Card>

      <Card className="mt-6" data-sim-goal>
        <CardTitle hint="Chaque ligne indique l'effort qui suffirait seul. En pratique, combinez plusieurs leviers plus petits.">
          Comment gagner {goal.value.target === "5000.00" ? "5\u00a0000\u00a0€" : "ce montant"} de plus par mois ?
        </CardTitle>
        {goal.error && (
          <div className="mb-3">
            <Alert tone="warning" title={goal.error} />
          </div>
        )}
        <form
          method="get"
          action="/finance/simulations"
          className="flex flex-wrap items-end gap-3"
          aria-label="Bénéfice visé"
        >
          {hiddenExcept(["objectif"])}
          <Field
            id="g-obj"
            name="objectif"
            label="Bénéfice en plus visé (€ / mois)"
            value={v("objectif")}
            placeholder="5 000"
          />
          <button type="submit" className={buttonClass()}>
            Calculer
          </button>
        </form>
        <Figures noSales={base.revenueHt === null} figures={goal.value.figures} />
        <p className="mt-3 text-sm text-muted">
          Pour passer à l&apos;action : le{" "}
          <Link className="text-accent hover:underline" href="/finance/previsions">
            simulateur « et si »
          </Link>{" "}
          pour combiner les leviers.
        </p>
      </Card>
      <p className="mt-4 text-xs text-muted">{STRATEGY_DISCLAIMER}</p>
    </>
  );
}
