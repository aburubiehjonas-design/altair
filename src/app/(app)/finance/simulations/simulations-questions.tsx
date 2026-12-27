import type { ReactNode } from "react";
import Link from "next/link";
import { FigureCard } from "@/components/finance/figure";
import { Alert, Card, CardTitle, Input, Label, buttonClass } from "@/components/ui/primitives";
import {
  StrategyInputError,
  awaitingInput,
  simulateHire,
  simulateProfitGoal,
  simulateSecondSite,
  type Figure,
  type StrategyBase,
} from "@/lib/finance";

interface QuestionProps {
  base: StrategyBase;
  /** Valeur saisie dans l'adresse. */
  v: (k: string) => string;
  /** Champs cachés qui gardent les réponses des autres questions. */
  hiddenExcept: (names: string[]) => ReactNode;
}

/** Calcul avec la saisie ; refusée, le calcul repart sans elle et la raison s'affiche. */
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

/** « Puis-je embaucher un salarié de plus ? » */
export function HireQuestion({ base, v, hiddenExcept }: QuestionProps) {
  const hireIn = {
    grossMonthly: v("brut"),
    hourlyGross: v("taux"),
    weeklyHours: v("heures"),
    chargePct: v("charges"),
    extraRevenueHt: v("ca"),
  };
  const hire = attempt(
    () => simulateHire(base, hireIn),
    () => simulateHire(base, {}),
  );
  return (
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
  );
}

/** « Combien puis-je investir dans un deuxième restaurant ? » */
export function SecondSiteQuestion({ base, v, hiddenExcept }: QuestionProps) {
  const siteIn = {
    revenueRatioPct: v("ratio"),
    rentHt: v("loyer"),
    investmentHt: v("projet"),
    equity: v("apport"),
    loanRatePct: v("tauxpret"),
    loanYears: v("duree"),
    repaymentSharePct: v("part"),
  };
  const site = attempt(
    () => simulateSecondSite(base, siteIn),
    () => simulateSecondSite(base, {}),
  );
  return (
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
  );
}

/** « Comment gagner tant de plus par mois ? » */
export function ProfitGoalQuestion({ base, v, hiddenExcept }: QuestionProps) {
  const goal = attempt(
    () => simulateProfitGoal(base, v("objectif") || null),
    () => simulateProfitGoal(base, null),
  );
  return (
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
  );
}
