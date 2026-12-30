"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { AuditEntryDetail } from "@/lib/services/compliance/audit-journal";
import { askConfirm } from "@/components/ui/confirm-dialog";
import { buttonClass } from "@/components/ui/button-class";
import { showToast } from "@/components/ui/toast";
import { envoiSansCoupure, GESTE_COUPURE } from "@/lib/web/coupure-reseau";
import { remettreAction } from "./actions";

type Detail = AuditEntryDetail & { retour: boolean };

function Json({ v }: { v: unknown }) {
  if (v === null || v === undefined) return <span className="text-muted">—</span>;
  return (
    <pre
      tabIndex={0}
      role="group"
      aria-label="Détail technique"
      className="max-h-48 max-w-md overflow-auto whitespace-pre-wrap break-all rounded-lg bg-surface-2/70 p-2 text-xs leading-snug"
    >
      {JSON.stringify(v, null, 1)}
    </pre>
  );
}

/** Ce qui a changé, en mots : l'ancienne valeur puis la nouvelle (C07-276), et le bouton qui remet l'ancienne (C07-277). */
function Changements({ id, d }: { id: string; d: Detail }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  if (!d.changes.length) return null;
  const remettre = async () => {
    // « masqué » : le journal ne garde pas cette valeur (adresse), elle reste à ressaisir.
    const quoi = d.changes.filter((c) => c.avant !== "masqué" && c.apres !== "masqué");
    const dit = quoi.slice(0, 3).map((c) => `${c.label} : ${c.avant}`);
    if (quoi.length > 3) dit.push(`et ${quoi.length - 3} de plus`);
    const ok = await askConfirm({
      title: "Remettre l'ancienne valeur ?",
      message: `${dit.join(" ; ").replace(/^./, (l) => l.toUpperCase())}. Le reste du réglage ne change pas.`,
      confirmLabel: "Remettre",
      danger: false,
    });
    if (!ok) return;
    start(async () => {
      const r = await envoiSansCoupure(remettreAction(id), { status: "error" as const, message: GESTE_COUPURE });
      showToast(r.message, r.status === "error" ? "erreur" : "ok");
      if (r.status === "success") router.refresh();
    });
  };
  return (
    <div className="mt-2 text-meta" data-audit-changes>
      <ul className="divide-y divide-border">
        {d.changes.map((c) => (
          <li key={c.cle} className="py-2">
            <p className="font-semibold text-fg first-letter:uppercase">{c.label}</p>
            <p className="break-words text-muted">
              Avant : <span className="text-fg">{c.avant}</span>
            </p>
            <p className="break-words text-muted">
              Après : <span className="text-fg">{c.apres}</span>
            </p>
          </li>
        ))}
      </ul>
      {d.retour && (
        <button
          type="button"
          className={buttonClass("secondary", "sm")}
          disabled={pending}
          onClick={() => void remettre()}
          data-audit-restore
        >
          {pending ? "Un instant…" : "Remettre l'ancienne valeur"}
        </button>
      )}
    </div>
  );
}

/**
 * Détail technique replié : code d'origine, identifiant, avant / après, adresse IP. Rien n'est caché, seulement rangé.
 * Audit performance PERF-22 (v0.642) : lu à l'ouverture, plus envoyé avec chacune des lignes de la page.
 */
export function TechDetail({ id, quoi }: { id: string; quoi: string }) {
  const [d, setD] = useState<Detail | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const load = () => {
    if (d || state === "loading") return;
    setState("loading");
    fetch(`/administration/journal/detail?id=${encodeURIComponent(id)}`, { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<Detail>) : Promise.reject(new Error(String(r.status)))))
      .then((x) => {
        setD(x);
        setState("idle");
      })
      .catch(() => setState("error"));
  };
  return (
    <details
      className="text-xs open:w-full max-md:pointer-coarse:-my-3 max-md:pointer-coarse:open:my-0"
      data-audit-detail
      onToggle={(e) => {
        if ((e.currentTarget as HTMLDetailsElement).open) load();
      }}
    >
      <summary className="cursor-pointer text-accent" aria-label={`Détail : ${quoi}`}>
        Détail
      </summary>
      {!d ? (
        <p className="mt-2 text-muted" role="status">
          {state === "error" ? "Détail indisponible : réessayez." : "Chargement…"}
        </p>
      ) : (
        <>
          <Changements id={id} d={d} />
          <details className="mt-2" open={!d.changes.length}>
            <summary className="w-fit cursor-pointer text-muted pointer-coarse:py-3">Données techniques</summary>
            <dl className="mt-2 grid gap-1 text-muted">
              <div>
                <dt className="inline font-semibold">Code : </dt>
                <dd className="inline">
                  <code>{d.action}</code>
                </dd>
              </div>
              <div>
                <dt className="inline font-semibold">Objet : </dt>
                <dd className="inline break-all">
                  {d.entityLabel}
                  {d.entityLabel !== d.entityType ? ` (${d.entityType})` : ""}
                  {d.entityId ? ` · ${d.entityId}` : ""}
                </dd>
              </div>
              {d.chainSeq !== null && (
                <div>
                  <dt className="inline font-semibold">N° dans la chaîne : </dt>
                  <dd className="inline">{d.chainSeq}</dd>
                </div>
              )}
            </dl>
            {(d.before !== null || d.after !== null) && (
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <div>
                  <p className="mb-1 font-semibold">Avant</p>
                  <Json v={d.before} />
                </div>
                <div>
                  <p className="mb-1 font-semibold">Après</p>
                  <Json v={d.after} />
                </div>
              </div>
            )}
            {(d.ip || d.userAgent) && (
              <p className="mt-2 break-all text-muted">
                {d.ip ? `IP ${d.ip}` : ""}
                {d.ip && d.userAgent ? " · " : ""}
                {d.userAgent ?? ""}
              </p>
            )}
          </details>
        </>
      )}
    </details>
  );
}
