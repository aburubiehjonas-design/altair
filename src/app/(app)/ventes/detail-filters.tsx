import { CHANNEL_LABELS, WEEKDAYS, type SalesDetailFilters } from "@/lib/finance";
import { buttonClass } from "@/components/ui/primitives";
import { SubmitOnChange } from "@/components/ui/submit-on-change";
import { connu } from "@/lib/format/dictionnaire";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || null;

/** Filtres des ventes détaillées lus dans l'URL (service, serveur, canal, table, jour de semaine). */
export function parseDetailFilters(sp: Record<string, string | string[] | undefined>): SalesDetailFilters {
  const w = Number(one(sp.jour));
  const channel = one(sp.canal);
  return {
    service: one(sp.service)?.slice(0, 80) ?? null,
    server: one(sp.serveur)?.slice(0, 80) ?? null,
    channel: channel && connu(CHANNEL_LABELS, channel) ? channel : null,
    table: one(sp.table)?.slice(0, 40) ?? null,
    weekday: Number.isInteger(w) && w >= 1 && w <= 7 ? w : null,
  };
}

/** Paramètres d'URL à conserver d'une page à l'autre (périmètre + filtres). */
export function detailQuery(
  base: { e: string; from: string; to: string },
  f: SalesDetailFilters,
  extra: Record<string, string | null | undefined> = {},
): string {
  const q = new URLSearchParams({ e: base.e, from: base.from, to: base.to });
  if (f.service) q.set("service", f.service);
  if (f.server) q.set("serveur", f.server);
  if (f.channel) q.set("canal", f.channel);
  if (f.table) q.set("table", f.table);
  if (f.weekday) q.set("jour", String(f.weekday));
  for (const [k, v] of Object.entries(extra)) if (v) q.set(k, v);
  return q.toString();
}

const sel = "h-10 w-full rounded-btn border border-border bg-field px-3 text-sm text-fg shadow-xs sm:w-auto";

export function DetailFilterForm({
  action,
  establishments,
  selection,
  period,
  filters,
  options,
  extra,
  children,
}: {
  action: string;
  establishments: { id: string; name: string }[];
  selection: string;
  period: { from: string; to: string };
  filters: SalesDetailFilters;
  options: { services: string[]; servers: string[]; channels: string[]; tables: string[] };
  extra?: Record<string, string>;
  children?: React.ReactNode;
}) {
  return (
    <form
      method="get"
      action={action}
      className="mb-6 grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap [&>div]:min-w-0"
      aria-label="Filtres des ventes détaillées"
    >
      <div>
        <label htmlFor="d-e" className="mb-1.5 block text-meta font-medium text-fg">
          Établissement
        </label>
        <select id="d-e" name="e" defaultValue={selection} className={sel}>
          {establishments.length > 1 && <option value="all">Tous</option>}
          {establishments.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="d-from" className="mb-1.5 block text-meta font-medium text-fg">
          Du
        </label>
        <input id="d-from" type="date" name="from" defaultValue={period.from} required className={sel} />
      </div>
      <div>
        <label htmlFor="d-to" className="mb-1.5 block text-meta font-medium text-fg">
          Au
        </label>
        <input id="d-to" type="date" name="to" defaultValue={period.to} required className={sel} />
      </div>
      <div>
        <label htmlFor="d-service" className="mb-1.5 block text-meta font-medium text-fg">
          Service
        </label>
        <select id="d-service" name="service" defaultValue={filters.service ?? ""} className={sel}>
          <option value="">Tous</option>
          {options.services.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="d-jour" className="mb-1.5 block text-meta font-medium text-fg">
          Jour
        </label>
        <select id="d-jour" name="jour" defaultValue={filters.weekday ? String(filters.weekday) : ""} className={sel}>
          <option value="">Tous</option>
          {WEEKDAYS.map((w, i) => (
            <option key={w} value={i + 1}>
              {w}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="d-canal" className="mb-1.5 block text-meta font-medium text-fg">
          Canal
        </label>
        <select id="d-canal" name="canal" defaultValue={filters.channel ?? ""} className={sel}>
          <option value="">Tous</option>
          {options.channels.map((c) => (
            <option key={c} value={c}>
              {CHANNEL_LABELS[c] ?? c}
            </option>
          ))}
        </select>
      </div>
      {options.servers.length > 0 && (
        <div>
          <label htmlFor="d-serveur" className="mb-1.5 block text-meta font-medium text-fg">
            Serveur
          </label>
          <select id="d-serveur" name="serveur" defaultValue={filters.server ?? ""} className={sel}>
            <option value="">Tous</option>
            {options.servers.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      )}
      {options.tables.length > 0 && (
        <div>
          <label htmlFor="d-table" className="mb-1.5 block text-meta font-medium text-fg">
            Table
          </label>
          <select id="d-table" name="table" defaultValue={filters.table ?? ""} className={sel}>
            <option value="">Toutes</option>
            {options.tables.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
      )}
      {children}
      {extra && Object.entries(extra).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <SubmitOnChange />
      <button type="submit" className={buttonClass("secondary", "sm") + " h-10 max-sm:col-span-2"}>
        Appliquer
      </button>
    </form>
  );
}
