import { trouveMots } from "@/lib/format/sans-accent";
import type { Metadata } from "next";
import { SubmitOnChange } from "@/components/ui/submit-on-change";
import Link from "next/link";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { emargementDay } from "@/lib/services/team/emargement";
import { serviceDay } from "@/lib/team/clock";
import { Alert, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { ActionForm } from "@/components/ui/action-form";
import { approveDayAction } from "../actions";
import { EmargementTable } from "./table";
import { pluriel } from "@/lib/format/pluriel";
import { isCalendarDay } from "@/lib/format/date-heure";
import { PendingDays } from "../pending-days";
import { dateFr } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "Émargement" };

const shiftDay = (d: string, n: number) => {
  const t = new Date(`${d}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
const navBtn =
  "inline-flex h-10 w-10 items-center justify-center rounded-btn border border-border bg-surface text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";

/** Émargement (v0.176) : planifié, émargé, contrôle photo et signature, heures réelles à valider pour la paie. */
export default async function EmargementPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("clock.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const today = serviceDay(new Date());
  const day = typeof sp.d === "string" && isCalendarDay(sp.d) ? sp.d : today;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const b = est ? await emargementDay(s.ctx, est.id, day) : null;
  const rows = b ? (q ? b.rows.filter((r) => trouveMots(r.employee.name, q)) : b.rows) : [];
  const href = (d: string) =>
    `/pointeuse/emargement?e=${est?.id ?? ""}&d=${d}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
  const label = dateFr({
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(`${day}T12:00:00Z`));
  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Émargement"
        description="Pour chaque shift : l'horaire prévu, l'heure réellement pointée sur la borne, la photo et la signature de contrôle. Vérifiez les heures réelles, cochez et validez : la préparation de la paie prend les heures validées."
      />
      {!est || !b ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="space-y-4">
          <form method="get" action="/pointeuse/emargement" className="flex flex-wrap items-center gap-2">
            {scope.establishments.length > 1 ? (
              <select
                name="e"
                defaultValue={est.id}
                aria-label="Établissement"
                className="h-10 rounded-btn border border-border bg-field px-3 pr-8 text-sm font-medium text-fg shadow-xs"
              >
                {scope.establishments.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            ) : (
              <input type="hidden" name="e" value={est.id} />
            )}
            <div className="flex w-full items-center gap-2 sm:w-auto">
              <Link href={href(shiftDay(day, -7))} className={navBtn} aria-label="Semaine précédente">
                <ChevronsLeft className="h-4 w-4" aria-hidden />
              </Link>
              <Link href={href(shiftDay(day, -1))} className={navBtn} aria-label="Jour précédent">
                <ChevronLeft className="h-4 w-4" aria-hidden />
              </Link>
              <input
                type="date"
                name="d"
                defaultValue={day}
                aria-label="Jour"
                className="h-10 min-w-0 flex-1 rounded-btn border border-border bg-field px-3 text-sm text-fg shadow-xs sm:w-56 sm:flex-none"
              />
              <Link href={href(shiftDay(day, 1))} className={navBtn} aria-label="Jour suivant">
                <ChevronRight className="h-4 w-4" aria-hidden />
              </Link>
              <Link href={href(shiftDay(day, 7))} className={navBtn} aria-label="Semaine suivante">
                <ChevronsRight className="h-4 w-4" aria-hidden />
              </Link>
            </div>
            <input
              type="search"
              name="q"
              defaultValue={q}
              placeholder="Chercher un salarié"
              aria-label="Chercher un salarié"
              className="h-10 min-w-0 flex-1 rounded-btn border border-border bg-field px-3 text-sm text-fg shadow-xs sm:w-56 sm:flex-none"
            />
            <SubmitOnChange />
            <button
              type="submit"
              className="h-10 rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
            >
              Afficher
            </button>
            {day !== today && (
              <Link href={href(today)} className="text-sm font-medium text-accent hover:underline">
                Aujourd&apos;hui
              </Link>
            )}
          </form>
          <p className="text-sm text-muted">
            <span className="inline-block font-semibold text-fg first-letter:uppercase">{label}</span> ·{" "}
            {pluriel(b.rows.length, "ligne")} · {b.toProcess} à traiter
          </p>
          <PendingDays ctx={s.ctx} establishmentId={est.id} day={day} href={href} />
          {b.pendingOffline > 0 && (
            <Alert
              tone="warning"
              title={`${pluriel(b.pendingOffline, "pointage fait")} hors ligne ${b.pendingOffline > 1 ? "attendent" : "attend"} votre accord`}
            >
              {b.pendingOffline > 1 ? "Ils ne comptent" : "Il ne compte"} pas encore. Ouvrez « Voir » sur la ligne du
              salarié pour contrôler, puis « Accepter ».
              {b.pendingOffline > 1 && (
                <ActionForm
                  action={approveDayAction}
                  hidden={{ establishmentId: est.id, day }}
                  submit={`Accepter les ${b.pendingOffline}`}
                  pending="Un instant…"
                  confirm={{
                    message:
                      "Accepter tous les pointages faits hors ligne ce jour-là ? Ils compteront dans les heures. Chacun reste visible et peut être annulé avec un motif.",
                    confirmLabel: "Accepter",
                    danger: false,
                  }}
                  buttonClass="mt-2 inline-flex min-h-10 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 pointer-coarse:min-h-12"
                />
              )}
            </Alert>
          )}
          {!b.canValidate && (
            <Alert tone="info" title="Lecture seule">
              Valider les heures réelles demande aussi le droit de gérer le planning.
            </Alert>
          )}
          {!rows.length ? (
            <EmptyState
              title={q ? "Personne ne correspond à cette recherche" : "Aucun shift prévu ni pointage ce jour-là"}
            >
              Les shifts du planning apparaissent ici, même sans pointage.
            </EmptyState>
          ) : (
            <EmargementTable
              key={`${est.id}-${day}`}
              rows={rows}
              canValidate={b.canValidate}
              dayHref={`/pointeuse?e=${est.id}&d=${day}`}
            />
          )}
          <p className="text-xs text-muted">
            Photos et signatures de contrôle : visibles des responsables de l&apos;établissement seulement, effacées
            automatiquement après 31 jours.{" "}
            <Link href={`/pointeuse/paie?e=${est.id}&m=${day.slice(0, 7)}`} className="text-accent hover:underline">
              Voir la préparation de la paie
            </Link>
          </p>
        </div>
      )}
    </>
  );
}
