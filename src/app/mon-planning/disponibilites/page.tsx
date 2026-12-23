import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { WEEKDAY_LABELS, getMyAvailability } from "@/lib/services/team/employee-file";
import { EmptyState } from "@/components/ui/primitives";
import { AvailabilityForm } from "@/app/(app)/equipe/[id]/fiche-forms";
import { saveMyAvailabilityAction } from "../espace-actions";

export const metadata = { title: "Mes disponibilités" };

/** « Mon espace », Mes disponibilités (audit 60 métiers A-15, v0.559) : le salarié dit lui-même quand il peut travailler. */
export default async function MyAvailabilityPage() {
  const s = await requirePage("self.view");
  const days = await getMyAvailability(s.ctx);
  return (
    <>
      <Link
        href="/mon-planning/moi"
        className="-mt-3 inline-flex min-h-11 items-center gap-1 pr-3 text-sm text-muted hover:text-fg"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden /> Moi
      </Link>
      <h1 className="text-h3 font-bold tracking-[-0.02em] text-fg">Mes disponibilités</h1>
      <p className="mb-4 text-sm text-muted">
        Chaque semaine, du lundi au dimanche. Votre responsable les voit sur votre fiche et un rappel s&apos;affiche au
        planning si un shift tombe dessus.
      </p>
      {days ? (
        <div data-mes-disponibilites>
          <AvailabilityForm
            days={days.map((d) => ({ ...d, label: WEEKDAY_LABELS[d.weekday - 1]! }))}
            action={saveMyAvailabilityAction}
            note="Pour une absence précise (congé, rendez-vous), faites plutôt une demande dans l'onglet Absences."
          />
        </div>
      ) : (
        <EmptyState title="Votre compte n'est relié à aucune fiche salarié">
          Demandez à votre responsable d&apos;ouvrir votre accès depuis votre fiche.
        </EmptyState>
      )}
    </>
  );
}
