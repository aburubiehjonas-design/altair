import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Card, CardTitle } from "@/components/ui/primitives";
import { PhoneMore } from "@/components/ui/phone-more";
import type { OpenedProduct } from "@/lib/services/haccp/haccp-opened";
import { SortieBoutons } from "./sortie-boutons";
import { regrouperEntames } from "@/lib/haccp/entames";

const USAGE: Record<string, string> = { production: "préparation", decongelation: "décongelé" };
const STATUS = {
  depassee: { label: "DLC dépassée", ink: "text-danger" },
  aujourdhui: { label: "DLC aujourd'hui", ink: "text-warning" },
  demain: { label: "DLC demain", ink: "text-muted" },
  fermeture: { label: "DLC pendant la fermeture", ink: "text-warning" },
} as const;
const LOTS_MONTRES = 3;

/**
 * Entamés, décongelés et préparations à vérifier : accueil HACCP et tablette de la cuisine. Rien à signaler, rien d'affiché.
 * Une ligne par produit et par date, avec ses lots ; elle ouvre ses étiquettes
 * (C01-259). « Fini » ou « Jeté » la solde sur place (tour 167).
 */
export function OpenedCard({
  opened,
  query,
  canRecord,
}: {
  opened: readonly OpenedProduct[];
  query: string;
  canRecord: boolean;
}) {
  if (!opened.length) return null;
  const groupes = regrouperEntames(opened);
  return (
    <Card id="entames">
      <CardTitle>{`Entamés et préparations à DLC (${opened.length})`}</CardTitle>
      <PhoneMore count={groupes.length} partout>
        <ul className="divide-y divide-border/60 text-sm">
          {groupes.map((g) => (
            <li key={g.id} className="sm:flex sm:items-center sm:gap-3">
              <Link
                href={`/haccp/tracabilite${query}&q=${encodeURIComponent(g.lots.length === 1 ? g.lots[0]! : g.nom)}&dlc=${g.dlc}#registre`}
                className="flex min-h-11 min-w-0 flex-1 items-center justify-between gap-3 py-2 hover:text-accent"
              >
                <span className="min-w-0">
                  <span className="font-medium">{g.nom}</span>
                  {g.nombre > 1 && (
                    <span className="ml-2 whitespace-nowrap text-xs font-semibold">{g.nombre} étiquettes</span>
                  )}
                  <span className="block text-xs text-muted">
                    {USAGE[g.usage] ?? "entamé"} · DLC {g.dlc.split("-").reverse().join("/")}
                    {g.lots.length > 0 &&
                      ` · ${g.lots.length > 1 ? "lots" : "lot"} ${g.lots.slice(0, LOTS_MONTRES).join(", ")}${g.lots.length > LOTS_MONTRES ? ` et ${g.lots.length - LOTS_MONTRES} de plus` : ""}`}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <span className={`text-xs font-semibold ${STATUS[g.status].ink}`}>{STATUS[g.status].label}</span>
                  <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
                </span>
              </Link>
              {canRecord && (
                <div className="pb-2 sm:shrink-0 sm:pb-0">
                  <SortieBoutons ids={g.ids} quoi={`${g.nom}, DLC ${g.dlc.split("-").reverse().join("/")}`} />
                </div>
              )}
            </li>
          ))}
        </ul>
      </PhoneMore>
    </Card>
  );
}
