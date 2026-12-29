import { FormPending } from "@/components/ui/form-pending";
import { chooseHaccpPersonAction } from "./actions";
import { HautDePage } from "@/components/haccp/haut-de-page";
import { cn } from "@/components/ui/cn";

/**
 * « Qui enregistre ? » (audit 60 métiers A-08) : bandeau des prénoms sous l'en-tête de la tablette HACCP. Un appui suffit,
 * sans code ; la personne signe les relevés 30 minutes (prolongées à chaque page). Les personnes prévues aujourd'hui d'abord.
 * L'en-tête défile avec la page : le bandeau se colle tout en haut, sous l'encoche (tour 7 : il laissait un vide de 64 px où
 * la page défilait). Téléphone couché : il défile aussi, l'écran n'a que 390 px de haut.
 */
export function HaccpWhoBar({
  people,
  current,
  back,
}: {
  people: { id: string; name: string; today: boolean }[];
  current: string | null;
  back: string;
}) {
  if (!people.length) return null;
  const chip =
    "inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full border px-4 text-sm font-semibold";
  return (
    <nav
      aria-label="Qui enregistre ?"
      className="sticky top-[var(--encoche-haut,env(safe-area-inset-top))] z-10 border-b border-border bg-surface px-4 py-2 before:absolute before:inset-x-0 before:bottom-full before:h-[var(--encoche-haut,env(safe-area-inset-top))] before:bg-surface lg:px-8 [@media(max-height:480px)]:static"
      data-haccp-who
    >
      <div className="flex items-center gap-2 overflow-x-auto">
        <span className="shrink-0 text-sm font-semibold text-muted">
          {current ? "Enregistré par" : "Qui enregistre ?"}
        </span>
        {people.map((p) => (
          <form key={p.id} action={chooseHaccpPersonAction}>
            <FormPending />
            <input type="hidden" name="employeeId" value={p.id} />
            <input type="hidden" name="back" value={back} />
            <button
              type="submit"
              aria-pressed={current === p.id}
              data-person={p.id}
              translate="no"
              className={cn(
                chip,
                current === p.id
                  ? "border-accent bg-accent text-white"
                  : p.today
                    ? "border-border-strong bg-surface text-fg"
                    : "border-border bg-surface-2 text-muted",
              )}
            >
              {p.name}
            </button>
          </form>
        ))}
        {current && (
          <form action={chooseHaccpPersonAction}>
            <FormPending />
            <input type="hidden" name="employeeId" value="" />
            <input type="hidden" name="back" value={back} />
            <button type="submit" className={cn(chip, "border-border text-muted")}>
              Changer
            </button>
          </form>
        )}
      </div>
    </nav>
  );
}

/**
 * HX-10 (v0.618.2, choix de Jonas du 19/12) : sur la tablette HACCP, le prénom est obligatoire. Tant que personne n'est
 * choisi, l'écran demande « Qui êtes-vous ? » à la place de la page : un appui sur son prénom, sans code. Les personnes
 * prévues aujourd'hui d'abord.
 */
export function HaccpWhoGate({
  people,
  back,
  late = 0,
}: {
  people: { id: string; name: string; today: boolean }[];
  back: string;
  /** Tâches HACCP en retard à cet instant. */
  late?: number;
}) {
  return (
    <section
      aria-labelledby="haccp-gate-title"
      className="mx-auto max-w-2xl space-y-5 py-6 text-center"
      data-haccp-gate
    >
      <HautDePage />
      <h1 id="haccp-gate-title" className="text-2xl font-bold">
        Qui êtes-vous ?
      </h1>
      {late > 0 && (
        <p className="rounded-2xl bg-danger px-4 py-3 font-semibold text-white" data-haccp-gate-late>
          {late === 1 ? "1 tâche en retard" : `${late} tâches en retard`}
        </p>
      )}
      <p className="text-muted">Touchez votre prénom. Vos relevés seront signés à votre nom.</p>
      {/* Tour 6 HACCP (v0.863) : les prénoms en couleur sont au planning du jour ; sans cette phrase, les autres
          semblaient désactivés alors qu'ils se touchent aussi. */}
      {people.some((p) => p.today) && people.some((p) => !p.today) && (
        <p className="text-sm text-muted" data-haccp-gate-hint>
          En couleur : au planning aujourd&apos;hui. Les autres prénoms se touchent aussi.
        </p>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {people.map((p) => (
          <form key={p.id} action={chooseHaccpPersonAction}>
            <FormPending />
            <input type="hidden" name="employeeId" value={p.id} />
            <input type="hidden" name="back" value={back} />
            <button
              type="submit"
              data-haccp-gate-person
              translate="no"
              className={cn(
                "inline-flex min-h-16 w-full items-center justify-center rounded-2xl border px-4 text-lg font-semibold touch-manipulation",
                p.today ? "border-accent bg-accent-soft text-fg" : "border-border bg-surface text-muted",
              )}
            >
              {p.name}
            </button>
          </form>
        ))}
      </div>
    </section>
  );
}
