import { LienIci } from "@/components/ui/lien-ici";
import { Ensuite } from "@/components/ui/ensuite";
import { PHONE_CARDS } from "@/components/ui/phone-cards";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, ClipboardList } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { consumptionBetween, listInventories, listItems } from "@/lib/services/purchasing/stock";
import { ModalButton } from "@/components/ui/modal-button";
import { EXPENSE_CATEGORIES, Money, formatEUR, valuationLabel } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { Alert, Card, CardTitle, EmptyState, Select, buttonClass, tableClass } from "@/components/ui/primitives";
import { ModuleHeader } from "@/components/purchasing/module-header";
import { StatusTabs } from "@/components/purchasing/status-tabs";
import { FirstProducts } from "@/components/purchasing/first-products";
import { loadScope } from "../../scope-data";
import { NewInventoryForm, ValuationForm } from "../forms";
import { getValuationMethod } from "@/lib/services/purchasing/valuation";
import { raisonLisible } from "@/lib/errors";
import { countedOnce, firstNames, inventoryPair } from "@/lib/purchasing/inventory-pair";
import { dateFr } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "Inventaires" };
const day = (d: string) => d.split("-").reverse().join("/");
const LONG_DAY = dateFr({
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const longDay = (iso: string) => LONG_DAY.format(new Date(`${iso}T12:00:00Z`));
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter((w) => w.length > 2 || /^[A-Z]/.test(w))
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || name.slice(0, 2).toUpperCase();
function byDay<T extends { inv: { countDate: string } }>(list: T[]): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const x of list) m.set(x.inv.countDate, [...(m.get(x.inv.countDate) ?? []), x]);
  return [...m];
}
const catLabel = (c: string) => EXPENSE_CATEGORIES.find((x) => x.code === c)?.label ?? c;

export default async function StocksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("stock.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const [inventories, products] = await Promise.all([listInventories(s.ctx, scope.establishmentIds), listItems(s.ctx)]);
  const totalItems = products.length;
  const validated = inventories.filter((i) => i.inv.status === "validated");
  const canManage = hasPermission(s.ctx, "stock.manage");
  const etat = sp.etat === "brouillons" || sp.etat === "termines" ? sp.etat : "";
  const shown = inventories.filter((i) => etat === "" || (etat === "termines") === (i.inv.status === "validated"));
  const tabHref = (k: string) => {
    const p = new URLSearchParams();
    if (k) p.set("etat", k);
    if (scope.selection !== "all") p.set("e", scope.selection);
    return `/stocks/inventaires${p.size ? `?${p}` : ""}`;
  };
  const canSetMethod = hasPermission(s.ctx, "structure.manage") && (await coversAllEstablishments(s.ctx));
  const method = await getValuationMethod(s.ctx);
  const { opening: a, closing: b } = inventoryPair(
    validated.map((i) => i.inv),
    {
      opening: typeof sp.debut === "string" ? sp.debut : undefined,
      closing: typeof sp.fin === "string" ? sp.fin : undefined,
    },
  );
  let calc: Awaited<ReturnType<typeof consumptionBetween>> | null = null;
  let calcError: string | null = null;
  if (a && b && a !== b) {
    try {
      calc = await consumptionBetween(s.ctx, a, b);
    } catch (e) {
      calcError = raisonLisible(e, "Calcul impossible pour le moment : rechargez la page.");
    }
  }
  const once = calc && countedOnce(calc.opening.lines, calc.closing.lines);
  const jours = byDay(shown);
  const jour = ([d, list]: ReturnType<typeof byDay<(typeof shown)[number]>>[number]) => (
    <div key={d}>
      <h2 className="mb-3 text-body font-medium text-muted">{longDay(d)}</h2>
      <ul className="grid gap-3">
        {list.map(({ inv, establishmentName, lines, liquide, solideAlimentaire, solideNonAlimentaire }) => {
          const done = inv.status === "validated";
          return (
            <li key={inv.id}>
              <Link
                href={`/stocks/inventaires/${inv.id}`}
                className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-3xl border border-border bg-surface p-4 sm:p-5 shadow-xs hover:border-border-strong touch-manipulation sm:flex-nowrap"
                data-inventory-card={done ? "validated" : "draft"}
              >
                <span className="relative shrink-0">
                  <span className="grid h-14 w-14 place-items-center rounded-2xl border border-border bg-surface text-base font-bold">
                    {initials(establishmentName)}
                  </span>
                  <span
                    className={`absolute -bottom-1.5 -right-1.5 grid h-7 w-7 place-items-center rounded-full border-2 border-surface text-white ${done ? "bg-accent" : "bg-warning"}`}
                    aria-hidden
                  >
                    <ClipboardList className="h-3.5 w-3.5" />
                  </span>
                </span>
                <span className="min-w-0 flex-1 basis-1/2">
                  <span className="block text-xs font-semibold uppercase tracking-[0.08em] text-muted">
                    {done ? "Terminé" : "Brouillon"}
                  </span>
                  <span className="block text-lead font-bold leading-snug">
                    {inv.label ?? `Inventaire du ${day(inv.countDate)}`}
                  </span>
                  <span className="block text-sm text-muted">{establishmentName}</span>
                  {done && inv.totalValue && (
                    <span className="num mt-1 block text-xs leading-relaxed text-muted" data-inventory-groups>
                      Liquide {formatEUR(Money.of(liquide ?? "0"))} · Solide alim.{" "}
                      {formatEUR(Money.of(solideAlimentaire ?? "0"))} · Non alim.{" "}
                      {formatEUR(Money.of(solideNonAlimentaire ?? "0"))}
                    </span>
                  )}
                </span>
                {/* C03-282 : au téléphone, l'avancement et l'ouverture tiennent sur une seule rangée. */}
                <span className="min-w-0 flex-1 basis-1/2 sm:w-48 sm:flex-none">
                  <span className="block text-meta font-semibold">
                    {/* Tour 11 (v0.846) : « 0 / 1000 produit compté » et « produits comptéss » : l'accord suit le total. */}
                    {lines} / {Math.max(lines, totalItems)}{" "}
                    {Math.max(lines, totalItems) > 1 ? "produits comptés" : "produit compté"}
                  </span>
                  <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                    <span
                      className="block h-full rounded-full bg-accent"
                      style={{
                        width: `${Math.min(100, Math.round((lines / Math.max(1, Math.max(lines, totalItems))) * 100))}%`,
                      }}
                    />
                  </span>
                  <span className="num mt-1.5 block text-meta text-muted">
                    {inv.totalValue
                      ? `${formatEUR(Money.of(inv.totalValue))} HT`
                      : done
                        ? "Valeur : Donnée manquante"
                        : "Valeur calculée à la validation"}
                  </span>
                </span>
                <span className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-border px-3 py-2 text-meta font-semibold sm:w-52">
                  <span className="sm:hidden">Ouvrir</span>
                  <span className="hidden sm:inline">{done ? "Voir l'inventaire" : "Consulter le brouillon"}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
  return (
    <>
      <ModuleHeader title="Inventaires">
        {scope.establishments.length > 0 && (
          <Link
            href={`/stocks/inventaires/express${scope.selection !== "all" ? `?e=${scope.selection}` : ""}`}
            className={buttonClass("secondary")}
            data-express-link
          >
            Inventaire express
          </Link>
        )}
        {canManage && scope.establishments.length > 0 && (
          <ModalButton label="Nouvel inventaire" title="Nouvel inventaire" id="nouvel-inventaire">
            <NewInventoryForm
              establishments={scope.establishments}
              defaults={{
                establishmentId: scope.selection === "all" ? scope.establishments[0]!.id : scope.selection,
                countDate: todayParis(),
              }}
              drafts={inventories
                .filter((i) => i.inv.status === "draft")
                .map(({ inv }) => ({
                  id: inv.id,
                  establishmentId: inv.establishmentId,
                  countDate: inv.countDate,
                }))}
            />
            <p className="mt-4 border-t border-border pt-4 text-sm">
              Vous avez déjà compté sur papier ou dans un tableur ?{" "}
              <LienIci href="/stocks/inventaires/importer" className="font-medium text-accent hover:underline">
                Importer un inventaire (Excel, CSV, PDF)
              </LienIci>
            </p>
          </ModalButton>
        )}
      </ModuleHeader>
      <StatusTabs
        label="État des inventaires"
        active={etat}
        items={[
          { key: "", label: "Tous", count: inventories.length, href: tabHref("") },
          {
            key: "brouillons",
            label: "Brouillons",
            count: inventories.length - validated.length,
            href: tabHref("brouillons"),
          },
          { key: "termines", label: "Terminés", count: validated.length, href: tabHref("termines") },
        ]}
      />
      <section className="mb-8" aria-label="Inventaires" data-inventory-cards>
        {!shown.length ? (
          <EmptyState
            title={etat ? "Rien dans cet onglet" : "Aucun inventaire"}
            action={
              // Compte neuf : sans produit, un inventaire commencé s'ouvrait sur une feuille vide (tour 98).
              !etat && !totalItems && canManage ? <FirstProducts center /> : undefined
            }
          >
            {!etat &&
              (totalItems
                ? "Tous vos produits sont proposés au comptage."
                : "Il faut d'abord des produits à compter : importez les prix d'un fournisseur ou créez vos produits un par un.")}
          </EmptyState>
        ) : (
          <div className="space-y-6">
            {jours.slice(0, 3).map(jour)}
            {jours.length > 3 && <Ensuite telephone>{jours.slice(3).map(jour)}</Ensuite>}
          </div>
        )}
      </section>
      <Ensuite telephone>
        <div className="grid gap-6">
          <Card>
            <CardTitle
              action={
                <Link
                  href={`/stocks/ratio-matiere${scope.selection !== "all" ? `?e=${scope.selection}` : ""}`}
                  className="text-sm font-medium text-accent hover:underline"
                  data-ratio-link
                >
                  Ratio matière →
                </Link>
              }
            >
              Consommation réelle
            </CardTitle>
            {validated.length < 2 || !a || !b ? (
              <EmptyState title="Deux inventaires validés du même restaurant sont nécessaires">
                Comptez votre stock aujourd&apos;hui, puis à nouveau en fin de période : ALTAIR calcule ce que vous avez
                réellement consommé.
              </EmptyState>
            ) : (
              <>
                <form method="get" className="mb-4 flex flex-wrap items-end gap-2">
                  {scope.selection !== "all" && <input type="hidden" name="e" value={scope.selection} />}
                  <div>
                    <label htmlFor="c-a" className="mb-1.5 block text-meta font-medium text-fg">
                      Inventaire initial
                    </label>
                    <Select id="c-a" name="debut" defaultValue={a} className="h-9 text-meta">
                      {validated.map((i) => (
                        <option key={i.inv.id} value={i.inv.id}>
                          {day(i.inv.countDate)} · {i.establishmentName}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <label htmlFor="c-b" className="mb-1.5 block text-meta font-medium text-fg">
                      Inventaire final
                    </label>
                    <Select id="c-b" name="fin" defaultValue={b} className="h-9 text-meta">
                      {validated.map((i) => (
                        <option key={i.inv.id} value={i.inv.id}>
                          {day(i.inv.countDate)} · {i.establishmentName}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <button className={buttonClass("secondary", "sm") + " h-9"}>Calculer</button>
                </form>
                {calcError && <Alert tone="warning" title={calcError} />}
                {calc && (
                  <div className="overflow-x-auto">
                    <table className={`${tableClass} ${PHONE_CARDS}`}>
                      <thead>
                        <tr>
                          <th>Catégorie</th>
                          <th className="text-right">Stock initial</th>
                          <th className="text-right">+ Achats</th>
                          <th className="text-right">− Stock final</th>
                          <th className="text-right">= Consommation</th>
                        </tr>
                      </thead>
                      <tbody>
                        {calc.byCategory.map((c) => (
                          <tr key={c.category}>
                            <td>{catLabel(c.category)}</td>
                            <td data-label="Stock initial" className="num text-right">
                              {formatEUR(c.opening)}
                            </td>
                            <td data-label="+ Achats" className="num text-right">
                              {formatEUR(c.purchases)}
                            </td>
                            <td data-label="− Stock final" className="num text-right">
                              {formatEUR(c.closing)}
                            </td>
                            <td data-label="= Consommation" className="num text-right font-medium">
                              {formatEUR(c.consumption)}
                            </td>
                          </tr>
                        ))}
                        <tr className="font-semibold">
                          <td>Total</td>
                          <td data-label="Stock initial" className="num text-right">
                            {formatEUR(calc.total.opening)}
                          </td>
                          <td data-label="+ Achats" className="num text-right">
                            {formatEUR(calc.total.purchases)}
                          </td>
                          <td data-label="− Stock final" className="num text-right">
                            {formatEUR(calc.total.closing)}
                          </td>
                          <td data-label="= Consommation" className="num text-right">
                            {formatEUR(calc.total.consumption)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                    <p className="mt-3 text-xs text-muted">
                      Du {day(calc.opening.inv.countDate)} au {day(calc.closing.inv.countDate)} · achats datés après
                      l&apos;inventaire initial et jusqu&apos;au final inclus · statut : estimation de gestion (non
                      validée par la comptabilité).
                    </p>
                    {once && once.onlyOpening.length + once.onlyClosing.length > 0 && (
                      <div className="mt-3" data-counted-once>
                        <Alert tone="warning" title="Les deux inventaires n'ont pas compté les mêmes produits">
                          {once.onlyOpening.length > 0 && (
                            <p>
                              Pas comptés à la fin, donc considérés comme tout consommés :{" "}
                              {firstNames(once.onlyOpening)}.
                            </p>
                          )}
                          {once.onlyClosing.length > 0 && (
                            <p>
                              Pas comptés au début, donc la consommation paraît plus basse, sauf s&apos;ils ont été
                              achetés depuis : {firstNames(once.onlyClosing)}.
                            </p>
                          )}
                        </Alert>
                      </div>
                    )}
                    {calc.total.consumption.isNegative() && (
                      <div className="mt-3">
                        <Alert tone="warning" title="Consommation négative">
                          Le stock final dépasse le stock initial plus les achats : une facture manque probablement, ou
                          un comptage est erroné.
                        </Alert>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </Card>
        </div>
        <Card className="mt-6">
          <CardTitle hint="Estimation de gestion, pas une écriture comptable">
            Méthode de valorisation du stock
          </CardTitle>
          {canSetMethod ? (
            <ValuationForm current={method} />
          ) : (
            <p className="text-sm">
              Méthode actuelle : <strong>{valuationLabel(method)}</strong>. Seul le dirigeant peut la changer.
            </p>
          )}
          <p className="mt-3 text-xs text-muted">
            S&apos;applique à la valeur du stock en continu et aux prochains inventaires validés. Les fiches techniques
            restent calculées au dernier prix d&apos;achat, pour suivre les prix du jour.
          </p>
        </Card>
      </Ensuite>
    </>
  );
}
