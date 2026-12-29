import type { StatesAsked } from "@/lib/help/etats";

/** « Que veut dire Sans commande ? » : un sens par endroit où l'étiquette se trouve (tour 213). */
export function EtatDemande({ states }: { states: StatesAsked }) {
  return (
    <dl data-help-state className="space-y-3 text-body leading-relaxed text-fg">
      {states.list.map((s) => (
        <div key={s.where}>
          <dt className="text-sm font-semibold text-muted">{s.where}</dt>
          <dd>{s.text}</dd>
        </div>
      ))}
    </dl>
  );
}
