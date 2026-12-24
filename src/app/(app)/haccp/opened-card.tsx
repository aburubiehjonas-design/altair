import { Card, CardTitle } from "@/components/ui/primitives";
import { PhoneMore } from "@/components/ui/phone-more";
import type { OpenedProduct } from "@/lib/services/haccp/haccp-opened";

const USAGE: Record<string, string> = { production: "préparation", decongelation: "décongelé" };
const STATUS = {
  depassee: { label: "DLC dépassée", ink: "text-danger" },
  aujourdhui: { label: "DLC aujourd'hui", ink: "text-warning" },
  demain: { label: "DLC demain", ink: "text-muted" },
} as const;

/** Entamés, décongelés et préparations à vérifier : accueil HACCP et tablette de la cuisine. Rien à signaler, rien d'affiché. */
export function OpenedCard({ opened }: { opened: readonly OpenedProduct[] }) {
  if (!opened.length) return null;
  return (
    <Card id="entames">
      <CardTitle>{`Entamés et préparations à DLC (${opened.length})`}</CardTitle>
      <PhoneMore count={opened.length} partout>
        <ul className="divide-y divide-border/60 text-sm">
          {opened.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                <span className="font-medium">{o.productionName ?? o.productLabel}</span>
                <span className="ml-2 text-xs text-muted">
                  {USAGE[o.usage] ?? "entamé"} · DLC {o.dlc.split("-").reverse().join("/")}
                </span>
              </span>
              <span className={`text-xs font-semibold ${STATUS[o.status].ink}`}>{STATUS[o.status].label}</span>
            </li>
          ))}
        </ul>
      </PhoneMore>
    </Card>
  );
}
