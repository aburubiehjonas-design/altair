"use client";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { useActionState, useState } from "react";
import { FileText, Upload } from "lucide-react";
import { SHEET_SECTIONS, SHEET_TEMPLATES, positionKey, type SheetSections } from "@/lib/administratif/job-sheets";
import { IDLE } from "@/components/ui/action-form";
import { OpenedSince } from "@/components/ui/opened-since";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { Alert, Card, CardTitle, Input, Label, Select, buttonClass } from "@/components/ui/primitives";
import { saveSheetAction } from "./actions";

/** La case suit le texte : vide, elle reste courte ; le navigateur qui ne sait pas l'agrandir garde le nombre de lignes. */
const area =
  "block w-full [field-sizing:content] min-h-20 rounded-btn border border-border bg-field px-3 py-2 text-sm leading-relaxed text-fg shadow-xs placeholder:text-muted";

/** Un exemple tiré du modèle « Chef de rang » dans chaque case vide : on voit tout de suite quoi écrire. */
const EXAMPLE = SHEET_TEMPLATES.find((t) => t.title === "Chef de rang")?.sections;
const linesOf = (l: readonly string[] | undefined) => Math.max(2, l?.length ?? 0);

export interface SheetDraft {
  id: string | null;
  title: string;
  team: string;
  positions: string[];
  mission: string;
  sections: SheetSections;
  pdfName: string | null;
}

/** Écrire, modifier, dupliquer ou importer une fiche de poste : une ligne de texte par tâche. */
export function SheetForm({
  draft,
  mode,
  establishmentId,
  teams,
  positions,
}: {
  draft: SheetDraft;
  mode: "ecrire" | "pdf";
  establishmentId: string;
  teams: string[];
  /** Intitulés des contrats du restaurant et de la liste HCR. */
  positions: { label: string; mine: boolean }[];
}) {
  const [s, action, pending] = useActionState(sansCoupure(saveSheetAction, { uneFois: true }), IDLE);
  const submit = useKeptSubmit(s, action);
  const [title, setTitle] = useState(draft.title);
  const [chosen, setChosen] = useState(draft.positions);
  const [file, setFile] = useState<string | null>(null);
  const has = (p: string) => chosen.some((c) => positionKey(c) === positionKey(p));
  const toggle = (p: string) =>
    setChosen((l) => (has(p) ? l.filter((c) => positionKey(c) !== positionKey(p)) : [...l, p]));
  const all = [
    ...chosen.filter((c) => !positions.some((p) => positionKey(p.label) === positionKey(c))),
    ...positions.map((p) => p.label),
  ];
  const mine = new Set(positions.filter((p) => p.mine).map((p) => positionKey(p.label)));
  const first = all.filter((p) => has(p) || mine.has(positionKey(p)));
  const rest = all.filter((p) => !first.includes(p));
  const chip = (p: string) => (
    <button
      key={p}
      type="button"
      aria-pressed={has(p)}
      onClick={() => toggle(p)}
      className={
        "inline-flex h-11 items-center rounded-full border px-3.5 text-sm lg:h-9 " +
        (has(p)
          ? "border-accent/40 bg-accent-soft font-semibold text-accent"
          : "border-border bg-surface text-muted hover:bg-surface-2 hover:text-fg")
      }
    >
      {p}
    </button>
  );
  return (
    <form onSubmit={submit} className="space-y-5" data-sheet-form>
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="id" value={draft.id ?? ""} />
      <input type="hidden" name="mode" value={mode} />
      {draft.id && <OpenedSince />}
      {chosen.map((c) => (
        <input key={c} type="hidden" name="positions" value={c} />
      ))}
      <Card>
        <CardTitle>Le poste</CardTitle>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="title" required>
              Poste
            </Label>
            <Input
              id="title"
              name="title"
              required
              maxLength={80}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Chef de rang"
            />
          </div>
          <div>
            <Label htmlFor="team" required>
              Équipe
            </Label>
            <Select id="team" name="team" defaultValue={draft.team || teams[0]}>
              {[...new Set([...(draft.team ? [draft.team] : []), ...teams])].map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <fieldset className="mt-4">
          <legend className="text-meta font-medium">Postes du contrat concernés</legend>
          <p className="mb-2 text-xs text-muted">
            ALTAIR retrouve tout seul les salariés qui ont ce poste sur leur contrat.
          </p>
          {first.length > 0 && <div className="flex flex-wrap gap-2">{first.map(chip)}</div>}
          {rest.length > 0 && (
            <details className="-mb-2">
              <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-semibold text-accent">
                {first.length ? "Autres postes" : "Choisir les postes"}
              </summary>
              <div className="mt-1 flex flex-wrap gap-2">{rest.map(chip)}</div>
            </details>
          )}
        </fieldset>
      </Card>
      {mode === "pdf" ? (
        <Card>
          <CardTitle>Le PDF</CardTitle>
          <label
            htmlFor="file"
            className="flex min-h-24 cursor-pointer items-center gap-3 rounded-xl border-2 border-dashed border-border px-4 py-4 hover:border-accent"
          >
            <Upload className="h-5 w-5 shrink-0 text-accent" aria-hidden />
            <span className="min-w-0 text-sm">
              <span className="block break-words font-semibold">{file ?? draft.pdfName ?? "Choisir le PDF"}</span>
              <span className="block text-xs text-muted">
                {draft.pdfName && !file
                  ? "Touchez pour le remplacer : la fiche sera à signer de nouveau."
                  : "4,5 Mo au plus. C'est ce fichier que le salarié signera."}
              </span>
            </span>
          </label>
          <input
            id="file"
            name="file"
            type="file"
            accept="application/pdf"
            className="sr-only"
            onChange={(e) => setFile(e.target.files?.[0]?.name ?? null)}
          />
        </Card>
      ) : (
        <Card>
          <CardTitle hint="Une tâche par ligne. Une case vide n'apparaît pas sur la fiche.">
            Le texte de la fiche
          </CardTitle>
          <Label htmlFor="mission">Mission</Label>
          <textarea
            id="mission"
            name="mission"
            rows={2}
            maxLength={1200}
            defaultValue={draft.mission}
            className={area}
            placeholder="En une ou deux phrases, à quoi sert ce poste."
          />
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            {SHEET_SECTIONS.map((x) => (
              <div key={x.code}>
                <Label htmlFor={x.code}>{x.label}</Label>
                <textarea
                  id={x.code}
                  name={x.code}
                  rows={linesOf(draft.sections[x.code])}
                  placeholder={EXAMPLE?.[x.code][0] && `Ex. : ${EXAMPLE[x.code][0]}`}
                  defaultValue={(draft.sections[x.code] ?? []).join("\n")}
                  className={area}
                />
              </div>
            ))}
          </div>
        </Card>
      )}
      <div aria-live="polite">{s.status === "error" && <Alert tone="danger" title={s.message ?? ""} />}</div>
      <button type="submit" disabled={pending} className={buttonClass("primary", "md") + " h-11 max-sm:w-full"}>
        <FileText className="h-4 w-4" aria-hidden />
        {pending ? "Enregistrement…" : draft.id ? "Enregistrer" : "Créer la fiche"}
      </button>
    </form>
  );
}
