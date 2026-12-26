"use client";
import { useState } from "react";
import { unzip } from "fflate";
import { FileArchive } from "lucide-react";
import { useRouter } from "next/navigation";
import { Alert, buttonClass } from "@/components/ui/primitives";
import {
  AUTRE_FORMAT,
  LIBRARY_PHOTO_MAX_BYTES,
  LIBRARY_PHOTO_TOO_HEAVY,
  autreFormatDImage,
  isLotImage,
  photoBatches,
} from "@/lib/services/purchasing/product-photo-lot-rules";
import { nomDansZip } from "@/lib/files/nom-zip";
import { estCoupureReseau } from "@/lib/web/coupure-reseau";
import { addLibraryPhotosAction } from "./actions";

const MIME: Record<string, string> = { webp: "image/webp", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" };
const mimeOf = (p: string) => MIME[p.split(".").pop()!.toLowerCase()] ?? "application/octet-stream";

/** Dépôt d'un ZIP dans la photothèque ALTAIR (v0.366) : ouvert dans le navigateur, envoyé par parties. */
export function LibraryUploader() {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{
    added: number;
    duplicates: { file: string; reason: string }[];
    failed: { file: string; reason: string }[];
  } | null>(null);
  const send = async (list: FileList | null) => {
    if (!list?.length) return;
    setError(null);
    setDone(null);
    setBusy("Lecture du ZIP…");
    const imgs: { path: string; bytes: Uint8Array }[] = [];
    const failed: { file: string; reason: string }[] = [];
    // Une image trop lourde n'est ni décompressée ni envoyée, mais elle est toujours citée dans le résultat.
    // Une photo d'iPhone (HEIC) était passée sous silence : elle est citée aussi, avec quoi faire (C14-121).
    const lightEnough = (path: string, size: number) => {
      if (!isLotImage(path)) {
        if (autreFormatDImage(path)) failed.push({ file: path, reason: AUTRE_FORMAT });
        return false;
      }
      if (size <= LIBRARY_PHOTO_MAX_BYTES) return true;
      failed.push({ file: path, reason: LIBRARY_PHOTO_TOO_HEAVY });
      return false;
    };
    try {
      for (const f of Array.from(list)) {
        const buf = new Uint8Array(await f.arrayBuffer());
        if (/\.zip$/i.test(f.name)) {
          const entries = await new Promise<Record<string, Uint8Array>>((ok, ko) =>
            unzip(buf, { filter: (e) => lightEnough(nomDansZip(e.name), e.originalSize) }, (err, r) =>
              err ? ko(err) : ok(r),
            ),
          );
          for (const [path, bytes] of Object.entries(entries)) imgs.push({ path: nomDansZip(path), bytes });
        } else if (lightEnough(f.name, buf.length)) imgs.push({ path: nomDansZip(f.name), bytes: buf });
      }
    } catch {
      setBusy(null);
      setError("Ce fichier ne s'ouvre pas : déposez un ZIP d'images WebP, JPEG ou PNG.");
      return;
    }
    if (!imgs.length && !failed.length) {
      setBusy(null);
      setError("Aucune image WebP, JPEG ou PNG dans ce fichier.");
      return;
    }
    imgs.sort((a, b) => a.path.localeCompare(b.path, "fr"));
    const batches = photoBatches(imgs);
    let added = 0;
    let coupure = false;
    const duplicates: { file: string; reason: string }[] = [];
    for (const [n, batch] of batches.entries()) {
      setBusy(`Ajout à la photothèque… envoi ${n + 1} sur ${batches.length} (${imgs.length} images)`);
      const fd = new FormData();
      for (const i of batch)
        fd.append(`img:${i.path}`, new File([i.bytes as BlobPart], i.path.split("/").pop()!, { type: mimeOf(i.path) }));
      const r = await addLibraryPhotosAction(fd).catch((err: unknown) => {
        coupure = estCoupureReseau(err);
        return {
          ok: false as const,
          message: "Serveur injoignable : relancez, les photos déjà ajoutées sont gardées.",
        };
      });
      if (!r.ok) {
        setError(r.message);
        break;
      }
      added += r.added.length;
      duplicates.push(...r.duplicates);
      failed.push(...r.failed);
    }
    setBusy(null);
    setDone({ added, duplicates, failed });
    // Sans réseau, actualiser remplaçait la page et ce résultat par l'écran d'erreur du navigateur (C14-194).
    if (!coupure) router.refresh();
  };
  return (
    <div className="space-y-3" data-library-uploader>
      <label className={buttonClass("primary", "sm") + " h-10 cursor-pointer"}>
        <FileArchive className="h-4 w-4" aria-hidden /> Ajouter un ZIP de photos
        <input
          type="file"
          accept=".zip,application/zip,image/webp,image/jpeg,image/png"
          multiple
          className="sr-only"
          disabled={!!busy}
          onChange={(e) => {
            void send(e.target.files);
            e.target.value = "";
          }}
          data-library-input
        />
      </label>
      <div aria-live="polite" className="space-y-2 empty:hidden">
        {busy && <Alert tone="info" title={busy} />}
        {error && <Alert tone="danger" title={error} />}
        {done && (
          <Alert
            tone={done.failed.length ? "warning" : "success"}
            title={
              done.added
                ? `${done.added} photo${done.added > 1 ? "s" : ""} ajoutée${done.added > 1 ? "s" : ""} : ${done.added > 1 ? "elles s'affichent" : "elle s'affiche"} déjà sur les produits de même nom de tous les comptes.`
                : "Aucune nouvelle photo ajoutée."
            }
          >
            {done.duplicates.length ? (
              <details data-library-doublons>
                <summary className="cursor-pointer py-1">
                  {done.duplicates.length} doublon{done.duplicates.length > 1 ? "s" : ""} non ajouté
                  {done.duplicates.length > 1 ? "s" : ""} : voir pourquoi
                </summary>
                <ul className="mt-1 list-disc pl-5">
                  {done.duplicates.slice(0, 50).map((d, i) => (
                    <li key={i} className="break-words">
                      {d.file.split("/").pop()} : {d.reason}
                    </li>
                  ))}
                  {done.duplicates.length > 50 && <li>et {done.duplicates.length - 50} autres.</li>}
                </ul>
              </details>
            ) : null}
            {done.failed.length ? (
              <ul className="mt-1 list-disc pl-5">
                {done.failed.slice(0, 20).map((f, i) => (
                  <li key={i}>
                    {f.file.split("/").pop()} : {f.reason}
                  </li>
                ))}
                {done.failed.length > 20 && <li>et {done.failed.length - 20} autres images non ajoutées.</li>}
              </ul>
            ) : null}
          </Alert>
        )}
      </div>
    </div>
  );
}
