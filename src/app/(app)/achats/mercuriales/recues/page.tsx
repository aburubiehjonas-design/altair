import { PhoneTable } from "@/components/ui/phone-table";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listEstablishments } from "@/lib/services/account/structure";
import { establishmentPriceListInboxes, receivedPriceLists } from "@/lib/services/purchasing/price-list-inbox";
import { PENDING_REASON_LABEL } from "@/lib/purchasing/price-list-inbox";
import { D, formatUnitPrice } from "@/lib/finance";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { PriceListInboxAddress } from "@/components/purchasing/price-list-inbox-address";
import { pluriel } from "@/lib/format/pluriel";
import { applyPendingAction, createInboxAction, disableInboxAction, dismissPendingAction } from "./actions";

export const metadata: Metadata = { title: "Mercuriales reçues par e-mail" };
export const dynamic = "force-dynamic";

const when = (d: Date) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }).format(d);

const STATUS: Record<string, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  appliquee: { label: "Appliquée", tone: "success" },
  a_verifier: { label: "À vérifier", tone: "warning" },
  fournisseur_inconnu: { label: "Fournisseur inconnu", tone: "danger" },
  erreur: { label: "Non appliquée", tone: "danger" },
};

/**
 * Mercuriales reçues par e-mail (v0.694, demande de Jonas du 20/12/2026) : adresse de chaque établissement (et celles
 * de ses groupes), puis ce que chaque mercuriale reçue a fait : prix appliqués, lignes à vérifier, fournisseur inconnu.
 */
export default async function ReceivedPriceListsPage() {
  const s = await requirePage("stock.view");
  const canManage = hasPermission(s.ctx, "stock.manage");
  const ests = (await listEstablishments(s.ctx)).map((r) => r.e);
  const [inboxes, received] = await Promise.all([
    Promise.all(ests.map(async (e) => ({ e, ...(await establishmentPriceListInboxes(s.ctx, e.id)) }))),
    receivedPriceLists(s.ctx),
  ]);
  return (
    <>
      <Link
        href="/achats/mercuriales"
        className="mb-3 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg max-sm:hidden"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Mercuriales
      </Link>
      <PageHeader eyebrow="ALTAIR Achats" title="Mercuriales reçues par e-mail" />
      <div className="space-y-6">
        <Card>
          <CardTitle hint="Vos fournisseurs envoient leur mercuriale (photo, PDF ou Excel) à cette adresse : ALTAIR met les prix à jour tout seul. Les prix de vente ne changent jamais.">
            Adresse de réception
          </CardTitle>
          <ul className="divide-y divide-border">
            {inboxes.map(({ e, own, groups, boxReady }) => (
              <li key={e.id} className="space-y-2 py-3" data-mercuriale-etablissement={e.name}>
                {ests.length > 1 && <p className="font-medium">{e.name}</p>}
                {groups.map((g) => (
                  <PriceListInboxAddress key={g.id} address={g.address} label={`Groupe ${g.label}`} />
                ))}
                {own ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <PriceListInboxAddress
                      address={own.address}
                      label={groups.length ? "Cet établissement" : undefined}
                    />
                    {canManage && (
                      <ActionForm
                        action={disableInboxAction}
                        hidden={{ establishmentId: e.id }}
                        submit="Désactiver"
                        pending="…"
                        buttonClass="text-xs text-muted underline hover:text-danger"
                        confirm="Désactiver cette adresse ? Les mercuriales qui y arrivent ne seront plus lues. Les prix déjà mis à jour restent."
                      />
                    )}
                  </div>
                ) : canManage && boxReady ? (
                  <ActionForm
                    action={createInboxAction}
                    hidden={{ establishmentId: e.id }}
                    submit={groups.length ? "Créer aussi une adresse pour cet établissement" : "Créer l'adresse"}
                    pending="Création…"
                  />
                ) : !groups.length ? (
                  <p className="text-sm text-muted">
                    {boxReady ? "Aucune adresse pour l'instant." : "La boîte Gmail d'ALTAIR n'est pas encore reliée."}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted">
            Le fournisseur est reconnu par son adresse e-mail (fiche fournisseur) ou par son nom dans le fichier. Un
            prix est appliqué seul quand le produit est reconnu et que l&apos;écart avec le dernier prix reste sous 30 %
            ; sinon il vous attend ci-dessous. Chaque changement garde son historique et déclenche les alertes de hausse
            habituelles.
          </p>
        </Card>
        <Card>
          <CardTitle>Reçues</CardTitle>
          {received.length === 0 ? (
            <EmptyState title="Aucune mercuriale reçue pour l'instant">
              Donnez l&apos;adresse ci-dessus à vos fournisseurs : leurs tarifs envoyés par e-mail arrivent ici.
            </EmptyState>
          ) : (
            <ul className="divide-y divide-border" data-mercuriales-recues>
              {received.map((r) => {
                const st = STATUS[r.status] ?? STATUS.erreur!;
                const open = r.pending.length > 0 && !r.reviewedAt;
                const applicable = r.pending.filter((p) => p.itemId && p.newPrice);
                return (
                  <li key={r.id} id={`r-${r.id}`} className="scroll-mt-20 space-y-2 py-4" data-mercuriale-recue>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium">
                          {r.supplierName ?? r.fromAddress ?? "Expéditeur inconnu"}{" "}
                          <Badge tone={open ? "warning" : st.tone}>{open ? "À vérifier" : st.label}</Badge>
                        </p>
                        <p className="text-xs text-muted">
                          {when(r.receivedAt)} · {r.fromAddress ?? "adresse inconnue"}
                          {r.subject ? ` · ${r.subject}` : ""}
                        </p>
                      </div>
                      <div className="text-right text-sm">
                        <p>{pluriel(r.applied, "prix mis à jour", "prix mis à jour")}</p>
                        {r.increases > 0 && (
                          <Link href="/achats/prix/hausses" className="text-xs text-accent hover:underline">
                            {pluriel(r.increases, "hausse")} : voir l&apos;impact
                          </Link>
                        )}
                        {r.fileName && (
                          <p>
                            <a
                              href={`/achats/mercuriales/recues/fichier/${r.id}`}
                              className="text-xs text-muted underline"
                            >
                              {r.fileName}
                            </a>
                          </p>
                        )}
                      </div>
                    </div>
                    {r.status === "fournisseur_inconnu" && (
                      <p className="text-sm text-muted">
                        Ajoutez l&apos;adresse {r.fromAddress ?? "de l'expéditeur"} sur la fiche du bon fournisseur : la
                        prochaine mercuriale sera reconnue. Celle-ci s&apos;importe depuis{" "}
                        <Link href="/achats/mercuriales/importer" className="text-accent hover:underline">
                          Mercuriales › Importer
                        </Link>
                        .
                      </p>
                    )}
                    {open && (
                      <ActionForm
                        action={applyPendingAction}
                        hidden={{ resultId: r.id }}
                        submit={applicable.length ? "Appliquer les lignes cochées" : undefined}
                        pending="Application…"
                      >
                        <div className="overflow-x-auto">
                          <PhoneTable className="w-full text-sm">
                            <thead className="text-left text-xs text-muted">
                              <tr>
                                <th className="w-8 py-1" />
                                <th className="py-1">Ligne lue</th>
                                <th className="py-1">Produit</th>
                                <th className="py-1 text-right">Ancien prix</th>
                                <th className="py-1 text-right">Prix lu</th>
                                <th className="py-1">Pourquoi</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border">
                              {r.pending.map((p) => (
                                <tr key={p.line}>
                                  <td className="py-1.5">
                                    {p.itemId && p.newPrice && canManage ? (
                                      <input
                                        type="checkbox"
                                        name="line"
                                        value={p.line}
                                        aria-label={`Appliquer ${p.itemName ?? p.name ?? "la ligne"}`}
                                        className="h-4 w-4 accent-[var(--color-accent)]"
                                      />
                                    ) : null}
                                  </td>
                                  <td className="py-1.5">
                                    {p.ref ? <span className="text-muted">{p.ref} · </span> : null}
                                    {p.name ?? "—"}
                                  </td>
                                  <td className="py-1.5">
                                    {p.itemName ?? <span className="text-muted">non reconnu</span>}
                                  </td>
                                  <td className="num py-1.5 text-right">
                                    {p.oldPrice ? formatUnitPrice(p.oldPrice) : "—"}
                                  </td>
                                  <td className="num py-1.5 text-right">
                                    {p.newPrice ? formatUnitPrice(p.newPrice) : p.rawPrice || "illisible"}
                                  </td>
                                  <td className="py-1.5 text-xs text-muted">
                                    {PENDING_REASON_LABEL[p.reason as keyof typeof PENDING_REASON_LABEL] ?? p.reason}
                                    {p.variation
                                      ? ` (${new D(p.variation).gt(0) ? "+" : ""}${new D(p.variation).toFixed(1)} %)`
                                      : ""}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </PhoneTable>
                        </div>
                      </ActionForm>
                    )}
                    {open && canManage && (
                      <ActionForm
                        action={dismissPendingAction}
                        hidden={{ resultId: r.id }}
                        submit="Laisser ces lignes de côté"
                        pending="…"
                        buttonClass="text-xs text-muted underline"
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
