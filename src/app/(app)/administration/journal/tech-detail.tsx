"use client";

import { useState } from "react";
import type { AuditEntryDetail } from "@/lib/services/compliance/audit-journal";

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

/**
 * Détail technique replié : code d'origine, identifiant, avant / après, adresse IP. Rien n'est caché, seulement rangé.
 * Audit performance PERF-22 (v0.642) : lu à l'ouverture, plus envoyé avec chacune des lignes de la page.
 */
export function TechDetail({ id }: { id: string }) {
  const [d, setD] = useState<AuditEntryDetail | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const load = () => {
    if (d || state === "loading") return;
    setState("loading");
    fetch(`/administration/journal/detail?id=${encodeURIComponent(id)}`, { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<AuditEntryDetail>) : Promise.reject(new Error(String(r.status)))))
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
      <summary className="cursor-pointer text-accent">
        Détail<span className="max-md:sr-only"> technique</span>
      </summary>
      {!d ? (
        <p className="mt-2 text-muted" role="status">
          {state === "error" ? "Détail indisponible : réessayez." : "Chargement…"}
        </p>
      ) : (
        <>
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
        </>
      )}
    </details>
  );
}
