import Link from "next/link";
import { Select, Input, buttonClass } from "@/components/ui/primitives";
import { SubmitOnChange } from "@/components/ui/submit-on-change";
import { periodChips, periodInWords } from "@/lib/format/periode";
import { todayParis } from "@/lib/web/scope";

/**
 * Filtre GET (établissement + période) partagé par les pages d'analyse. Lot 3 UX : s'applique dès qu'on change un choix
 * (UX-23, « Appliquer » ne reste que sans JavaScript), pastilles de période en un geste et période écrite en toutes
 * lettres (UX-24 : l'affichage des champs date dépend du navigateur).
 */
export function ScopeFilter({
  establishments,
  selected,
  from,
  to,
  allowAll = true,
  action,
  hidden,
  compare,
  today = todayParis(),
  closedDays = false,
}: {
  establishments: { id: string; name: string }[];
  selected: string;
  from: string;
  to: string;
  allowAll?: boolean;
  action: string;
  /** Paramètres conservés quand on change de période (ex. module ou recherche affichés). */
  hidden?: Record<string, string>;
  /** Choix « Comparer avec » dans le même filtre que les dates (v0.445, demande du porteur). */
  compare?: { name: string; value: string; options: { code: string; label: string }[] };
  /** Jour de référence des pastilles : la journée HACCP va jusqu'à 4 h, « Ce mois » était vide la nuit du 1er (C01-196). */
  today?: string;
  /** Écran qui compare des périodes : les pastilles s'arrêtent à hier (même réglage que `loadScope`). */
  closedDays?: boolean;
}) {
  const chipHref = (f: string, t: string) => {
    const q = new URLSearchParams({
      ...(hidden ?? {}),
      e: selected,
      from: f,
      to: t,
      ...(compare ? { [compare.name]: compare.value } : {}),
    });
    return `${action}?${q}`;
  };
  const words = periodInWords(from, to);
  const chips = periodChips(today, closedDays);
  // Le 30 du mois, « Ce mois » et « 30 jours » couvrent les mêmes dates : une seule pastille allumée.
  const choisie = chips.find((c) => c.from === from && c.to === to)?.code;
  return (
    <form
      method="get"
      action={action}
      className="grid grid-cols-2 items-end gap-2 sm:flex sm:flex-wrap"
      aria-label="Filtrer la période et l'établissement"
    >
      <SubmitOnChange />
      {hidden && Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {/* Un seul restaurant : pas de liste à un seul choix, il reste envoyé avec le filtre (tour 119). */}
      {/* Téléphone (v0.680) : l'établissement sur toute la largeur, « Du » et « Au » côte à côte. */}
      {establishments.length > 1 ? (
        <div className="col-span-2 sm:col-auto">
          <label htmlFor="f-e" className="mb-1 block text-xs text-muted">
            Établissement
          </label>
          <Select id="f-e" name="e" defaultValue={selected} className="h-9 w-full text-meta sm:w-auto sm:min-w-48">
            {allowAll && <option value="all">Tous les établissements (groupe)</option>}
            {establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </div>
      ) : (
        <input type="hidden" name="e" value={selected} />
      )}
      <div>
        <label htmlFor="f-from" className="mb-1 block text-xs text-muted">
          Du
        </label>
        <Input id="f-from" type="date" name="from" defaultValue={from} className="h-9 w-full text-meta" required />
      </div>
      <div>
        <label htmlFor="f-to" className="mb-1 block text-xs text-muted">
          Au
        </label>
        <Input id="f-to" type="date" name="to" defaultValue={to} className="h-9 w-full text-meta" required />
      </div>
      {compare && (
        <div className="col-span-2 sm:col-auto">
          <label htmlFor="f-cmp" className="mb-1 block text-xs text-muted">
            Comparer avec
          </label>
          <Select id="f-cmp" name={compare.name} defaultValue={compare.value} className="h-9 min-w-44 text-meta">
            {compare.options.map((o) => (
              <option key={o.code} value={o.code}>
                {o.label}
              </option>
            ))}
          </Select>
        </div>
      )}
      {/* Masqué dès le rendu serveur quand JavaScript tourne (globals.css), au lieu de disparaître après l'ouverture. */}
      <button type="submit" className={buttonClass("secondary", "sm") + " h-9"} data-soc-fallback>
        Appliquer
      </button>
      <div className="col-span-2 flex basis-full flex-wrap items-center gap-1.5" data-period-chips>
        {chips.map((c) => {
          const on = c.code === choisie;
          return (
            <Link
              key={c.code}
              href={chipHref(c.from, c.to)}
              aria-current={on ? "true" : undefined}
              className={`inline-flex h-11 shrink-0 items-center rounded-full border px-3.5 text-sm font-medium touch-manipulation lg:h-8 ${on ? "border-accent/40 bg-accent-soft font-semibold text-accent" : "border-border bg-surface text-fg hover:border-accent"}`}
            >
              {c.label}
            </Link>
          );
        })}
        {words && (
          <span className="ml-1 text-xs text-muted" data-period-words>
            {words.charAt(0).toUpperCase() + words.slice(1)}
          </span>
        )}
      </div>
    </form>
  );
}
