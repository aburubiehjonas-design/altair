"use client";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { formulaireRefuse } from "@/lib/web/poids-envoi";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { Upload } from "lucide-react";
import { IDLE, type FormState } from "@/components/ui/action-form";
import { Alert, Input, Label, Select, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { showToast } from "@/components/ui/toast";
import { shrinkInputPhoto } from "@/lib/web/shrink-photo";
import { depositAction, readDocumentAction } from "./actions";

type Piece = { code: string; label: string; many: boolean; has: boolean };
const EMPTY = { issuedOn: "", expiresOn: "" };

/** Dépôt : glisser un PDF ou prendre une photo ; ALTAIR propose le nom et les dates, la personne confirme. */
export function DepositForm({
  establishmentId,
  families,
  initial,
}: {
  establishmentId: string;
  families: { label: string; pieces: Piece[] }[];
  initial: string;
}) {
  const pieces = families.flatMap((f) => f.pieces);
  const wanted = pieces.some((p) => p.code === initial) ? initial : "";
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<string | null>(null);
  const [piece, setPiece] = useState(wanted);
  const [dates, setDates] = useState(EMPTY);
  const [over, setOver] = useState(false);
  const [found, setFound] = useState(false);
  const [reading, startReading] = useTransition();
  const [s, action, pending] = useActionState(async (p: FormState, f: FormData) => {
    const r = await sansCoupure(depositAction, { uneFois: true })(p, f);
    if (r.status === "success") {
      if (input.current) input.current.value = "";
      setFile(null);
      setPiece("");
      setDates(EMPTY);
    }
    return r;
  }, IDLE);
  useEffect(() => {
    if (s.status === "success" && s.message) showToast(s.message);
  }, [s]);

  const chosen = pieces.find((p) => p.code === piece);
  const pick = () =>
    startReading(async () => {
      const el = input.current;
      if (!el?.files?.[0]) return setFile(null);
      // Assez net pour lire un papier au format A4.
      await shrinkInputPhoto(el, { maxSide: 2200, quality: 0.82 });
      const f = el.files[0];
      setFile(f.name);
      const data = new FormData();
      data.set("file", f);
      // Trop lourd ou vide : pas de lecture, le message vient à l'enregistrement.
      const g = formulaireRefuse(data) ? null : await readDocumentAction(data).catch(() => null);
      const known = g?.piece && pieces.some((p) => p.code === g.piece) ? g.piece : null;
      if (known && !wanted) setPiece(known);
      setDates({ issuedOn: g?.issuedOn ?? "", expiresOn: g?.expiresOn ?? "" });
      setFound(!!(known || g?.issuedOn || g?.expiresOn));
    });

  return (
    <form id="deposer" action={action} className="mb-5 scroll-mt-24" data-deposit>
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <label
        className={cn(
          "flex cursor-pointer items-center justify-center gap-4 rounded-[var(--radius-card)] border-2 border-dashed bg-surface px-4 py-5 focus-within:outline focus-within:outline-2 focus-within:outline-accent hover:border-accent",
          over ? "border-accent bg-accent-soft" : "border-border-strong",
        )}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (input.current && e.dataTransfer.files.length) {
            const dt = new DataTransfer();
            dt.items.add(e.dataTransfer.files[0]!);
            input.current.files = dt.files;
            pick();
          }
        }}
      >
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--mod-administratif-soft)] text-[var(--mod-administratif)]">
          <Upload className="h-5 w-5" aria-hidden />
        </span>
        <span className="min-w-0 max-w-lg text-sm">
          <span className="block break-words font-semibold">
            {file ?? (chosen ? `Déposer : ${chosen.label}` : "Glissez un PDF ou prenez une photo.")}
          </span>
          <span className="block text-muted">
            {file
              ? "Touchez pour choisir un autre fichier."
              : "ALTAIR lit les PDF, propose le nom, la famille et l'échéance. Vous confirmez."}
          </span>
        </span>
        <input
          ref={input}
          type="file"
          name="file"
          accept="application/pdf,image/jpeg,image/png,image/webp"
          onChange={pick}
          className="sr-only"
          aria-label="Fichier à déposer"
        />
      </label>
      {reading && (
        <p role="status" className="mt-2 text-sm text-muted">
          Lecture du document…
        </p>
      )}
      {file && !reading && (
        <div className="mt-3 rounded-[var(--radius-card)] border border-border bg-surface p-4" data-deposit-confirm>
          <p className="mb-3 text-sm text-muted">
            {found ? "Proposé d'après le document : vérifiez avant d'enregistrer." : "Dites quel est ce document."}
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sm:col-span-2">
              <Label htmlFor="d-piece" required>
                Document
              </Label>
              <Select id="d-piece" name="piece" required value={piece} onChange={(e) => setPiece(e.target.value)}>
                <option value="">Choisir…</option>
                {families.map((f) => (
                  <optgroup key={f.label} label={f.label}>
                    {f.pieces.map((p) => (
                      <option key={p.code} value={p.code}>
                        {p.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
                <option value="autre">Autre document</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="d-issued">Date du document</Label>
              <Input
                id="d-issued"
                type="date"
                name="issuedOn"
                value={dates.issuedOn}
                onChange={(e) => setDates({ ...dates, issuedOn: e.target.value })}
              />
            </div>
            <div>
              <Label htmlFor="d-expires">Échéance (s&apos;il y en a une)</Label>
              <Input
                id="d-expires"
                type="date"
                name="expiresOn"
                value={dates.expiresOn}
                onChange={(e) => setDates({ ...dates, expiresOn: e.target.value })}
              />
            </div>
            {piece === "autre" && (
              <div className="sm:col-span-2">
                <Label htmlFor="d-title">Nom du document</Label>
                <Input id="d-title" name="title" maxLength={160} placeholder="Contrat d'entretien, courrier…" />
              </div>
            )}
            {chosen?.has && (
              <fieldset key={chosen.code} className="text-sm sm:col-span-2">
                <legend className="mb-1.5 text-meta font-medium">Un fichier existe déjà</legend>
                <div className="flex flex-wrap gap-4">
                  {[
                    { v: "remplacer", l: "Le remplacer (l'ancien est gardé)" },
                    { v: "ajouter", l: "Ajouter à côté" },
                  ].map((o) => (
                    <label key={o.v} className="flex min-h-11 items-center gap-2">
                      <input
                        type="radio"
                        name="mode"
                        value={o.v}
                        defaultChecked={(chosen.many ? "ajouter" : "remplacer") === o.v}
                      />
                      {o.l}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
          </div>
          <button type="submit" disabled={pending} className={buttonClass() + " mt-4 h-11"}>
            {pending ? "Enregistrement…" : "Enregistrer le document"}
          </button>
        </div>
      )}
      <div aria-live="polite" className="mt-2">
        {s.message && !(file && s.status === "success") && (
          <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />
        )}
      </div>
    </form>
  );
}
