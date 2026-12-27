import Link from "next/link";
import { ArrowRight, ClipboardList } from "lucide-react";
import { listInventories } from "@/lib/services/purchasing/stock";
import { Money, formatEUR } from "@/lib/finance";
import { dateFr } from "@/lib/format/premier-du-mois";

type Inventaire = Awaited<ReturnType<typeof listInventories>>[number];
export const day = (d: string) => d.split("-").reverse().join("/");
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
/** Les inventaires d'un même jour, une carte chacun. */
export const jourInventaires = (totalItems: number) => {
  const jour = ([d, list]: [string, Inventaire[]]) => (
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
  return jour;
};
