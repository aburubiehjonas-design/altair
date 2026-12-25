"use client";
import { estCoupureReseau, selonPanne } from "@/lib/web/coupure-reseau";
import { formulaireRefuse } from "@/lib/web/poids-envoi";
import { PHOTO_COUPEE, photoCoupee } from "@/lib/images/photo-coupee";
import { useRouter } from "next/navigation";
import { useState, type ChangeEvent } from "react";
import { retouchePhoto } from "@/lib/web/retouche-photo";
import { isCameraPhoto, shrinkPhoto } from "@/lib/web/shrink-photo";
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
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [retouch, setRetouch] = useState(true);
  async function send(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setMsg(null);
    const errors: string[] = [];
    const added: string[] = [];
    const list = [...files];
    let cut = false;
    for (const [i, file] of list.entries()) {
      setMsg({ tone: "ok", text: `Envoi ${i + 1} sur ${list.length}…` });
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
      try {
        const r = await uploadGooglePhotoAction(f);
        if (r.ok) added.push(r.id);
        else errors.push(`${file.name} : ${r.message}`);
      } catch (e) {
        if (estCoupureReseau(e)) {
          // Inutile d'essayer les suivantes une à une : on dit combien il en reste à reprendre.
          cut = true;
          const left = list.length - i;
          errors.push(
            selonPanne(
              e,
              `Pas de connexion : ${left} photo${left > 1 ? "s" : ""} non envoyée${left > 1 ? "s" : ""}. Vérifiez le réseau, puis réessayez.`,
            ),
          );
          break;
        }
        errors.push(`${file.name} : envoi interrompu.`);
      }
    }
    const ok = added.length;
    setBusy(false);
    if (ok) onAdded?.(added);
    setMsg(
      errors.length
        ? {
            tone: "err",
            text: `${ok} photo${ok > 1 ? "s" : ""} ajoutée${ok > 1 ? "s" : ""}. ${errors.slice(0, 3).join(" · ")}`,
          }
        : { tone: "ok", text: `${ok} photo${ok > 1 ? "s" : ""} ajoutée${ok > 1 ? "s" : ""}.` },
    );
    // Sans réseau, rafraîchir quittait la page (écran d'erreur du téléphone) et perdait la publication en cours.
    if (ok && !cut) router.refresh();
  }
  const button = (main: boolean) =>
    `h-11 cursor-pointer items-center rounded-btn px-4 text-sm font-semibold focus-within:ring-2 focus-within:ring-accent focus-within:ring-offset-2 lg:h-10 ${main ? "bg-accent text-white shadow-accent hover:bg-accent-strong" : "border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2"} ${busy ? "pointer-events-none opacity-50" : ""}`;
  const input = {
    type: "file",
    accept: "image/jpeg,image/png,image/webp",
    className: "sr-only",
    disabled: busy,
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      void send(e.target.files);
      e.target.value = "";
    },
  } as const;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {/* Android : le sélecteur de fichiers de l'appli ne propose pas l'appareil photo, d'où un bouton à part. */}
        <label className={`${button(!secondary)} hidden pointer-coarse:inline-flex`} data-take-photo>
          Prendre une photo
          <input {...input} capture="environment" />
        </label>
        <label className={`${button(false)} inline-flex`}>
          {busy ? "Envoi en cours…" : "Ajouter des photos"}
          <input {...input} multiple />
        </label>
      </div>
      <label className="flex min-h-11 items-center gap-2 text-sm lg:min-h-0">
        <input type="checkbox" checked={retouch} onChange={(e) => setRetouch(e.target.checked)} data-google-retouch />{" "}
        Retouche auto (lumière, couleurs, netteté)
      </label>
      <p className="text-xs text-muted">
        JPEG, PNG ou WebP. Une grande photo est réduite toute seule avant l&apos;envoi. Vous pouvez en choisir plusieurs
        d&apos;un coup.
      </p>
      {msg && (
        <p role="status" className={`text-sm ${msg.tone === "err" ? "text-danger" : "text-muted"}`}>
          {msg.text}
        </p>
      )}
    </div>
  );
}
