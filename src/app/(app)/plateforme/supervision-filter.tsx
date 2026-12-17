import type { SupervisionPlace } from "@/lib/services/platform/platform-supervision";

const select = "h-9 rounded-lg border border-border bg-surface px-2.5 text-sm text-fg";

/** Valeur du filtre « Établissement » : « c:<client> » (tout le client) ou « e:<établissement> ». */
export function parsePlace(v: string | undefined): { organizationId?: string; establishmentId?: string } {
  if (v?.startsWith("e:")) return { establishmentId: v.slice(2) };
  if (v?.startsWith("c:")) return { organizationId: v.slice(2) };
  return {};
}

/** Filtre des pages de supervision Achats (v0.242) : client ou établissement, et état. */
export function SupervisionFilter({
  places,
  lieu,
  etat,
  states,
}: {
  places: SupervisionPlace[];
  lieu?: string;
  etat?: string;
  states?: Record<string, string>;
}) {
  return (
    <form
      method="get"
      className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3"
      data-supervision-filter
    >
      <label htmlFor="sv-lieu" className="sr-only">
        Établissement
      </label>
      <select id="sv-lieu" name="lieu" defaultValue={lieu ?? ""} className={select}>
        <option value="">Tous les établissements</option>
        {places.map((p) => (
          <optgroup key={p.organizationId} label={p.organizationName}>
            <option value={`c:${p.organizationId}`}>{p.organizationName} · tout le compte</option>
            {p.establishments.map((e) => (
              <option key={e.id} value={`e:${e.id}`}>
                {e.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {states && (
        <>
          <label htmlFor="sv-etat" className="sr-only">
            État
          </label>
          <select id="sv-etat" name="etat" defaultValue={etat ?? ""} className={select}>
            <option value="">Tous les états</option>
            {Object.entries(states).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </>
      )}
      <button
        type="submit"
        className="h-9 rounded-lg border border-border px-3 text-sm font-medium hover:border-accent hover:text-accent"
      >
        Filtrer
      </button>
    </form>
  );
}
