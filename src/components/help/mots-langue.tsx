import Link from "next/link";
import {
  Banknote,
  BedDouble,
  CalendarDays,
  Clock3,
  Coffee,
  FileText,
  LogIn,
  LogOut,
  PenLine,
  Play,
  ReceiptText,
  Square,
  Sun,
  Timer,
  TreePalm,
  TriangleAlert,
  UserRound,
  UserRoundCog,
  type LucideIcon,
} from "lucide-react";
import { AIDE_LANGUE, LANGUES_AIDE, MOTS, type MotIcone } from "@/lib/help/mots-langues";
import type { Comprise, Langue } from "@/lib/search/autre-langue";
import { cn } from "@/components/ui/cn";

/** Les dessins des onglets sont ceux de la barre du bas (`src/app/mon-planning/tabs.tsx`). */
const ICONES: Record<MotIcone, LucideIcon> = {
  planning: CalendarDays,
  pointer: Timer,
  arrivee: LogIn,
  pause: Coffee,
  reprise: Play,
  depart: Square,
  heures: Clock3,
  absences: Sun,
  conge: TreePalm,
  repos: BedDouble,
  acompte: Banknote,
  documents: FileText,
  paie: ReceiptText,
  signer: PenLine,
  moi: UserRound,
  responsable: UserRoundCog,
  modifie: TriangleAlert,
  deconnexion: LogOut,
};

/** Choisir sa langue : les noms étaient écrits sous la recherche, et les toucher ne faisait rien (tour 224). */
function ChoixLangue({ langue }: { langue: Langue | null }) {
  return (
    <nav aria-label="Les mots de l'appli dans votre langue" className="-mt-3 mb-6 flex flex-wrap gap-2" translate="no">
      {LANGUES_AIDE.map(([code, nom]) => (
        <Link
          key={code}
          href={code === langue ? "/mon-planning/aide" : `/mon-planning/aide?langue=${code}`}
          aria-current={code === langue ? "true" : undefined}
          lang={code}
          scroll={false}
          prefetch={false}
          className={cn(
            "inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-semibold",
            code === langue ? "border-accent bg-accent-soft text-accent" : "border-border-strong bg-surface text-fg",
          )}
        >
          <bdi>{nom}</bdi>
        </Link>
      ))}
    </nav>
  );
}

/** Le mot de l'écran, son dessin, et ce qu'il veut dire. Jamais retraduit par le navigateur. */
function MotsLangue({ langue }: { langue: Langue }) {
  const { titre, texte } = AIDE_LANGUE[langue];
  return (
    <section
      aria-labelledby="mots-langue"
      className="mb-6 rounded-2xl border border-border bg-surface px-4 py-4 shadow-xs"
      data-mots-langue={langue}
      translate="no"
    >
      <h2 id="mots-langue" lang={langue} dir="auto" className="mb-1 text-body font-bold text-fg">
        {titre}
      </h2>
      <p lang={langue} dir="auto" className="mb-3 text-sm text-muted">
        {texte}
      </p>
      <dl className="divide-y divide-border">
        {MOTS.map((m) => {
          const Icone = ICONES[m.icone];
          return (
            <div key={m.fr} className="flex min-h-12 items-center gap-3 py-2">
              <Icone aria-hidden className="h-5 w-5 shrink-0 text-accent" />
              <dt lang="fr" className="min-w-0 flex-1 text-body font-semibold text-fg [overflow-wrap:anywhere]">
                {m.fr}
              </dt>
              <dd lang={langue} className="min-w-0 flex-1 text-body text-fg [overflow-wrap:anywhere]">
                <bdi>{m[langue]}</bdi>
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

/** Sous la recherche : rien pendant une réponse en français ou une urgence, qui passent d'abord. */
export function DansMaLangue({ q, lue, langue }: { q: string; lue: Comprise | null; langue: Langue | null }) {
  if (q && (!lue || lue.danger)) return null;
  return (
    <>
      <ChoixLangue langue={q ? null : langue} />
      {langue && !q && <MotsLangue langue={langue} />}
    </>
  );
}
