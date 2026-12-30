"use client";
import Link from "next/link";
import { startTransition, useActionState, useState, type FormEvent } from "react";
import { Alert, Button, Input, Label, Select, buttonClass, fileInputClass } from "@/components/ui/primitives";
import { fmtHours, mondayOf, shortDate, addDays, span } from "@/lib/team/planning";
import { lignesLaissees, jourCourt } from "@/lib/team/planning-import";
import { useChanged } from "@/lib/react/use-changed";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { importPlanningAction, undoPlanningImportAction, type PlanningImportState } from "./import-actions";

const IDLE: PlanningImportState = { status: "idle", message: null, report: null };
type Report = NonNullable<PlanningImportState["report"]>;

export function PlanningImportForm({
  establishments,
  establishmentId,
  monday,
}: {
  establishments: { id: string; name: string }[];
  establishmentId: string;
  monday: string;
}) {
  const [s, dispatch, pending] = useActionState(sansCoupure(importPlanningAction), IDLE);
  const [est, setEst] = useState(establishmentId);
  if (useChanged(establishmentId)) setEst(establishmentId);
  const [week, setWeek] = useState(monday);
  // Fichier, semaine ou restaurant changé après l'aperçu : l'aperçu montré ne vaut plus.
  const [perime, setPerime] = useState<PlanningImportState | null>(null);
  const vieux = perime === s;
  const r = vieux ? null : s.report;
  const pret = s.status === "preview" && !!r?.total;
  const lundi = /^\d{4}-\d{2}-\d{2}$/.test(week) ? mondayOf(week) : monday;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const bouton = (e.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
    const f = bouton ? new FormData(e.currentTarget, bouton) : new FormData(e.currentTarget);
    startTransition(() => dispatch(f));
  };
  return (
    <>
      <form onSubmit={submit} onChange={() => setPerime(s)} className="space-y-4" data-planning-import>
        <div className="grid gap-3 sm:grid-cols-2">
          {establishments.length > 1 ? (
            <div>
              <Label htmlFor="ip-est" required>
                Restaurant
              </Label>
              <Select id="ip-est" name="establishmentId" value={est} onChange={(e) => setEst(e.target.value)}>
                {establishments.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
            </div>
          ) : (
            <input type="hidden" name="establishmentId" value={est} />
          )}
          <div className="min-w-0">
            <Label htmlFor="ip-week" required>
              Semaine du planning
            </Label>
            <Input
              id="ip-week"
              name="week"
              type="date"
              required
              value={week}
              onChange={(e) => setWeek(e.target.value)}
              className="w-full min-w-0 appearance-none"
            />
            <p className="mt-1 text-xs text-muted">
              Du {shortDate(lundi)} au {shortDate(addDays(lundi, 6))}. Si le fichier donne les dates, elles gagnent.
            </p>
          </div>
        </div>
        <div>
          <Label htmlFor="ip-file" required>
            Fichier Excel (.xlsx) ou CSV
          </Label>
          <Input
            id="ip-file"
            name="file"
            type="file"
            required
            accept=".xlsx,.csv,.txt,text/csv"
            disabled={pending}
            className={fileInputClass}
          />
          <p className="mt-1 text-xs text-muted">
            Un salarié par ligne, un jour par colonne, et des horaires comme « 10h-15h / 18h-23h ». Une liste avec
            Salarié, Date, Début et Fin convient aussi.{" "}
            <a
              href={`/planning/importer/modele?e=${est}&semaine=${lundi}`}
              download
              className="font-semibold text-accent hover:underline"
              data-planning-model
            >
              Télécharger un tableau à remplir
            </a>
          </p>
        </div>
        <input type="hidden" name="attendus" value={r?.total ?? ""} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" name="mode" value="preview" variant={pret ? "secondary" : "primary"} disabled={pending}>
            {pending ? "Lecture…" : "Voir l'aperçu"}
          </Button>
          {pret && (
            <Button type="submit" name="mode" value="import" disabled={pending} data-planning-import-go>
              {pending ? "Import…" : `Ajouter ${r.total} shift${r.total > 1 ? "s" : ""} au planning`}
            </Button>
          )}
        </div>
      </form>
      <div aria-live="polite" className="mt-4 space-y-3">
        {vieux && s.status === "preview" && (
          <Alert tone="info" title="Votre choix a changé : regardez de nouveau l'aperçu avant d'importer." />
        )}
        {!vieux && s.message && (
          <Alert
            tone={s.status === "success" ? "success" : s.status === "error" ? "danger" : r?.total ? "info" : "warning"}
            title={s.message}
          />
        )}
        {r?.ids && <Apres r={r} est={est} />}
        {r && <Apercu r={r} />}
      </div>
    </>
  );
}

/** Après l'import : où relire, et comment revenir en arrière. */
function Apres({ r, est }: { r: Report; est: string }) {
  const [u, annuler, pending] = useActionState(sansCoupure(undoPlanningImportAction), {
    status: "idle" as const,
    message: null as string | null,
  } as { status: "idle" | "success" | "error"; message: string | null });
  return (
    <div className="space-y-2">
      {u.status !== "success" && (
        <div className="flex flex-wrap items-center gap-2">
          {r.semaines.slice(0, 6).map((m) => (
            <Link key={m} href={`/planning?e=${est}&semaine=${m}`} className={buttonClass("primary", "sm")}>
              Relire la semaine du {shortDate(m)}
            </Link>
          ))}
          <form action={annuler}>
            <input type="hidden" name="ids" value={r.ids!.join(",")} />
            <Button type="submit" size="sm" variant="secondary" disabled={pending} data-planning-import-undo>
              {pending ? "Annulation…" : "Annuler l'import"}
            </Button>
          </form>
        </div>
      )}
      {u.message && <Alert tone={u.status === "success" ? "success" : "danger"} title={u.message} />}
    </div>
  );
}

function Apercu({ r }: { r: Report }) {
  const laisses = lignesLaissees(r.laisses);
  return (
    <>
      {laisses.length > 0 && (
        <Alert tone="warning" title="Horaires laissés de côté">
          <ul className="space-y-1" data-planning-import-laisses>
            {laisses.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </Alert>
      )}
      {r.illisibles.length > 0 && (
        <Alert tone="warning" title="Cases qu'ALTAIR n'a pas su lire">
          <ul className="space-y-1" data-planning-import-illisibles>
            {r.illisibles.slice(0, 12).map((x, i) => (
              <li key={i}>
                {x.ligne}
                {x.nom && `, ${x.nom}`} : « {x.texte} »
              </li>
            ))}
            {r.illisibles.length > 12 && <li>et {r.illisibles.length - 12} autres.</li>}
          </ul>
          <p className="mt-1">Écrivez les horaires comme « 10h-15h », puis refaites l&apos;aperçu.</p>
        </Alert>
      )}
      {r.absences.length > 0 && (
        <Alert tone="info" title="Congés et absences à poser vous-même">
          <p>Ils comptent dans les congés et la paie : ALTAIR ne les ajoute pas tout seul.</p>
          <ul className="mt-1 space-y-1" data-planning-import-absences>
            {r.absences.slice(0, 12).map((x, i) => (
              <li key={i}>
                {x.nom}
                {x.date && `, ${jourCourt(x.date)}`} : {x.texte}
              </li>
            ))}
            {r.absences.length > 12 && <li>et {r.absences.length - 12} autres.</li>}
          </ul>
        </Alert>
      )}
      {r.prets.length > 0 && (
        <ul className="divide-y divide-border rounded-xl border border-border px-3" data-planning-import-prets>
          {r.prets.map((p, i) => (
            <li key={i} className="py-2.5">
              <p className="flex justify-between gap-3 text-sm font-semibold text-fg">
                <span className="min-w-0 break-words">{p.nom}</span>
                <span className="num shrink-0">{fmtHours(total(p.shifts))}</span>
              </p>
              <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                {p.shifts.map((x, j) => (
                  <li key={j} className="num whitespace-nowrap">
                    {jourCourt(x.date)} {x.start}-{x.end}
                    {x.breakMinutes > 0 && ` (pause ${x.breakMinutes} min)`}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const total = (xs: Report["prets"][number]["shifts"]) =>
  xs.reduce((n, x) => {
    const { start, end } = span({ startTime: x.start, endTime: x.end });
    return n + end - start - x.breakMinutes;
  }, 0);
