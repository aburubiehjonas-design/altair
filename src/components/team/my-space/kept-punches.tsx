"use client";
import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { showToast } from "@/components/ui/toast";
import { useStored, writeStored } from "@/lib/react/use-stored";
import {
  ENVOYE,
  envoyerGardes,
  oublierAnciens,
  keptKey,
  pourSociete,
  readKept,
  readRefus,
  refusKey,
  surveillerEnvoi,
} from "@/lib/web/pointages-gardes";

/** Pointages gardés sur le téléphone, et ceux qu'ALTAIR a refusés. */
export function KeptNotice({ userId, orgId }: { userId: string; orgId: string }) {
  const kept = useStored(keptKey(userId)) ? readKept(userId) : [];
  const refused = useStored(refusKey(userId)) ? readRefus(userId) : [];
  const waiting = pourSociete(kept, orgId).length;
  const elsewhere = kept.length - waiting;
  const box = "rounded-tile border border-warning/25 bg-warning/8 px-4 py-3 text-sm text-warning";
  return (
    <>
      {waiting > 0 && (
        <p role="status" className={box} data-phone-kept={waiting}>
          {waiting > 1 ? `${waiting} pointages gardés` : "1 pointage gardé"} sur le téléphone : envoi au retour du
          réseau.
        </p>
      )}
      {elsewhere > 0 && (
        <p role="status" className={box} data-phone-kept-elsewhere={elsewhere}>
          {elsewhere > 1 ? `${elsewhere} pointages gardés` : "1 pointage gardé"} pour votre autre société : ouvrez-la
          pour l&apos;envoyer.
        </p>
      )}
      {refused.length > 0 && (
        <div
          role="alert"
          className="rounded-tile border border-danger/25 bg-danger/8 px-4 py-3 text-sm text-danger"
          data-phone-refused={refused.length}
        >
          <p className="font-semibold">
            {refused.length > 1
              ? `${refused.length} pointages gardés ont été refusés`
              : "Un pointage gardé a été refusé"}
          </p>
          <ul className="mt-1 space-y-1">
            {refused.map((x) => (
              <li key={x.id}>{x.text}</li>
            ))}
          </ul>
          <p className="mt-1">Prévenez votre responsable : il peut l&apos;ajouter à la main.</p>
          <button
            type="button"
            className="mt-2 min-h-11 font-semibold underline"
            onClick={() => writeStored(refusKey(userId), null)}
          >
            J&apos;ai compris
          </button>
        </div>
      )}
    </>
  );
}

/**
 * Pointages gardés envoyés depuis toutes les pages de Mon espace (appli Planning, tour 55) et des applis PLANNING et POINTEUSE (tour 56). Ils ne partaient que de l'écran
 * Pointer : un départ pointé sans réseau attendait que le salarié rouvre cet écran, souvent le lendemain.
 */
export function KeptPunches({ userId, orgId }: { userId: string; orgId: string }) {
  // L'écran Pointer envoie et affiche lui-même sa file.
  const path = usePathname();
  const here = path !== "/mon-planning/pointer" && path !== "/moi/pointer";
  useEffect(() => oublierAnciens(userId), [userId]);
  useEffect(() => {
    if (!here) return;
    return surveillerEnvoi(() => {
      void envoyerGardes(userId, orgId).then((r) => {
        if (r.envoyes) showToast(ENVOYE);
      });
    });
  }, [here, userId, orgId]);
  if (!here) return null;
  return (
    <div className="mb-4 grid gap-3 empty:hidden">
      <KeptNotice userId={userId} orgId={orgId} />
    </div>
  );
}
