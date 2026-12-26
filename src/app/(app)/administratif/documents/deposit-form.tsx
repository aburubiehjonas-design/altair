"use client";
import { Alert } from "@/components/ui/primitives";
import { useDepot, type DepotProps } from "./depot-etat";
import { PhotosChoisies, ZoneFichier } from "./depot-fichier";
import { VerifierDepot } from "./depot-verifier";

/** Dépôt : glisser un PDF ou prendre une photo ; ALTAIR propose le nom et les dates, la personne confirme. */
export function DepositForm({ establishmentId, families, initial }: DepotProps) {
  const d = useDepot({ families, initial });
  const { live, file, several, merging, reading, sansAttendre, s, action } = d;

  return (
    <form id="deposer" action={action} className="mb-5 scroll-mt-24" data-deposit>
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <ZoneFichier d={d} />
      {several.length > 0 && <PhotosChoisies d={d} />}
      {(reading || merging) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3">
          <p role="status" className="text-sm text-muted">
            {merging ? "Les photos sont réunies en un seul document…" : "Lecture du document…"}
          </p>
          {file && !merging && (
            <button
              type="button"
              className="min-h-11 text-sm font-semibold text-accent hover:underline"
              onClick={sansAttendre}
            >
              Remplir sans attendre
            </button>
          )}
        </div>
      )}
      {file && !reading && <VerifierDepot d={d} families={families} />}
      <div ref={live} aria-live="polite" className="mt-2">
        {s.message && !(file && s.status === "success") && (
          <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />
        )}
      </div>
    </form>
  );
}
