import { listAmount } from "@/lib/purchasing/unpriced-note";
import type { Metadata } from "next";
import { AutoForm } from "@/components/purchasing/auto-form";
import { LienIci } from "@/components/ui/lien-ici";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { STALE_DAYS, receptionsByDate, type ReceptionState } from "@/lib/services/purchasing/order-catalog";
import { suppliersWithLogo } from "@/lib/services/purchasing/supplier-directory";
import { Money } from "@/lib/finance";
import { StatusTabs } from "@/components/purchasing/status-tabs";
import { EmptyState, Select, buttonClass } from "@/components/ui/primitives";
import { ModuleHeader } from "@/components/purchasing/module-header";
import { loadScope } from "../../scope-data";
import { ReceptionLists } from "./reception-lists";
import { dateFr } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "Réceptions" };

const SHORT_DAY = dateFr({ day: "numeric", month: "long", timeZone: "UTC" });
const shortDay = (iso: string) => SHORT_DAY.format(new Date(`${iso}T12:00:00Z`));
const chipLabel = (st: ReceptionState, day: string, confirmed: boolean) =>
  st === "recue"
    ? `Reçue le ${shortDay(day)}`
    : st === "en_retard"
      ? `En retard · prévue le ${shortDay(day)}`
      : st === "aujourdhui"
        ? "Prévue aujourd'hui"
        : `${confirmed ? "Confirmée · prévue" : "Prévue"} le ${shortDay(day)}`;
const longDay = (iso: string, today: string) =>
  iso === today
    ? "Aujourd'hui"
    : dateFr({ weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })
        .format(new Date(`${iso}T12:00:00Z`))
        .replace(/^./, (c) => c.toUpperCase());

export default async function ReceptionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  // « Commander » lit aussi le stock : pas de bouton vers un refus (C08-081), ni pour un compte en lecture seule (tour 130).
  const canOrder = hasPermission(s.ctx, "purchases.manage") && hasPermission(s.ctx, "stock.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const [{ today, days: allDays, stale }, logos] = await Promise.all([
    receptionsByDate(s.ctx, scope.establishmentIds),
    suppliersWithLogo(s.ctx),
  ]);
  const flat = allDays.flatMap((d) => d.orders);
  const waiting = flat.filter((o) => o.state !== "recue");
  const late = waiting.filter((o) => o.state === "en_retard").length;
  const FILTERS = {
    "": () => true,
    a_recevoir: (st: ReceptionState) => st !== "recue",
    aujourdhui: (st: ReceptionState) => st === "aujourdhui",
    en_retard: (st: ReceptionState) => st === "en_retard",
    recue: (st: ReceptionState) => st === "recue",
  } as const;
  const etat = (typeof sp.etat === "string" && Object.hasOwn(FILTERS, sp.etat) ? sp.etat : "") as keyof typeof FILTERS;
  const days = allDays
    .map((d) => ({ ...d, orders: d.orders.filter((o) => FILTERS[etat](o.state)) }))
    .filter((d) => d.orders.length);
  const href = (k: string) => {
    const p = new URLSearchParams();
    if (k) p.set("etat", k);
    if (scope.selection !== "all") p.set("e", scope.selection);
    return `/achats/receptions${p.size ? `?${p}` : ""}`;
  };
  return (
    <>
      <ModuleHeader title="Réceptions" addHref={canOrder ? "/achats/catalogue" : undefined} addLabel="Commander">
        {scope.establishments.length > 1 ? (
          <AutoForm className="flex items-center gap-2" label="Établissement">
            {etat && <input type="hidden" name="etat" value={etat} />}
            <Select
              name="e"
              defaultValue={scope.selection}
              className="h-10 max-w-38 truncate text-sm sm:max-w-none"
              aria-label="Établissement"
            >
              <option value="all">Tous</option>
              {scope.establishments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </AutoForm>
        ) : null}
      </ModuleHeader>
      <StatusTabs
        label="État des réceptions"
        active={etat}
        items={[
          { key: "", label: "Toutes", count: flat.length, href: href("") },
          { key: "a_recevoir", label: "À recevoir", count: waiting.length, href: href("a_recevoir") },
          {
            key: "aujourdhui",
            label: "Prévues aujourd'hui",
            count: flat.filter((o) => o.state === "aujourdhui").length,
            href: href("aujourdhui"),
          },
          { key: "en_retard", label: "En retard", count: late, href: href("en_retard") },
          { key: "recue", label: "Livrées (14 jours)", count: flat.length - waiting.length, href: href("recue") },
        ]}
      />
      {stale > 0 && (
        <p className="mb-4 text-sm text-muted" data-receptions-stale={stale}>
          {stale} commande{stale > 1 ? "s" : ""} en retard de plus de {STALE_DAYS} jours, jamais réceptionnée
          {stale > 1 ? "s" : ""} :{" "}
          <LienIci
            href={`/achats/commandes?statut=a_recevoir${scope.selection !== "all" ? `&e=${scope.selection}` : ""}`}
            className="font-medium text-primary underline-offset-2 hover:underline"
          >
            les voir dans Commandes
          </LienIci>
          .
        </p>
      )}
      {!days.length ? (
        <EmptyState
          title={etat ? "Rien dans cet onglet" : "Aucune livraison attendue"}
          action={
            canOrder && (
              <LienIci href="/achats/catalogue" className={buttonClass("primary", "sm")}>
                Commander
              </LienIci>
            )
          }
        />
      ) : (
        <ReceptionLists
          multi={scope.establishments.length > 1}
          days={days.map((d) => ({
            day: d.day,
            label: longDay(d.day, today),
            orders: d.orders.map((o) => {
              const shown = listAmount(Money.of(o.totalHt), o.unpriced);
              return {
                id: o.id,
                number: o.number,
                supplierId: o.supplierId,
                supplierName: o.supplierName,
                establishmentName: o.establishmentName,
                lines: o.lines,
                state: o.state,
                confirmed: o.confirmed,
                emailed: o.emailed,
                toTransmit: o.toTransmit,
                logo: logos.get(o.supplierId) ?? null,
                total: shown.amount,
                unpriced: shown.unpriced,
                chip: chipLabel(o.state, d.day, o.confirmed),
                ordered: o.orderedOn ? shortDay(o.orderedOn) : "Non datée",
                planned: o.state === "recue" ? `Reçue le ${shortDay(d.day)}` : `Prévue le ${shortDay(o.expectedDate)}`,
              };
            }),
          }))}
        />
      )}
    </>
  );
}
