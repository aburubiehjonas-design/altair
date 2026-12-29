"use client";
/** Dépôt d'un document : nom et dates à vérifier avant d'enregistrer. */
import { FilePlus2 } from "lucide-react";
import { Input, Label, Select, buttonClass } from "@/components/ui/primitives";
import { RESULTS } from "@/lib/admin/safety";
import { MAX_PAGES } from "@/lib/web/photos-pdf";
import type { Depot, DepotProps } from "./depot-etat";
import { DejaDepose } from "./depot-existant";
import { Remarque } from "./depot-fichier";

export function VerifierDepot({ d, families }: { d: Depot } & Pick<DepotProps, "families">) {
  const {
    piece,
    dates,
    setDates,
    result,
    setResult,
    seen,
    found,
    warn,
    left,
    pages,
    merging,
    chosen,
    proposed,
    join,
    choisirPiece,
    pending,
    early,
    filed,
  } = d;
  return (
    <div className="mt-3 rounded-[var(--radius-card)] border border-border bg-surface p-4" data-deposit-confirm>
      <p className="mb-3 text-sm text-muted">
        {found
          ? "Proposé d'après le document : vérifiez avant d'enregistrer."
          : piece
            ? "Vérifiez avant d'enregistrer."
            : "Dites quel est ce document."}
        {left > 0 && ` Encore ${left} fichier${left > 1 ? "s" : ""} après celui-ci.`}
      </p>
      <Remarque warn={warn} />
      {pages.length > 0 && pages.length < MAX_PAGES && (
        <label className={buttonClass("secondary", "sm") + " mb-3 min-h-11 cursor-pointer focus-within:outline"}>
          <FilePlus2 className="h-4 w-4" aria-hidden />
          Ajouter une page{pages.length > 1 && ` (${pages.length} déjà)`}
          <input
            type="file"
            disabled={merging}
            accept="image/jpeg,image/png,image/webp"
            multiple
            className="sr-only"
            onChange={(e) => {
              const more = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (more.length) void join([...pages, ...more]);
            }}
          />
        </label>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <Label htmlFor="d-piece" required>
            Document
          </Label>
          <Select id="d-piece" name="piece" required value={piece} onChange={(e) => choisirPiece(e.target.value)}>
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
            aria-describedby={
              proposed ? "d-issued-noted" : chosen?.ages && !dates.issuedOn ? "d-issued-why" : undefined
            }
          />
          {proposed && (
            <p id="d-issued-noted" className="mt-1 text-xs text-muted" data-deposit-noted>
              Date du contrôle noté au registre. Corrigez-la si le rapport en porte une autre.
            </p>
          )}
          {chosen?.ages && !dates.issuedOn && (
            <p id="d-issued-why" className="mt-1 text-xs text-muted">
              Écrite sur le papier. Sans elle, il reste « À vérifier ».
            </p>
          )}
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
        {chosen?.control && dates.issuedOn && (
          <div className="sm:col-span-2" data-deposit-result>
            <Label htmlFor="d-result">Résultat du contrôle</Label>
            <Select
              id="d-result"
              name="result"
              value={result}
              onChange={(e) => setResult(e.target.value)}
              aria-describedby="d-result-why"
            >
              <option value="">Non précisé</option>
              {RESULTS.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.label}
                </option>
              ))}
            </Select>
            <p id="d-result-why" className="mt-1 text-xs text-muted">
              {seen
                ? "Le rapport semble relever des défauts. Vérifiez sa conclusion, puis corrigez si besoin."
                : "Écrit dans la conclusion du rapport. Il va au registre de sécurité."}
            </p>
          </div>
        )}
        {piece === "autre" && (
          <div className="sm:col-span-2">
            <Label htmlFor="d-title">Nom du document</Label>
            <Input id="d-title" name="title" maxLength={120} placeholder="Contrat d'entretien, courrier…" />
          </div>
        )}
        {chosen && <DejaDepose chosen={chosen} early={early} filed={filed} />}
      </div>
      <button type="submit" disabled={pending || merging} className={buttonClass() + " mt-4 h-11"}>
        {pending ? "Enregistrement…" : "Enregistrer le document"}
      </button>
    </div>
  );
}
