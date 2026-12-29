import type { mySickNotes } from "@/lib/services/team/arrets-envoyes";
import { sickDatesText } from "@/lib/team/arrets";
import { type LeaveUnit, cpCounted, fmtDays } from "@/lib/team/leave";
import { Badge } from "@/components/ui/primitives";

type Note = Awaited<ReturnType<typeof mySickNotes>>[number];
const sent = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });

const state = (n: Note): { tone: "success" | "neutral" | "warning"; label: string; text: string } =>
  n.posted
    ? { tone: "success", label: "Au planning", text: "Votre absence est enregistrée." }
    : n.left
      ? {
          tone: "neutral",
          label: "En partie",
          text: `Pas encore au planning : ${sickDatesText(n.left).toLowerCase()}. Voyez avec votre responsable.`,
        }
      : n.seen
        ? {
            tone: "neutral",
            label: "Ouvert",
            text: "Votre responsable l'a ouvert, l'absence n'est pas encore au planning.",
          }
        : { tone: "warning", label: "Envoyé", text: "Votre responsable est prévenu et ne l'a pas encore ouvert." };

/** Ce que ses arrêts envoyés sont devenus (tour 202) : il appelait pour savoir si le papier était arrivé. */
export function MesArrets({ notes, unit }: { notes: readonly Note[]; unit: LeaveUnit | null }) {
  if (!notes.length) return null;
  return (
    <div data-mes-arrets>
      <h3 className="mb-1 mt-5 text-sm font-bold text-fg">Mes arrêts envoyés</h3>
      <ul className="divide-y divide-border">
        {notes.map((n) => {
          const s = state(n);
          const back = unit ? cpCounted(n.paidDays, unit) : null;
          return (
            <li key={n.fileId} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
              <span className="min-w-0 flex-1 basis-48">
                {n.dates ? sickDatesText(n.dates) : n.title}
                <span className="block text-xs text-muted">
                  Envoyé le {sent(n.sentAt)}. {s.text}
                </span>
                {back?.gt(0) && (
                  <span className="block text-xs text-muted" data-arret-conges>
                    Vos {fmtDays(back.toString())} de congés pendant cet arrêt reviendront à votre solde quand il sera
                    au planning.
                  </span>
                )}
              </span>
              <Badge tone={s.tone}>{s.label}</Badge>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
