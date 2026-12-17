import { Check } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { issuesAwaitingInvoice, listMailDocuments } from "@/lib/services/core/mailbox";
import { listEstablishments } from "@/lib/services/account/structure";
import { DOC_KINDS, DOC_STATUSES, docKindLabel } from "@/lib/mail/classify";
import { DOC_CATEGORIES } from "@/lib/business-docs/rules";
import { Money, formatEUR } from "@/lib/finance";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { attachIssueAction, fileAction, ignoreAction, verifyAction } from "../actions";

export const metadata: Metadata = { title: "Factures et pièces reçues" };
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);
const eur = (v: string | null) => (v ? formatEUR(Money.of(v)) : "—");
const fr = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "—");
const plain = (v: string | null) => (v ? Money.of(v).round().toFixed().replace(".", ",") : "");
const field = "mt-1 block h-9 w-full rounded-btn border border-border px-3 text-sm text-fg shadow-xs";
const TABS = [
  { code: "a_verifier", label: "À vérifier" },
  { code: "verifiee", label: "Vérifiées" },
  { code: "classee", label: "Classées" },
  { code: "ignoree", label: "Ignorées" },
  { code: "toutes", label: "Toutes" },
];
const STATUS_TONE: Record<string, "warning" | "success" | "neutral"> = {
  a_verifier: "warning",
  verifiee: "success",
  classee: "success",
  ignoree: "neutral",
};
const small =
  "inline-flex h-8 items-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50";

export default async function MailDocumentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("mail.view");
  const sp = await searchParams;
  const focus = one(sp.d);
  const tab = TABS.some((t) => t.code === one(sp.s)) ? one(sp.s)! : focus ? "toutes" : "a_verifier";
  const docs = await listMailDocuments(s.ctx, { status: tab === "toutes" ? null : tab });
  const shown = focus ? [...docs.filter((d) => d.id === focus), ...docs.filter((d) => d.id !== focus)] : docs;
  const manage = hasPermission(s.ctx, "mail.manage");
  const ests = (await listEstablishments(s.ctx)).map((r) => ({ id: r.e.id, name: r.e.name }));
  const issues = manage && hasPermission(s.ctx, "maintenance.manage") ? await issuesAwaitingInvoice(s.ctx) : [];
  const canFile = manage && hasPermission(s.ctx, "documents.manage");
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Mail"
        title="Factures et pièces reçues par e-mail"
        description="Factures, devis et attestations repérés dans vos e-mails. Montants lus dans le PDF sans IA (facture électronique Factur-X ou texte du PDF) : vérifiez-les avant de classer. Pennylane reste la comptabilité officielle : rien n'y est écrit."
      />
      <nav aria-label="Statut" className="mb-4 flex flex-wrap gap-1">
        {TABS.map((t) => (
          <Link
            key={t.code}
            href={`/boite-mail/factures?s=${t.code}`}
            aria-current={t.code === tab ? "page" : undefined}
            className={`rounded-full border px-3 py-1 text-sm ${t.code === tab ? "border-accent bg-accent-soft font-semibold text-accent" : "border-border bg-surface text-muted hover:border-border-strong hover:text-fg"}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {!shown.length ? (
        <EmptyState title={tab === "a_verifier" ? "Rien à vérifier" : "Aucune pièce"}>
          Les factures, devis et attestations reçus dans vos boîtes reliées apparaissent ici automatiquement.
        </EmptyState>
      ) : (
        <div className="space-y-4" data-mail-docs>
          {shown.map((d) => {
            const ttc = d.amountTtc,
              ht = d.amountHt;
            const read = d.extracted as { method?: string; consistent?: boolean | null } | null;
            const est = ests.find((e) => e.id === d.establishmentId)?.id ?? (ests.length === 1 ? ests[0]!.id : "");
            return (
              <Card key={d.id} className={`min-w-0 ${d.id === focus ? "ring-2 ring-accent" : ""}`} data-doc={d.id}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">
                      {docKindLabel(d.kind)} · {d.supplierName ?? "expéditeur inconnu"}
                    </p>
                    <p className="text-xs text-muted">
                      Reçu le{" "}
                      {new Intl.DateTimeFormat("fr-FR", {
                        timeZone: "Europe/Paris",
                        dateStyle: "short",
                        timeStyle: "short",
                      }).format(d.receivedAt)}{" "}
                      de {d.fromEmail ?? "?"} · « {d.subject ?? "sans objet"} »
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={STATUS_TONE[d.status]}>{DOC_STATUSES[d.status]}</Badge>
                    <a
                      href={`/boite-mail/piece/${d.id}`}
                      target="_blank"
                      rel="noopener"
                      className="text-xs text-accent hover:underline"
                    >
                      Ouvrir {d.fileName}
                    </a>
                    <Link href={`/boite-mail/${d.messageId}`} className="text-xs text-accent hover:underline">
                      Voir l&apos;e-mail
                    </Link>
                  </div>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-5">
                  <div>
                    <dt className="text-xs text-muted">N°</dt>
                    <dd>{d.invoiceNumber ?? "Donnée manquante"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Date</dt>
                    <dd>{d.invoiceDate ? fr(d.invoiceDate) : "Donnée manquante"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">HT</dt>
                    <dd className="num">{ht ? eur(ht) : "Donnée manquante"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">TTC</dt>
                    <dd className="num">{ttc ? eur(ttc) : "Donnée manquante"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Lecture</dt>
                    <dd className="text-xs">
                      {read?.method === "facturx"
                        ? "Facture électronique"
                        : read
                          ? "Texte du PDF"
                          : "Non lue (photo ou scan)"}
                      {read?.consistent === false ? " · HT + TVA ≠ TTC" : ""}
                    </dd>
                  </div>
                </dl>
                <div className="mt-3 space-y-1 text-xs">
                  {d.kind === "facture" &&
                    (d.pennylaneRecordId ? (
                      <p className="text-success">
                        <Check aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> Déjà dans Pennylane
                        {d.pennylaneNumber ? ` (pièce ${d.pennylaneNumber})` : ""}.
                      </p>
                    ) : (
                      <p className="text-warning">
                        Pas encore retrouvée dans Pennylane : déposez-la dans Pennylane si elle n&apos;y arrive pas
                        seule (ALTAIR n&apos;écrit pas dans Pennylane).
                      </p>
                    ))}
                  {d.matchReason && <p className="text-muted">Rapprochement : {d.matchReason}.</p>}
                  {d.businessDocumentId && (
                    <p className="text-success">
                      <Check aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> Classée dans{" "}
                      <Link href={`/documents/${d.businessDocumentId}`} className="underline">
                        Documents
                      </Link>
                      .
                    </p>
                  )}
                  {d.maintenanceInvoiceId && (
                    <p className="text-success">
                      <Check aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> Rattachée à une panne
                      (Maintenance).
                    </p>
                  )}
                </div>
                {manage && (
                  <details className="mt-3" open={d.id === focus || undefined}>
                    <summary className="cursor-pointer text-sm text-accent">Vérifier, classer ou rattacher</summary>
                    <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-2">
                      <ActionForm
                        action={verifyAction}
                        hidden={{ id: d.id }}
                        submit="Valider ces informations"
                        buttonClass={small}
                      >
                        <div className="grid grid-cols-2 gap-2">
                          <label className="text-xs text-muted">
                            Établissement
                            <select name="establishmentId" defaultValue={est} className={field} required>
                              <option value="">Choisir…</option>
                              {ests.map((e) => (
                                <option key={e.id} value={e.id}>
                                  {e.name}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="text-xs text-muted">
                            Type
                            <select name="kind" defaultValue={d.kind} className={field}>
                              {DOC_KINDS.map((k) => (
                                <option key={k.code} value={k.code}>
                                  {k.label}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="text-xs text-muted">
                            Fournisseur
                            <input name="supplierName" defaultValue={d.supplierName ?? ""} className={field} />
                          </label>
                          <label className="text-xs text-muted">
                            N° de facture
                            <input name="invoiceNumber" defaultValue={d.invoiceNumber ?? ""} className={field} />
                          </label>
                          <label className="text-xs text-muted">
                            Date
                            <input
                              type="date"
                              name="invoiceDate"
                              defaultValue={d.invoiceDate ?? ""}
                              className={field}
                            />
                          </label>
                          <span />
                          <label className="text-xs text-muted">
                            Montant HT
                            <input name="amountHt" inputMode="decimal" defaultValue={plain(ht)} className={field} />
                          </label>
                          <label className="text-xs text-muted">
                            Montant TTC
                            <input name="amountTtc" inputMode="decimal" defaultValue={plain(ttc)} className={field} />
                          </label>
                        </div>
                      </ActionForm>
                      <div className="space-y-4">
                        {canFile && !d.businessDocumentId && (
                          <ActionForm
                            action={fileAction}
                            hidden={{ id: d.id }}
                            submit="Classer dans Documents"
                            buttonClass={small}
                          >
                            <div className="grid grid-cols-2 gap-2">
                              <label className="text-xs text-muted">
                                Établissement
                                <select name="establishmentId" defaultValue={est} className={field} required>
                                  <option value="">Choisir…</option>
                                  {ests.map((e) => (
                                    <option key={e.id} value={e.id}>
                                      {e.name}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label className="text-xs text-muted">
                                Catégorie
                                <select
                                  name="category"
                                  defaultValue={
                                    d.kind === "attestation" ? "controle" : d.kind === "devis" ? "contrat" : "autre"
                                  }
                                  className={field}
                                >
                                  {DOC_CATEGORIES.map((c) => (
                                    <option key={c.code} value={c.code}>
                                      {c.label}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label className="col-span-2 text-xs text-muted">
                                Intitulé
                                <input
                                  name="title"
                                  defaultValue={`${docKindLabel(d.kind)} ${d.supplierName ?? ""}`.trim()}
                                  className={field}
                                  required
                                />
                              </label>
                              <label className="text-xs text-muted">
                                Échéance (facultatif)
                                <input type="date" name="expiresOn" className={field} />
                              </label>
                            </div>
                          </ActionForm>
                        )}
                        {d.kind === "facture" && !d.maintenanceInvoiceId && issues.length > 0 && (
                          <ActionForm
                            action={attachIssueAction}
                            hidden={{ id: d.id }}
                            submit="Rattacher à la panne"
                            buttonClass={small}
                          >
                            <label className="text-xs text-muted">
                              Panne qui attend sa facture
                              <select name="issueId" defaultValue={d.suggestedIssueId ?? ""} className={field} required>
                                <option value="">Choisir…</option>
                                {issues.map((i) => (
                                  <option key={i.id} value={i.id}>
                                    {i.equipment} — {i.title}
                                    {i.id === d.suggestedIssueId ? " (proposée)" : ""}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </ActionForm>
                        )}
                        <ActionForm
                          action={ignoreAction}
                          hidden={{ id: d.id }}
                          submit={d.status === "ignoree" ? "Remettre à vérifier" : "Ignorer cette pièce"}
                          buttonClass={small}
                        />
                      </div>
                    </div>
                  </details>
                )}
              </Card>
            );
          })}
        </div>
      )}
      {!manage && (
        <Alert tone="info" title="Lecture seule">
          Seules la direction et la comptabilité vérifient et classent les pièces reçues.
        </Alert>
      )}
    </>
  );
}
