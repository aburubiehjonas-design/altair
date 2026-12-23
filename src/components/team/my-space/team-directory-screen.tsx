import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { isPlanningOnly } from "@/lib/team/access-parts";
import { directory } from "@/lib/services/team/employee-space";
import { Card, EmptyState, Input, PageHeader } from "@/components/ui/primitives";

/** Annuaire des collègues de l'espace salarié (Mon espace › L'équipe, RHP-07 v0.598 ; /moi/equipe pour les stores). */
export async function TeamDirectoryScreen({ q = "" }: { q?: string }) {
  const s = await requirePage("self.view");
  // Compte « Mon planning seulement » : son planning, pas celui des collègues (comme avant à /moi).
  if (isPlanningOnly(s.ctx)) redirect("/mon-planning");
  const people = await directory(s.ctx, q);
  const teams = [...new Set(people.map((p) => p.team))];
  return (
    <>
      <PageHeader
        eyebrow="Mon espace"
        title="L'équipe"
        description="Les collègues en poste dans votre établissement."
      />
      <form className="mb-4 max-w-md" role="search">
        <label htmlFor="q" className="sr-only">
          Rechercher
        </label>
        <Input id="q" name="q" defaultValue={q} placeholder="Rechercher un nom, une équipe, un poste" />
      </form>
      {!people.length ? (
        <EmptyState title="Personne trouvé">
          {q ? "Aucun collègue ne correspond à cette recherche." : "Aucun salarié en poste."}
        </EmptyState>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          {teams.map((t) => (
            <Card key={t}>
              <h2 className="mb-2 text-body font-semibold text-fg">
                {t} <span className="font-normal text-muted">· {people.filter((p) => p.team === t).length}</span>
              </h2>
              <ul className="divide-y divide-border">
                {people
                  .filter((p) => p.team === t)
                  .map((p) => (
                    <li key={p.id} className="flex items-center gap-3 py-2.5">
                      <span
                        aria-hidden
                        className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent-soft text-xs font-semibold text-accent"
                      >
                        {(p.firstName[0] ?? "") + (p.lastName[0] ?? "")}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium [overflow-wrap:anywhere]">
                          {p.firstName} {p.lastName}
                          {p.isMe && " (moi)"}
                        </span>
                        <span className="block text-xs text-muted">{p.position}</span>
                      </span>
                    </li>
                  ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
