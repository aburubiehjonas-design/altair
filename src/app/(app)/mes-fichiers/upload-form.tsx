"use client";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Upload } from "lucide-react";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import {
  FILE_ACCEPT,
  FILE_KINDS,
  MAX_FILE_BYTES,
  frSize,
  guessKind,
  isFileKind,
  type FileKind,
} from "@/lib/fichiers/rules";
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
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function sendOne(file: File, kind: FileKind, fileDate: string, label: string): Promise<string | null> {
    if (file.size > MAX_FILE_BYTES) return `${file.name} : ${frSize(file.size)}, ${frSize(MAX_FILE_BYTES)} au plus.`;
    const start = await startFileUploadAction({ size: file.size, fileName: file.name });
    if (!start.ok) return `${file.name} : ${start.message}`;
    for (let i = 0; i < start.chunks; i++) {
      if (start.chunks > 1) setStep(`${label} ${Math.round((i / start.chunks) * 100)} %`);
      const part = new FormData();
      part.set("uploadId", start.uploadId);
      part.set("index", String(i));
      part.set("chunk", file.slice(i * start.chunkBytes, Math.min(file.size, (i + 1) * start.chunkBytes)), "part");
      const r = await putFileChunkAction(part);
      if (!r.ok) return `${file.name} : ${r.message}`;
    }
    const r = await finishFileUploadAction({ uploadId: start.uploadId, establishmentId, kind, title: "", fileDate });
    return r.ok ? null : `${file.name} : ${r.message}`;
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (step) return;
    const formEl = e.currentTarget;
    const form = new FormData(formEl);
    const chosen = form.getAll("files").filter((f): f is File => f instanceof File && !!f.name);
    const files = chosen.filter((f) => f.size > 0);
    const empty = chosen.filter((f) => !f.size).map((f) => `${f.name} : fichier vide, choisissez-en un autre.`);
    const choice = String(form.get("kind") ?? "");
    const fileDate = String(form.get("fileDate") ?? "");
    setError(null);
    setDone(null);
    if (!files.length) {
      setError(empty.join(" ") || "Choisissez un ou plusieurs fichiers.");
      return;
    }
    const errors: string[] = [...empty];
    let ok = 0;
    let place = "";
    // Fichiers pas encore envoyés : ils restent choisis, pour reprendre sans renvoyer ceux qui sont déjà arrivés.
    const left = new Set(files);
    let interrupted = false;
    try {
      for (const [n, file] of files.entries()) {
        const label = files.length > 1 ? `Envoi ${n + 1} / ${files.length}…` : "Envoi…";
        setStep(label);
        const kind = isFileKind(choice) ? choice : guessKind(file.name, "autre");
        const err = await sendOne(file, kind, fileDate, label);
        left.delete(file);
        if (err) errors.push(err);
        else {
          ok++;
          place = FILE_KINDS.find((k) => k.code === kind)!.label;
        }
      }
    } catch {
      interrupted = true;
      errors.push(
        left.size > 1
          ? `Envoi interrompu : ${left.size} fichiers restent choisis. Vérifiez votre connexion, puis touchez « Ranger ».`
          : `Envoi interrompu : « ${[...left][0]!.name} » reste choisi. Vérifiez votre connexion, puis touchez « Ranger ».`,
      );
      keepChosen(formEl, [...left]);
    } finally {
      setStep(null);
    }
    if (ok) {
      setDone(ok > 1 ? `${ok} fichiers rangés.` : `Fichier rangé dans « ${place} ».`);
      // Sans réseau, rafraîchir quittait la page (écran d'erreur du téléphone) et perdait les fichiers restants.
      if (!interrupted) {
        formEl.reset();
        router.refresh();
      }
    }
    if (errors.length) setError(errors.join(" · "));
  }

  return (
    <form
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
          {done && <Alert tone="success" title={done} />}
          {error && <Alert tone="danger" title={error} />}
        </div>
      </div>
    </form>
  );
}
