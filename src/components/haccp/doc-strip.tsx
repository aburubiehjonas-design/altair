"use client";
import { sansCoupure, estMessageCoupure } from "@/lib/web/coupure-reseau";
import { Img } from "@/components/ui/img";
import { useActionState, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AppareilPhoto } from "@/components/ui/appareil-photo";
import type { FormState } from "@/components/ui/action-form";
import { preparerPhotos } from "@/lib/web/shrink-photo";
import { pluriel } from "@/lib/format/pluriel";
import { confirmSubmit } from "@/components/ui/confirm-dialog";

type Doc = { id: string; mime: string; name: string | null };
const idle: FormState = { status: "idle", message: null };

/** Fichier prêt à l'envoi : photo réduite dans le navigateur, PDF tel quel ; un message si la photo est illisible. */
async function prepare(f: File): Promise<{ blob: Blob; name: string } | string> {
  if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) return { blob: f, name: f.name };
  let pret: Blob | null = null;
  const probleme = await preparerPhotos([f], { prete: (blob) => void (pret = blob) });
  return pret ? { blob: pret, name: f.name.replace(/\.\w+$/, "") + ".jpg" } : (probleme ?? "Photo illisible.");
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
  const [r, remove, removing] = useActionState(sansCoupure(removeAction), idle);
  const input = useRef<HTMLInputElement>(null);
  const send = async (files: FileList | null) => {
    const list = Array.from(files ?? []);
    if (!list.length) return;
    setBusy(true);
    setError(null);
    const envoyer = sansCoupure(addAction, { uneFois: true });
    const illisibles: string[] = [];
    let coupure = false;
    for (const [i, f] of list.entries()) {
      const pret = await prepare(f);
      // Une photo illisible n'empêche plus l'envoi des autres fichiers.
      if (typeof pret === "string") {
        illisibles.push(pret);
        setError(illisibles.join(" "));
        continue;
      }
      const { blob, name } = pret;
      const fd = new FormData();
      fd.set("kind", kind);
      fd.set("targetId", targetId);
      fd.append("doc", blob, name);
      const res = await envoyer(idle, fd);
      if (res.status === "error") {
        coupure = estMessageCoupure(res.message);
        const reste = list.length - i - 1;
        setError(
          [
            ...illisibles,
            res.message?.startsWith(`« ${name} »`) ? res.message : `${f.name} : ${res.message}`,
            reste ? `${pluriel(reste, "autre fichier")} pas encore envoyé${reste > 1 ? "s" : ""}.` : "",
          ]
            .filter(Boolean)
            .join(" "),
        );
        break;
      }
    }
    if (input.current) input.current.value = "";
    setBusy(false);
    // Sans réseau, actualiser remplaçait la page par l'écran d'erreur du navigateur, travail en cours perdu (C14-194).
    if (!coupure) router.refresh();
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
                  src={`${hrefBase}/${d.id}?taille=miniature`}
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
        {canEdit && (
          <li className="empty:hidden [&>label]:mt-0 [&>label]:h-11">
            <AppareilPhoto pour={input} disabled={busy} />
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
