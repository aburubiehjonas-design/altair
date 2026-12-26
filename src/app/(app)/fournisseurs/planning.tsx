/** Fournisseurs : planning des commandes et des livraisons. */
import { francoLabel, francoOf } from "@/lib/purchasing/franco";
import Link from "next/link";
import { WEEKDAYS, normalizeDays } from "@/lib/purchasing/order-day";
import { PlanningRowCells } from "./planning-days";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { todayParis } from "@/lib/web/scope";
import { cn } from "@/components/ui/cn";
import { rhythm, type Logos, type SupplierRow } from "./commun";

const SECTIONS = [
  { key: "cuisine", label: "Cuisine" },
  { key: "boisson", label: "Boisson" },
  { key: "divers", label: "Divers" },
] as const;
/** Pôle du planning d'après la catégorie du fournisseur : alimentaire → Cuisine, boissons → Boisson, le reste → Divers. */
const sectionOf = (x: SupplierRow) =>
  x.defaultCategory === "food" ? "cuisine" : x.defaultCategory === "beverage" ? "boisson" : "divers";
function planningSections(list: SupplierRow[]) {
  return SECTIONS.map((sec) => {
    const rows = list.filter((x) => sectionOf(x) === sec.key);
    const fams = new Map<string, SupplierRow[]>();
    for (const x of rows) {
      const f = x.family?.trim() || "Famille non renseignée";
      fams.set(f, [...(fams.get(f) ?? []), x]);
    }
    const families = [...fams]
      .sort(([a], [b]) =>
        a === "Famille non renseignée" ? 1 : b === "Famille non renseignée" ? -1 : a.localeCompare(b, "fr"),
      )
      .map(([label, r]) => ({ label, rows: r }));
    return { ...sec, count: rows.length, families };
  }).filter((s) => s.count > 0);
}
type Section = ReturnType<typeof planningSections>[number];

/** Cuisine, boisson, divers : quand commander et quand c'est livré. */
export function Planning({
  suppliers,
  logos,
  canManage,
}: {
  suppliers: SupplierRow[];
  logos: Logos;
  canManage: boolean;
}) {
  const todayW = (() => {
    const d = new Date(`${todayParis()}T12:00:00Z`).getUTCDay();
    return d === 0 ? 7 : d;
  })();
  return (
    <div className="space-y-6" data-supplier-planning>
      <p className="text-xs text-muted">
        Quand commander et quand c&apos;est livré. « J+1 » : commande la veille de la livraison.
        <span className="hidden lg:inline">
          {canManage ? " Chaque changement est enregistré tout de suite. « Cde » : jour où commander." : ""}
        </span>
        <span className="xl:hidden">{canManage ? " Touchez un fournisseur pour changer ses jours." : ""}</span>
      </p>
      {planningSections(suppliers.filter((x) => !x.archivedAt)).map((sec) => (
        <section key={sec.key} data-planning-section={sec.key}>
          <div className="mb-2 flex items-end justify-between gap-3">
            <h2 className="text-lg font-semibold">{sec.label}</h2>
            <span className="text-xs font-semibold uppercase tracking-wider text-muted">
              {sec.count} fournisseur{sec.count > 1 ? "s" : ""}
            </span>
          </div>
          {/* A-11 (audit Achats 14/12) : sur téléphone, un fournisseur à la fois (sa fiche), plus de tableau de 96 champs. */}
          <ListeTelephone sec={sec} logos={logos} todayW={todayW} canManage={canManage} />
          {/* Grille à 7 jours dès 1 280 px : sur iPad en paysage (≈ 800 px utiles), les jours sortaient de l'écran ; la liste
                  ci-dessus (même contenu) s'affiche à la place (audit 23/12, tour 9). */}
          <Grille sec={sec} logos={logos} todayW={todayW} canManage={canManage} />
        </section>
      ))}
    </div>
  );
}

/** Téléphone et tablette : un fournisseur par ligne. */
function ListeTelephone({
  sec,
  logos,
  todayW,
  canManage,
}: {
  sec: Section;
  logos: Logos;
  todayW: number;
  canManage: boolean;
}) {
  return (
    <ul
      className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface shadow-xs xl:hidden"
      data-planning-phone
    >
      {sec.families
        .flatMap((fam) => fam.rows)
        .map((x) => {
          const days = normalizeDays(x.deliveryDays);
          const fr = francoOf(x);
          return (
            <li key={x.id}>
              <Link
                href={`/fournisseurs/${x.id}${canManage ? "?modifier=1#modifier" : ""}`}
                className="flex min-h-14 items-center gap-3 px-4 py-3 touch-manipulation hover:bg-surface-2"
                data-planning-card={x.name}
              >
                <SupplierAvatar id={x.id} name={x.name} logo={logos.get(x.id) ?? null} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{x.name}</span>
                  <span className="block text-xs text-muted">
                    {rhythm(x.leadTimeDays, x.orderCutoff)}
                    {fr ? ` · franco ${francoLabel(fr).replace(/ HT$/, "")}` : ""}
                  </span>
                  <span
                    className="mt-1 flex gap-1"
                    aria-label={`Livré : ${
                      days.length
                        ? WEEKDAYS.filter((d) => days.includes(d.n))
                            .map((d) => d.label)
                            .join(", ")
                        : "tous les jours"
                    }`}
                  >
                    {WEEKDAYS.map((d) => (
                      <span
                        key={d.n}
                        aria-hidden
                        className={cn(
                          "grid h-6 w-7 place-items-center rounded-md text-xs font-semibold",
                          !days.length || days.includes(d.n) ? "bg-success text-white" : "bg-surface-2 text-muted",
                          d.n === todayW && "ring-2 ring-accent/40",
                        )}
                      >
                        {d.short.slice(0, 2)}
                      </span>
                    ))}
                  </span>
                  {x.orderNote && <span className="mt-1 block text-xs font-medium text-danger">{x.orderNote}</span>}
                </span>
              </Link>
            </li>
          );
        })}
    </ul>
  );
}

/** Ordinateur : une colonne par jour, modifiable sur place. */
function Grille({ sec, logos, todayW, canManage }: { sec: Section; logos: Logos; todayW: number; canManage: boolean }) {
  return (
    <div className="hidden overflow-x-auto rounded-2xl border border-border bg-surface shadow-xs xl:block">
      <table className="w-full min-w-[900px] text-sm">
        <thead>
          <tr className="bg-side text-left text-xs uppercase tracking-wider text-white">
            <th className="px-4 py-3">Fournisseur</th>
            <th className="px-3 py-3">Commande</th>
            <th className="px-3 py-3">Franco</th>
            <th className="px-3 py-3">Cas particulier</th>
            {WEEKDAYS.map((d) => (
              <th
                key={d.n}
                className={cn(
                  "w-16 px-1 py-3 text-center",
                  d.n === todayW && "underline decoration-2 underline-offset-4",
                )}
              >
                {d.short}
              </th>
            ))}
          </tr>
        </thead>
        {sec.families.map((fam) => (
          <tbody key={fam.label}>
            <tr className="bg-surface-2">
              <td
                colSpan={4 + WEEKDAYS.length}
                className="px-4 py-1.5 text-xs font-semibold uppercase tracking-wider text-muted"
              >
                <span className="flex justify-between">
                  <span>{fam.label}</span>
                  <span className="text-muted">{fam.rows.length}</span>
                </span>
              </td>
            </tr>
            {fam.rows.map((x) => {
              const days = normalizeDays(x.deliveryDays);
              return (
                <tr key={x.id} className="border-t border-border" data-planning-row={x.name}>
                  <td className="px-4 py-2.5">
                    <Link
                      href={`/fournisseurs/${x.id}`}
                      className="flex items-center gap-2 font-medium text-accent hover:underline"
                    >
                      <SupplierAvatar id={x.id} name={x.name} logo={logos.get(x.id) ?? null} size="sm" />
                      {x.name}
                    </Link>
                  </td>
                  <PlanningRowCells
                    supplierId={x.id}
                    supplierName={x.name}
                    initialDays={days}
                    initialLeadTimeDays={x.leadTimeDays}
                    initialCutoff={x.orderCutoff}
                    initialFranco={francoOf(x)}
                    orderNote={x.orderNote}
                    todayW={todayW}
                    canEdit={canManage}
                  />
                </tr>
              );
            })}
          </tbody>
        ))}
      </table>
    </div>
  );
}
