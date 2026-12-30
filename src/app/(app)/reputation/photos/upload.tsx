"use client";
import { compteOuvert } from "@/lib/web/compte-ouvert";
import { autreCompteOuvert, cleEnvoi } from "@/lib/web/envoi-par-compte";
import { estCoupureReseau, selonPanne } from "@/lib/web/coupure-reseau";
import { formulaireRefuse } from "@/lib/web/poids-envoi";
import { PHOTO_COUPEE, photoCoupee } from "@/lib/images/photo-coupee";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore, type ChangeEvent } from "react";
import { retouchePhoto } from "@/lib/web/retouche-photo";
import { isCameraPhoto, shrinkPhoto } from "@/lib/web/shrink-photo";
import {
  ecouterFichiers,
  etatFichiers,
  etatFichiersServeur,
  noterFichiers,
  quitterFichiers,
} from "@/lib/web/envoi-fichiers";
import { uploadGooglePhotoAction } from "./actions";

/** Envoi de plusieurs photos d'un coup : une à une (5 Mo au plus chacune), avec l'avancement ; retouche naturelle automatique (v0.405), décochable. */
export function GooglePhotoUpload({
  establishmentId,
  secondary = false,
  onAdded,
}: {
  establishmentId: string;
  /** Bouton discret : l'écran a déjà une action principale (Programmer). */
  secondary?: boolean;
  /** Identifiants des photos ajoutées, dans l'ordre d'envoi. */
  onAdded?: (ids: string[]) => void;
}) {
  const router = useRouter();
  // Gardé hors de l'écran, comme Mes fichiers : l'envoi continue si l'on change d'onglet, et le résultat attend au retour.
  // Rangé par compte : sur un téléphone partagé, les photos d'une personne ne partent pas au nom de la suivante (tour 50).
  const lieu = `photos:${establishmentId}`;
  const { step, done, error, left } = useSyncExternalStore(
    ecouterFichiers,
    () => etatFichiers(cleEnvoi(lieu)),
    etatFichiersServeur,
  );
  const busy = step !== null;
  useEffect(() => {
    const envoi = cleEnvoi(lieu);
    return () => quitterFichiers(envoi);
  }, [lieu]);
  const [retouch, setRetouch] = useState(true);
  async function send(files: readonly File[]) {
    const compte = compteOuvert();
    const envoi = cleEnvoi(lieu, compte);
    if (!files.length || etatFichiers(envoi).step !== null) return;
    const errors: string[] = [];
    const added: string[] = [];
    const list = [...files];
    let rest: File[] = [];
    for (const [i, file] of list.entries()) {
      noterFichiers(envoi, { step: `Envoi ${i + 1} sur ${list.length}…` });
      // Avant la retouche : le navigateur réenregistre une photo coupée comme une image normale, le bas en gris.
      if (photoCoupee(new Uint8Array(await file.arrayBuffer().catch(() => new ArrayBuffer(0))))) {
        errors.push(`${file.name} : ${PHOTO_COUPEE}`);
        continue;
      }
      const f = new FormData();
      if (retouch) f.set("photo", await retouchePhoto(file));
      // Sans retouche non plus, la position GPS de la photo ne part pas (elle est destinée à être publiée).
      else if (isCameraPhoto(file)) f.set("photo", await shrinkPhoto(file, { maxSide: 3000, quality: 0.9 }), file.name);
      else f.set("photo", file);
      f.set("establishmentId", establishmentId);
      const refus = formulaireRefuse(f);
      if (refus) {
        errors.push(refus);
        continue;
      }
      if (autreCompteOuvert(compte)) {
        rest = list.slice(i);
        errors.push("Envoi arrêté : un autre compte est ouvert.");
        break;
      }
      try {
        const r = await uploadGooglePhotoAction(f);
        if (r.ok) added.push(r.id);
        else errors.push(`${file.name} : ${r.message}`);
      } catch (e) {
        if (estCoupureReseau(e)) {
          // Inutile d'essayer les suivantes une à une. Elles sont gardées : une photo prise depuis l'appli n'existe nulle part ailleurs.
          rest = list.slice(i);
          const n = rest.length;
          errors.push(
            selonPanne(
              e,
              `Pas de connexion : ${n} photo${n > 1 ? "s" : ""} non envoyée${n > 1 ? "s" : ""}. Vérifiez le réseau, puis réessayez.`,
            ),
          );
          break;
        }
        errors.push(`${file.name} : envoi interrompu.`);
      }
    }
    const ok = added.length;
    if (ok) onAdded?.(added);
    // Au-delà de trois, les autres refus étaient tus : la personne croyait toutes ses photos ajoutées (C04-475).
    const more = errors.length - 3;
    const refused = [
      ...errors.slice(0, 3),
      ...(more > 0
        ? [`${more} autre${more > 1 ? "s" : ""} photo${more > 1 ? "s" : ""} non ajoutée${more > 1 ? "s" : ""}.`]
        : []),
    ].join(" · ");
    const total = `${ok} photo${ok > 1 ? "s" : ""} ajoutée${ok > 1 ? "s" : ""}.`;
    noterFichiers(envoi, errors.length ? { error: `${total} ${refused}`, left: rest } : { done: total });
    // Sans réseau, rafraîchir quittait la page (écran d'erreur du téléphone) et perdait la publication en cours.
    if (ok && !rest.length) router.refresh();
  }
  const button = (main: boolean) =>
    `h-11 cursor-pointer items-center rounded-btn px-4 text-sm font-semibold focus-within:ring-2 focus-within:ring-accent focus-within:ring-offset-2 lg:h-10 ${main ? "bg-accent text-white shadow-accent hover:bg-accent-strong" : "border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2"} ${busy ? "pointer-events-none opacity-50" : ""}`;
  const input = {
    type: "file",
    accept: "image/jpeg,image/png,image/webp",
    className: "sr-only",
    disabled: busy,
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      void send([...(e.target.files ?? [])]);
      e.target.value = "";
    },
  } as const;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {/* Android : le sélecteur de fichiers de l'appli ne propose pas l'appareil photo, d'où un bouton à part. */}
        <label className={`${button(!secondary)} hidden pointer-coarse:inline-flex`} data-take-photo>
          Prendre une photo
          <input {...input} accept="image/*" capture="environment" />
        </label>
        <label className={`${button(false)} inline-flex`}>
          {busy ? "Envoi en cours…" : "Ajouter des photos"}
          <input {...input} multiple />
        </label>
      </div>
      {/* Juste sous les boutons : plus bas, « Renvoyer » passait sous la barre d'onglets du téléphone. */}
      {(step ?? done ?? error) !== null && (
        <p role="status" className={`text-sm ${error ? "text-danger" : "text-muted"}`}>
          {step ? `${step} Vous pouvez changer d'écran, sans fermer l'appli.` : (error ?? done)}
        </p>
      )}
      {left.length > 0 && (
        <button
          type="button"
          onClick={() => void send(left)}
          className={`${button(true)} inline-flex`}
          data-photo-resume
        >
          {left.length > 1 ? `Renvoyer les ${left.length} photos` : "Renvoyer la photo"}
        </button>
      )}
      <label className="flex min-h-11 items-center gap-2 text-sm lg:min-h-0">
        <input type="checkbox" checked={retouch} onChange={(e) => setRetouch(e.target.checked)} data-google-retouch />{" "}
        Retouche auto (lumière, couleurs, netteté)
      </label>
      <p className="text-xs text-muted">
        JPEG, PNG ou WebP. Une grande photo est réduite toute seule avant l&apos;envoi. Vous pouvez en choisir plusieurs
        d&apos;un coup.
      </p>
    </div>
  );
}
