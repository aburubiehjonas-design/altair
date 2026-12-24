"use client";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { Img } from "@/components/ui/img";
import { useActionState, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { FormState } from "@/components/ui/action-form";
import { shrinkPhoto } from "@/lib/web/shrink-photo";
import { confirmSubmit } from "@/components/ui/confirm-dialog";

type Doc = { id: string; mime: string; name: string | null };
const idle: FormState = { status: "idle", message: null };

/** Fichiers prêts à l'envoi : photos réduites dans le navigateur, PDF tels quels. */
async function prepare(f: File): Promise<{ blob: Blob; name: string }> {
  if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) return { blob: f, name: f.name };
  return { blob: await shrinkPhoto(f), name: f.name.replace(/\.\w+$/, "") + ".jpg" };
}

/**
 * Documents d'un contrat ou d'un passage nuisibles (v0.249) : voir, retirer (masqué, gardé en base), en ajouter autant que voulu.
 * Chaque fichier part dans sa propre requête : la limite d'envoi du serveur (5 Mo) s'applique fichier par fichier.
 */
export function DocStrip({
  kind,
  targetId,
  docs,
  canEdit,
  addLabel,
  label,
  hrefBase,
  addAction,
  removeAction,
}: {
  kind: string;
  targetId: string;
  docs: Doc[];
  canEdit: boolean;
  addLabel: string;
  label: string;
  /** Adresse qui sert un document : `${hrefBase}/${id}`. */
  hrefBase: string;
  addAction: (p: FormState, f: FormData) => Promise<FormState>;
  removeAction: (p: FormState, f: FormData) => Promise<FormState>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [r, remove, removing] = useActionState(removeAction, idle);
  const input = useRef<HTMLInputElement>(null);
  const send = async (files: FileList | null) => {
    const list = Array.from(files ?? []);
    if (!list.length) return;
    setBusy(true);
    setError(null);
    const envoyer = sansCoupure(addAction);
    for (const f of list) {
      const { blob, name } = await prepare(f);
      const fd = new FormData();
      fd.set("kind", kind);
      fd.set("targetId", targetId);
      fd.append("doc", blob, name);
      const res = await envoyer(idle, fd);
      if (res.status === "error") {
        setError(res.message?.startsWith(`« ${name} »`) ? res.message : `${f.name} : ${res.message}`);
        break;
      }
    }
    if (input.current) input.current.value = "";
    setBusy(false);
    router.refresh();
  };
  return (
    <div className="mt-2" data-docs={kind}>
      <ul className="flex flex-wrap items-center gap-2">
        {/* C01-054 : la croix est à côté du document ; posée dessus, elle le recouvrait au doigt. */}
        {docs.map((d, i) => (
          <li key={d.id} className="flex items-center rounded-btn border border-border bg-surface">
            <a href={`${hrefBase}/${d.id}`} target="_blank" rel="noopener noreferrer" title={d.name ?? undefined}>
              {d.mime === "application/pdf" ? (
                <span className="grid h-14 w-14 place-items-center rounded-btn bg-surface-2 text-xs font-semibold text-danger">
                  PDF
                </span>
              ) : (
                <Img
                  src={`${hrefBase}/${d.id}`}
                  alt={`${label} ${i + 1}`}
                  loading="lazy"
                  className="h-14 w-14 rounded-btn object-cover"
                />
              )}
            </a>
            {canEdit && (
              <form
                action={remove}
                onSubmit={(e) =>
                  confirmSubmit(e, "Retirer ce document ? Il ne s'affichera plus mais reste gardé dans l'historique.")
                }
              >
                <input type="hidden" name="id" value={d.id} />
                <button
                  type="submit"
                  disabled={removing}
                  aria-label={`Retirer ${label.toLowerCase()} ${i + 1}`}
                  className="grid h-11 w-11 place-items-center rounded-btn text-lg leading-none text-muted hover:text-danger disabled:opacity-50"
                >
                  ×
                </button>
              </form>
            )}
          </li>
        ))}
        {canEdit && (
          <li>
            <input
              ref={input}
              id={`doc-${kind}-${targetId}`}
              type="file"
              accept="image/*,application/pdf"
              multiple
              className="sr-only"
              onChange={(e) => void send(e.target.files)}
            />
            <label
              htmlFor={`doc-${kind}-${targetId}`}
              className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-btn border border-dashed border-accent/50 bg-accent-soft px-3 text-sm font-semibold text-accent touch-manipulation"
            >
              <span className="text-xl leading-none" aria-hidden>
                ＋
              </span>
              {busy ? "Envoi…" : addLabel}
            </label>
          </li>
        )}
      </ul>
      {(error || r.status === "error") && (
        <p role="alert" className="mt-1 text-xs text-danger">
          {error ?? r.message}
        </p>
      )}
    </div>
  );
}
