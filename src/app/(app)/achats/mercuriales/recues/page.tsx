import { PhoneTable } from "@/components/ui/phone-table";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listEstablishments } from "@/lib/services/account/structure";
import { PENDING_MAX } from "@/lib/services/purchasing/price-list-inbox-commun";
import { TOO_HEAVY, TOO_LONG } from "@/lib/services/purchasing/price-list-inbox-traitement";
import { establishmentPriceListInboxes } from "@/lib/services/purchasing/price-list-inbox";
import { receivedPriceLists } from "@/lib/services/purchasing/price-list-inbox-recues";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import type { PendingPriceLine } from "@/lib/db/schema/achats";
import { PENDING_REASON_LABEL, awaitsReview } from "@/lib/purchasing/price-list-inbox";
import { D, formatUnitPrice } from "@/lib/finance";
import { ActionForm } from "@/components/ui/action-form";
import { CheckAll } from "@/components/ui/check-all";
import { Badge, Card, CardTitle, EmptyState, Label, PageHeader, Select } from "@/components/ui/primitives";
import { PriceListInboxAddress } from "@/components/purchasing/price-list-inbox-address";
import { pluriel } from "@/lib/format/pluriel";
import {
  applyPendingAction,
  assignSupplierAction,
  createInboxAction,
  disableInboxAction,
  dismissPendingAction,
} from "./actions";

export const metadata: Metadata = { title: "Mercuriales reçues par e-mail" };
export const dynamic = "force-dynamic";

const when = (d: Date) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }).format(d);

const STATUS: Record<string, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  appliquee: { label: "Appliquée", tone: "success" },
  a_verifier: { label: "À vérifier", tone: "warning" },
  // Lignes laissées de côté : plus rien à faire, « À vérifier » restait affiché pour toujours (CMD-360).
  verifiee: { label: "Vérifiée", tone: "neutral" },
  fournisseur_inconnu: { label: "Fournisseur inconnu", tone: "danger" },
  erreur: { label: "Non appliquée", tone: "danger" },
};

/** Pourquoi une mercuriale reçue n'a rien donné, et quoi faire. */
function whyFailed(r: { mailStatus: string; mailError: string | null }) {
  if (r.mailError === TOO_HEAVY)
    return "Pièce jointe trop lourde (5 Mo au plus) : demandez au fournisseur un fichier plus léger, ou en plusieurs envois.";
  if (r.mailError === TOO_LONG)
    return "Les pièces de cet e-mail sont trop longues à lire et celle-ci a été laissée de côté : demandez au fournisseur un fichier Excel, ou un envoi par pièce.";
  if (r.mailStatus === "illisible")
    return "Aucun prix n'a pu être lu dans ce fichier : demandez au fournisseur un Excel ou un PDF plus net.";
  return "Un incident a empêché la mise à jour, aucun prix n'a changé.";
}

/** « +7,1 % », « −16,7 % » : virgule et signe à la française. */
const signedPct = (v: string) => {
  const d = new D(v).toDecimalPlaces(1);
  return `${d.gt(0) ? "+" : d.lt(0) ? "−" : ""}${d.abs().toString().replace(".", ",")} %`;
};

/** Lignes d'une mercuriale qui attendent une décision. Les cases n'existent que sur les lignes applicables. */
function PendingTable({ lines, canCheck }: { lines: PendingPriceLine[]; canCheck: boolean }) {
  return (
    <div className="overflow-x-auto">
      <PhoneTable className="w-full text-sm">
        <thead className="text-left text-xs text-muted">
          <tr>
            <th className="py-1">Ligne lue</th>
            <th className="py-1">Produit</th>
            <th className="py-1 text-right">Ancien prix</th>
            <th className="py-1 text-right">Prix lu</th>
            <th className="py-1 @lg:pl-6">Pourquoi</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {lines.map((p) => (
            <tr key={p.line}>
              {/* Case dans la même cellule que le nom : seule sur sa ligne au téléphone, elle allongeait chaque carte (tour 36). */}
              <td className="py-1.5">
                <label className={canCheck ? "flex min-h-11 cursor-pointer items-center gap-3" : undefined}>
                  {canCheck && (
                    <input
                      type="checkbox"
                      name="line"
                      value={p.line}
                      aria-label={`Appliquer ${p.itemName ?? p.name ?? "la ligne"}`}
                      className="h-4 w-4 shrink-0 accent-[var(--color-accent)]"
                    />
                  )}
                  <span className="min-w-0 break-words">
                    {p.ref ? <span className="text-muted">{p.ref} · </span> : null}
                    {p.name ?? "—"}
                  </span>
                </label>
              </td>
              <td className="py-1.5">{p.itemName ?? <span className="text-muted">non reconnu</span>}</td>
              <td className="num py-1.5 text-right">{p.oldPrice ? formatUnitPrice(p.oldPrice) : "—"}</td>
              <td className="num py-1.5 text-right">
                {p.newPrice ? formatUnitPrice(p.newPrice) : p.rawPrice || "illisible"}
              </td>
              <td className="py-1.5 text-xs text-muted @lg:pl-6">
                {PENDING_REASON_LABEL[p.reason as keyof typeof PENDING_REASON_LABEL] ?? p.reason}
                {p.variation ? ` (${signedPct(p.variation)})` : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </PhoneTable>
    </div>
  );
}

/**
 * Mercuriales reçues par e-mail (v0.694, demande de Jonas du 20/12/2026) : adresse de chaque établissement (et celles
 * de ses groupes), puis ce que chaque mercuriale reçue a fait : prix appliqués, lignes à vérifier, fournisseur inconnu.
 */
export default async function ReceivedPriceListsPage() {
  const s = await requirePage("stock.view");
  const canManage = hasPermission(s.ctx, "stock.manage");
  const ests = (await listEstablishments(s.ctx)).map((r) => r.e);
  const [inboxes, received, suppliers] = await Promise.all([
    Promise.all(ests.map(async (e) => ({ e, ...(await establishmentPriceListInboxes(s.ctx, e.id)) }))),
    receivedPriceLists(s.ctx),
    canManage ? listSuppliers(s.ctx) : [],
  ]);
  return (
    <>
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
                const open = awaitsReview(r);
                const leftAside = r.status === "a_verifier" && !open;
                const st = STATUS[leftAside ? "verifiee" : r.status] ?? STATUS.erreur!;
                const applicable = r.pending.filter((p) => p.itemId && p.newPrice);
                const others = r.pending.filter((p) => !(p.itemId && p.newPrice));
                return (
                  <li key={r.id} id={`r-${r.id}`} className="scroll-mt-20 space-y-2 py-4" data-mercuriale-recue>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium">
                          {r.supplierName ?? r.fromAddress ?? "Expéditeur inconnu"}{" "}
                          <Badge tone={st.tone}>{st.label}</Badge>
                        </p>
                        <p className="text-xs text-muted">
                          {when(r.receivedAt)} · {r.fromAddress ?? "adresse inconnue"}
                          {r.subject ? ` · ${r.subject}` : ""}
                        </p>
                      </div>
                      <div className="text-sm sm:text-right">
                        <p>{pluriel(r.applied, "prix mis à jour", "prix mis à jour")}</p>
                        {leftAside && (
                          <p className="text-xs text-muted">
                            {pluriel(r.pending.length, "ligne laissée de côté", "lignes laissées de côté")}
                          </p>
                        )}
                        {r.increases > 0 && (
                          <Link href="/achats/prix/hausses" className="text-xs text-accent hover:underline">
                            {pluriel(r.increases, "hausse")} : voir l&apos;impact
                          </Link>
                        )}
                        {r.fileName && r.hasFile && (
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
                    {r.status === "erreur" && (
                      <p className="text-sm text-muted">
                        {whyFailed(r)} Vous pouvez aussi l&apos;importer depuis{" "}
                        <Link href="/achats/mercuriales/importer" className="text-accent hover:underline">
                          Mercuriales › Importer
                        </Link>
                        .
                      </p>
                    )}
                    {r.status === "fournisseur_inconnu" && (
                      <>
                        <p className="text-sm text-muted">
                          Ajoutez l&apos;adresse {r.fromAddress ?? "de l'expéditeur"} sur la fiche du bon fournisseur :
                          la prochaine mercuriale sera reconnue.
                          {canManage && suppliers.length > 0 ? " Pour celle-ci, choisissez-le ici." : ""}
                        </p>
                        {canManage && suppliers.length > 0 && (
                          <ActionForm
                            action={assignSupplierAction}
                            hidden={{ resultId: r.id }}
                            submit="Lire avec ce fournisseur"
                            pending="Lecture…"
                          >
                            <div className="max-w-sm">
                              <Label htmlFor={`f-${r.id}`}>Fournisseur de cette mercuriale</Label>
                              <Select id={`f-${r.id}`} name="supplierId" required defaultValue="">
                                <option value="" disabled>
                                  Choisir
                                </option>
                                {suppliers.map((x) => (
                                  <option key={x.id} value={x.id}>
                                    {x.name}
                                  </option>
                                ))}
                              </Select>
                            </div>
                          </ActionForm>
                        )}
                      </>
                    )}
                    {open && applicable.length > 0 && (
                      <ActionForm
                        action={applyPendingAction}
                        hidden={{ resultId: r.id }}
                        submit={canManage ? "Appliquer les lignes cochées" : null}
                        pending="Application…"
                      >
                        {canManage && applicable.length > 1 && <CheckAll name="line" />}
                        <PendingTable lines={applicable} canCheck={canManage} />
                      </ActionForm>
                    )}
                    {open && others.length > 0 && (
                      <details open={!applicable.length && others.length <= 10}>
                        <summary className="min-h-10 cursor-pointer py-2 text-sm font-medium pointer-coarse:min-h-12">
                          {pluriel(others.length, "autre ligne lue", "autres lignes lues")}, produit ou prix non reconnu
                        </summary>
                        <PendingTable lines={others} canCheck={false} />
                      </details>
                    )}
                    {open && r.pending.length >= PENDING_MAX && (
                      <p className="text-xs text-muted">
                        Les {PENDING_MAX} premières lignes sont gardées ici, celles de vos produits d&apos;abord. Le
                        fichier complet reste à télécharger.
                      </p>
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
