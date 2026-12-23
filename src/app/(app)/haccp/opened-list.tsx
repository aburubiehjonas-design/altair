import type { OpenedProduct } from "@/lib/services/haccp/haccp-opened";

/** Lignes montrées d'emblée ; les suivantes s'ouvrent d'un toucher (audit 360° C01-009 : 27 lignes d'affilée sous les tuiles). */
const FIRST = 6;
const USAGE: Record<string, string> = { production: "préparation", decongelation: "décongelé" };
const STATUS = {
  depassee: { label: "DLC dépassée", tone: "text-danger" },
  aujourdhui: { label: "DLC aujourd'hui", tone: "text-warning" },
  demain: { label: "DLC demain", tone: "text-muted" },
} as const;

function Rows({ rows }: { rows: readonly OpenedProduct[] }) {
  return (
    <ul className="divide-y divide-border/60 text-sm">
      {rows.map((o) => (
        <li key={o.id} className="flex items-start justify-between gap-3 py-2">
          <span className="min-w-0">
            <span className="block font-medium">{o.productionName ?? o.productLabel}</span>
            <span className="text-xs text-muted">
              {USAGE[o.usage] ?? "entamé"} · DLC {o.dlc.split("-").reverse().join("/")}
            </span>
          </span>
          <span className={`shrink-0 text-xs font-semibold ${STATUS[o.status].tone}`}>{STATUS[o.status].label}</span>
        </li>
      ))}
    </ul>
  );
}

/** Produits entamés et préparations à vérifier : les plus urgents d'abord (dépassés, puis aujourd'hui, puis demain). */
export function OpenedList({ rows }: { rows: readonly OpenedProduct[] }) {
  const first = rows.slice(0, FIRST),
    rest = rows.slice(FIRST);
  return (
    <>
      <Rows rows={first} />
      {rest.length > 0 && (
        <details className="group border-t border-border/60">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-center text-sm font-semibold text-accent group-open:hidden">
            {rest.length > 1 ? `Voir les ${rest.length} autres` : "Voir l'autre produit"}
          </summary>
          <Rows rows={rest} />
        </details>
      )}
    </>
  );
}
