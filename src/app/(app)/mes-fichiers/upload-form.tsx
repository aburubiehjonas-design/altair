"use client";
import { useEffect, useRef, useSyncExternalStore, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Upload } from "lucide-react";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import { avecReprises, estCoupureReseau, fichierChange, serveurMuet } from "@/lib/web/coupure-reseau";
import {
  ENVOI_EXPIRE,
  FILE_ACCEPT,
  FILE_KINDS,
  MAX_FILE_BYTES,
  frSize,
  guessKind,
  isFileKind,
  type FileKind,
} from "@/lib/fichiers/rules";
import { compteOuvert } from "@/lib/web/compte-ouvert";
import { cleEnvoi, exigerMemeCompte } from "@/lib/web/envoi-par-compte";
import {
  ecouterFichiers,
  etatFichiers,
  etatFichiersServeur,
  noterFichiers,
  quitterFichiers,
} from "@/lib/web/envoi-fichiers";
import { finishFileUploadAction, putFileChunkAction, startFileUploadAction } from "./actions";

/** Laisse dans le champ les seuls fichiers donnés. */
function keepChosen(form: HTMLFormElement, files: File[]) {
  const field = form.elements.namedItem("files");
  if (!(field instanceof HTMLInputElement)) return;
  const dt = new DataTransfer();
  for (const f of files) dt.items.add(f);
  field.files = dt.files;
}

/**
 * Dépôt d'un ou plusieurs fichiers finis (PDF ou image). Chaque fichier part en morceaux de 3 Mo pour passer les limites
 * d'envoi du site (25 Mo au plus). Le nom du fichier sert de titre (modifiable ensuite) ; « Deviner » range d'après le nom.
 */
export function UploadForm({
  establishmentId,
  defaultKind,
}: {
  establishmentId: string;
  defaultKind: FileKind | null;
}) {
  const router = useRouter();
  const zone = useRef<HTMLFormElement>(null);
  // Gardé hors de l'écran : l'envoi continue si l'on change d'onglet, et le résultat attend au retour.
  const { step, done, error, left } = useSyncExternalStore(
    ecouterFichiers,
    () => etatFichiers(cleEnvoi(establishmentId)),
    etatFichiersServeur,
  );

  useEffect(() => {
    const cle = cleEnvoi(establishmentId);
    return () => quitterFichiers(cle);
  }, [establishmentId]);
  useEffect(() => {
    if (left.length && zone.current) keepChosen(zone.current, left);
  }, [left]);

  async function sendOne(...envoi: Parameters<typeof sendParts>): Promise<string | null> {
    const [file] = envoi;
    if (file.size > MAX_FILE_BYTES) return `${file.name} : ${frSize(file.size)}, ${frSize(MAX_FILE_BYTES)} au plus.`;
    const err = await sendParts(...envoi);
    // Morceaux perdus par un redémarrage d'ALTAIR : un nouveau départ, sans rien demander. Pas de doublon côté serveur.
    return err?.endsWith(ENVOI_EXPIRE) ? sendParts(...envoi) : err;
  }

  async function sendParts(
    file: File,
    kind: FileKind,
    fileDate: string,
    compte: string | null,
    setPercent: (percent: number) => void,
  ): Promise<string | null> {
    exigerMemeCompte(compte);
    const start = await startFileUploadAction({ size: file.size, fileName: file.name });
    if (!start.ok) return `${file.name} : ${start.message}`;
    for (let i = 0; i < start.chunks; i++) {
      if (start.chunks > 1) setPercent(Math.round((i / start.chunks) * 100));
      const part = new FormData();
      part.set("uploadId", start.uploadId);
      part.set("index", String(i));
      part.set("chunk", file.slice(i * start.chunkBytes, Math.min(file.size, (i + 1) * start.chunkBytes)), "part");
      const r = await avecReprises(async () => {
        exigerMemeCompte(compte);
        return putFileChunkAction(part);
      });
      if (!r.ok) return `${file.name} : ${r.message}`;
    }
    exigerMemeCompte(compte);
    const r = await finishFileUploadAction({ uploadId: start.uploadId, establishmentId, kind, title: "", fileDate });
    return r.ok ? null : `${file.name} : ${r.message}`;
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const compte = compteOuvert();
    const cle = cleEnvoi(establishmentId, compte);
    if (etatFichiers(cle).step) return;
    const formEl = e.currentTarget;
    const form = new FormData(formEl);
    const chosen = form.getAll("files").filter((f): f is File => f instanceof File && !!f.name);
    const files = chosen.filter((f) => f.size > 0);
    const empty = chosen.filter((f) => !f.size).map((f) => `${f.name} : fichier vide, choisissez-en un autre.`);
    const choice = String(form.get("kind") ?? "");
    const fileDate = String(form.get("fileDate") ?? "");
    if (!files.length) {
      noterFichiers(cle, { error: empty.join(" ") || "Choisissez un ou plusieurs fichiers." });
      return;
    }
    const errors: string[] = [...empty];
    let ok = 0;
    let place = "";
    // Fichiers pas encore envoyés : ils restent choisis, pour reprendre sans renvoyer ceux qui sont déjà arrivés.
    const rest = new Set(files);
    let interrupted = false;
    try {
      for (const [n, file] of files.entries()) {
        const label = files.length > 1 ? `Envoi ${n + 1} / ${files.length}…` : "Envoi…";
        noterFichiers(cle, { step: label });
        const kind = isFileKind(choice) ? choice : guessKind(file.name, "autre");
        const err = await sendOne(file, kind, fileDate, compte, (p) => noterFichiers(cle, { step: `${label} ${p} %` }));
        rest.delete(file);
        if (err) errors.push(err);
        else {
          ok++;
          place = FILE_KINDS.find((k) => k.code === kind)!.label;
        }
      }
    } catch (e) {
      if (!estCoupureReseau(e)) console.error("[mes-fichiers]", e);
      const conseil = serveurMuet(e) ? "Attendez une minute" : "Vérifiez votre connexion";
      interrupted = true;
      const change = estCoupureReseau(e) ? await fichierChange(rest) : null;
      errors.push(
        change
          ? change
          : rest.size > 1
            ? `Envoi interrompu : ${rest.size} fichiers restent choisis. ${conseil}, puis touchez « Ranger ».`
            : `Envoi interrompu : « ${[...rest][0]!.name} » reste choisi. ${conseil}, puis touchez « Ranger ».`,
      );
    }
    noterFichiers(cle, {
      done: !ok ? null : ok > 1 ? `${ok} fichiers rangés.` : `Fichier rangé dans « ${place} ».`,
      error: errors.join(" · ") || null,
      left: interrupted ? [...rest] : [],
    });
    // Sans réseau, rafraîchir quittait la page (écran d'erreur du téléphone) et perdait les fichiers restants.
    if (ok && !interrupted) {
      formEl.reset();
      router.refresh();
    }
  }

  return (
    <form
      ref={zone}
      onSubmit={submit}
      className="grid grid-cols-1 items-end gap-3 sm:grid-cols-4"
      data-files-upload
      data-gros-fichiers
    >
      <div className="sm:col-span-2">
        <Label htmlFor="mf-files">PDF ou image (25 Mo au plus)</Label>
        <input
          id="mf-files"
          name="files"
          type="file"
          accept={FILE_ACCEPT}
          multiple
          required
          className="block w-full rounded-btn border border-border bg-surface px-3 py-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-surface-2 file:px-3 file:py-1 file:text-sm file:font-semibold"
        />
      </div>
      <div>
        <Label htmlFor="mf-kind">Rangement</Label>
        <Select id="mf-kind" name="kind" defaultValue={defaultKind ?? ""}>
          <option value="">Deviner d&apos;après le nom</option>
          {FILE_KINDS.map((k) => (
            <option key={k.code} value={k.code}>
              {k.label}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor="mf-date">Date (facultatif)</Label>
        <Input id="mf-date" name="fileDate" type="date" />
      </div>
      <div className="sm:col-span-4">
        <button
          type="submit"
          disabled={!!step}
          className="inline-flex h-11 items-center justify-center gap-1.5 rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50 lg:h-10"
        >
          <Upload className="h-4 w-4" aria-hidden />
          {step ?? "Ranger"}
        </button>
        <div aria-live="polite" className="mt-3 space-y-2">
          {step && <p className="text-sm text-muted">Vous pouvez changer d&apos;écran, sans fermer l&apos;appli.</p>}
          {done && <Alert tone="success" title={done} />}
          {error && <Alert tone="danger" title={error} />}
        </div>
      </div>
    </form>
  );
}
