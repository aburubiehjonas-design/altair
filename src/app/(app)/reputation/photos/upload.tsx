"use client";
import { formulaireRefuse } from "@/lib/web/poids-envoi";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { retouchePhoto } from "@/lib/web/retouche-photo";
import { isCameraPhoto, shrinkPhoto } from "@/lib/web/shrink-photo";
import { uploadGooglePhotoAction } from "./actions";

/** Envoi de plusieurs photos d'un coup : une à une (5 Mo au plus chacune), avec l'avancement ; retouche naturelle automatique (v0.405), décochable. */
export function GooglePhotoUpload({ establishmentId }: { establishmentId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [retouch, setRetouch] = useState(true);
  async function send(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setMsg(null);
    const errors: string[] = [];
    let ok = 0;
    const list = [...files];
    for (const [i, file] of list.entries()) {
      setMsg({ tone: "ok", text: `Envoi ${i + 1} sur ${list.length}…` });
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
        if (r.ok) ok++;
        else errors.push(`${file.name} : ${r.message}`);
      } catch {
        errors.push(`${file.name} : envoi interrompu.`);
      }
    }
    setBusy(false);
    setMsg(
      errors.length
        ? {
            tone: "err",
            text: `${ok} photo${ok > 1 ? "s" : ""} ajoutée${ok > 1 ? "s" : ""}. ${errors.slice(0, 3).join(" · ")}`,
          }
        : { tone: "ok", text: `${ok} photo${ok > 1 ? "s" : ""} ajoutée${ok > 1 ? "s" : ""}.` },
    );
    router.refresh();
  }
  return (
    <div className="space-y-2">
      <label
        className={`inline-flex h-11 cursor-pointer items-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong lg:h-10 ${busy ? "pointer-events-none opacity-50" : ""}`}
      >
        {busy ? "Envoi en cours…" : "Ajouter des photos"}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          className="sr-only"
          disabled={busy}
          onChange={(e) => {
            void send(e.target.files);
            e.target.value = "";
          }}
        />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={retouch} onChange={(e) => setRetouch(e.target.checked)} data-google-retouch />{" "}
        Retouche auto (lumière, couleurs, netteté)
      </label>
      <p className="text-xs text-muted">
        JPEG, PNG ou WebP, 5 Mo au plus chacune. Vous pouvez en choisir plusieurs d&apos;un coup.
      </p>
      {msg && (
        <p role="status" className={`text-sm ${msg.tone === "err" ? "text-danger" : "text-muted"}`}>
          {msg.text}
        </p>
      )}
    </div>
  );
}
