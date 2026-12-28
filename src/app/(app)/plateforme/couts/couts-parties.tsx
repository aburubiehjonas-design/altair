/** Administration ALTAIR › Coûts : les morceaux de la page. */
import Link from "next/link";
import { Plus } from "lucide-react";
import { formatEUR, Money } from "@/lib/finance/money";
import { pluriel } from "@/lib/format/pluriel";
import { priceLabel } from "@/lib/billing/pricing";
import { COST_CATEGORIES, costCategoryLabel, monthBalances, underOneCent } from "@/lib/platform/costs";
import { addDays } from "@/lib/billing/calendar";
import type { platformCosts } from "@/lib/services/platform/platform-costs";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, Input, Label, Select } from "@/components/ui/primitives";
import { AdminDialog } from "../admin-dialog";
import { iconButton } from "../tabs";
import { fitTable, moisFr } from "../chiffres/revenue-card";
import { addCostAction, changeCostPriceAction, deleteCostAction, stopCostAction } from "./actions";
import { dateFr } from "@/lib/format/premier-du-mois";

const MANQUANTE = "Donnée manquante";
const eur = (m: Money | null) => (m ? formatEUR(m) : MANQUANTE);
const dayFr = (d: string) =>
  dateFr({ day: "numeric", month: "short", year: "numeric" }).format(new Date(`${d}T12:00:00Z`));
const monthFr = (m: string) =>
  new Date(`${m}-01T12:00:00Z`).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
const nf = new Intl.NumberFormat("fr-FR");

type Couts = Awaited<ReturnType<typeof platformCosts>>;
type Ligne = { l: Couts["lines"][number]; today: string };

/** Ce mois-ci, par restaurant, sur un an. */
export function Tuiles({ c }: { c: Couts }) {
  const tiles: [string, Money | null, string][] = [
    ["Coût d'ALTAIR ce mois-ci", c.total, monthFr(c.month)],
    ["Par restaurant ouvert", c.perRestaurant, `${pluriel(nf.format(c.restaurants), "restaurant")}, hors suspendus`],
    ["Sur un an à ce rythme", c.yearly, "12 mois aux prix d'aujourd'hui"],
  ];
  return (
    <section aria-label="Coût d'ALTAIR">
      <ul className="grid gap-3 sm:grid-cols-3">
        {tiles.map(([label, value, hint]) => (
          <li key={label} className="rounded-[var(--radius-card)] border border-border bg-surface px-4 py-3">
            <span className="block text-xs text-muted">{label}</span>
            <span
              className={value ? "num mt-0.5 block text-2xl font-semibold text-fg" : "mt-1 block text-sm text-muted"}
            >
              {value && underOneCent(value) ? "Moins de 0,01 €" : eur(value)}
            </span>
            <span className="block text-xs text-muted">{hint}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted">
        Suivi d&apos;après les montants TTC saisis ici, pas un résultat comptable : Pennylane reste la comptabilité.
      </p>
    </section>
  );
}

export function AjouterCout({ today }: { today: string }) {
  return (
    <AdminDialog
      id="ajouter-cout"
      title="Ajouter un coût"
      triggerClass={`${iconButton} shrink-0 pointer-coarse:h-11`}
      trigger={
        <>
          <Plus className="h-3.5 w-3.5" aria-hidden />
          Ajouter
        </>
      }
    >
      <ActionForm action={addCostAction} submit="Ajouter le coût" pending="…" reset>
        <div>
          <Label htmlFor="ct-label" required>
            Nom
          </Label>
          <Input id="ct-label" name="label" required minLength={2} maxLength={80} placeholder="Ex. : serveur" />
        </div>
        <div>
          <Label htmlFor="ct-cat">Type</Label>
          <Select id="ct-cat" name="category" defaultValue="serveur">
            {COST_CATEGORIES.map((x) => (
              <option key={x.code} value={x.code}>
                {x.label}
              </option>
            ))}
          </Select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="ct-amount" required>
              Montant TTC (€)
            </Label>
            <Input id="ct-amount" name="amount" required inputMode="decimal" maxLength={30} placeholder="12,50" />
          </div>
          <div>
            <Label htmlFor="ct-period">Payé</Label>
            <Select id="ct-period" name="period" defaultValue="mois">
              <option value="mois">par mois</option>
              <option value="an">par an</option>
            </Select>
          </div>
        </div>
        <div>
          <Label htmlFor="ct-start" required>
            Depuis le
          </Label>
          <Input id="ct-start" name="startedOn" type="date" required defaultValue={today} />
        </div>
      </ActionForm>
    </AdminDialog>
  );
}

function NouveauPrix({ l, today }: Ligne) {
  return (
    <AdminDialog
      id={`prix-${l.id}`}
      title={`Nouveau prix de « ${l.label} »`}
      triggerClass={`${iconButton} pointer-coarse:h-11`}
      trigger="Nouveau prix"
      triggerLabel={`Nouveau prix : ${l.label}`}
    >
      <ActionForm action={changeCostPriceAction} hidden={{ id: l.id }} submit="Enregistrer le nouveau prix" pending="…">
        <p className="text-sm text-muted">
          Aujourd&apos;hui : {formatEUR(Money.of(l.amount))} par {l.period}, depuis le {dayFr(l.startedOn)}. Les mois
          passés gardent ce prix.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor={`prix-montant-${l.id}`} required>
              TTC par {l.period} (€)
            </Label>
            <Input
              id={`prix-montant-${l.id}`}
              name="amount"
              required
              inputMode="decimal"
              maxLength={30}
              placeholder="12,50"
            />
          </div>
          <div>
            <Label htmlFor={`prix-date-${l.id}`} required>
              À partir du
            </Label>
            <Input
              id={`prix-date-${l.id}`}
              name="from"
              type="date"
              required
              min={addDays(l.startedOn, 1)}
              defaultValue={
                // Un abonnement annuel change de prix à son échéance : l'anniversaire reste le même.
                l.renewsOn && l.renewsOn > l.startedOn
                  ? l.renewsOn
                  : l.startedOn < today
                    ? today
                    : addDays(l.startedOn, 1)
              }
            />
          </div>
        </div>
      </ActionForm>
    </AdminDialog>
  );
}

function Arreter({ l, today }: Ligne) {
  return (
    <AdminDialog
      id={`arreter-${l.id}`}
      title={l.endedOn ? `Fin de « ${l.label} »` : `Arrêter « ${l.label} »`}
      triggerClass={`${iconButton} pointer-coarse:h-11`}
      trigger={l.endedOn ? "Changer la fin" : "Arrêter"}
      triggerLabel={`${l.endedOn ? "Changer la fin" : "Arrêter"} : ${l.label}`}
    >
      <ActionForm
        action={stopCostAction}
        hidden={{ id: l.id }}
        submit={l.endedOn ? "Enregistrer" : "Arrêter ce coût"}
        pending="…"
      >
        <Label htmlFor={`fin-${l.id}`}>
          {l.endedOn ? "Dernier jour payé (vide : toujours en cours)" : "Dernier jour payé"}
        </Label>
        <Input
          id={`fin-${l.id}`}
          name="endedOn"
          type="date"
          required={!l.endedOn}
          min={l.startedOn}
          defaultValue={l.endedOn ?? (today < l.startedOn ? l.startedOn : today)}
        />
      </ActionForm>
    </AdminDialog>
  );
}

export function LigneCout({ l, today, soon }: Ligne & { soon: string }) {
  return (
    <li
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0"
      data-cout={l.id}
    >
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-1.5">
          <span className="break-words font-medium text-fg">{l.label}</span>
          {!l.active && <Badge tone="neutral">{l.startedOn > today ? "À venir" : "Arrêté"}</Badge>}
        </p>
        <p className="text-xs text-muted">
          {costCategoryLabel(l.category)} · depuis le {dayFr(l.startedOn)}
          {l.endedOn ? `, jusqu'au ${dayFr(l.endedOn)}` : ""}
        </p>
        {l.renewsOn && (
          <p
            className={`text-xs ${l.renewsOn <= soon ? "font-medium text-fg" : "text-muted"}`}
            data-cout-echeance={l.renewsOn}
          >
            {formatEUR(Money.of(l.amount))} à payer le {dayFr(l.renewsOn)}
            {l.renewsOn <= soon ? " : bientôt" : ""}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="num mr-1 font-semibold max-sm:basis-full sm:text-right">
          {formatEUR(l.monthly)} <span className="text-xs font-normal text-muted">par mois</span>
        </span>
        {!l.endedOn && <NouveauPrix l={l} today={today} />}
        <Arreter key={l.endedOn ?? "en-cours"} l={l} today={today} />
        <ActionForm
          action={deleteCostAction}
          className="space-y-0"
          hidden={{ id: l.id }}
          submit="Supprimer"
          quoi={l.label}
          pending="…"
          buttonClass={`${iconButton} hover:border-danger hover:text-danger pointer-coarse:h-11`}
          confirm={`Supprimer « ${l.label} » ? À utiliser pour une erreur de saisie : la ligne disparaît aussi des mois passés. Pour un abonnement terminé, choisissez « Arrêter ».`}
        />
      </div>
    </li>
  );
}

/** Reçu et dépensé par mois, et combien d'abonnés paient les coûts. */
export function ParMois({
  balances,
  needed,
  price,
  places,
}: {
  balances: ReturnType<typeof monthBalances>;
  needed: number | null;
  price: Parameters<typeof priceLabel>[0];
  places: number;
}) {
  return (
    <Card data-couts-mois>
      <CardTitle hint="Un coût annuel est réparti en douze, un mois entamé compte pour ses jours.">
        Reçu et dépensé par mois
      </CardTitle>
      <div className="overflow-x-auto">
        <table className={fitTable}>
          <thead>
            <tr>
              <th scope="col">Mois</th>
              <th scope="col" className="text-right">
                Reçu
              </th>
              <th scope="col" className="text-right">
                Coût
              </th>
              <th scope="col" className="text-right">
                Reste
              </th>
            </tr>
          </thead>
          <tbody>
            {balances.map((m) => (
              <tr key={m.month} data-bilan={m.month}>
                <td className="text-sm">{moisFr(m.month)}</td>
                <td className="num text-right">{formatEUR(m.received)}</td>
                <td className={m.cost ? "num text-right" : "text-right text-xs text-muted"}>{eur(m.cost)}</td>
                <td className={m.left ? "num text-right font-semibold" : "text-right text-xs text-muted"}>
                  {eur(m.left)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {needed !== null && (
        <p className="mt-3 text-sm" data-seuil>
          {pluriel(needed, "restaurant abonné paie", "restaurants abonnés paient")} les coûts d&apos;un mois, à{" "}
          {priceLabel(price)} HT chacun. Vous en avez {places}.
        </p>
      )}
      <p className="mt-2 text-xs text-muted">
        Reçu : abonnements payés dans le mois. Montants TTC, avant la TVA à reverser et les impôts.
      </p>
    </Card>
  );
}

/** Les restaurants qui utilisent le plus ALTAIR. */
export function Consommation({ usage }: { usage: Couts["usage"] }) {
  return (
    <Card data-couts-usage>
      <CardTitle hint="Les 10 restaurants qui utilisent le plus ALTAIR sur 30 jours.">Consommation</CardTitle>
      {usage.length === 0 ? (
        <p className="text-sm text-muted">Aucune activité ces 30 derniers jours.</p>
      ) : (
        <ul className="divide-y divide-border text-sm">
          {usage.map((u) => (
            <li key={u.id} className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
              <Link
                href={`/plateforme/${u.id}`}
                className="inline-flex min-h-8 min-w-0 items-center break-words font-medium text-accent hover:underline pointer-coarse:min-h-11"
              >
                {u.name}
              </Link>
              <span className="num shrink-0 text-right text-xs text-muted">
                {pluriel(nf.format(u.actions), "action")}
                <span className="block">{pluriel(nf.format(u.emails), "e-mail")}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
