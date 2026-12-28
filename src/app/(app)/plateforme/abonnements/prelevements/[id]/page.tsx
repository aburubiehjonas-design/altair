import { offerShown } from "@/lib/billing/switch";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Download } from "lucide-react";
import { requestMeta, requirePage } from "@/lib/auth/session";
import { dayFr, parisDay } from "@/lib/billing/calendar";
import { invoicesShown } from "@/lib/billing/invoice-list";
import { centsLabel } from "@/lib/billing/pricing";
import { pluriel } from "@/lib/format/pluriel";
import { isPlatformAdmin, PlatformActionError } from "@/lib/services/platform/platform";
import { batchLines } from "@/lib/services/billing/collections";
import { uneLigne } from "@/lib/platform/texte";
import { pageParam, param } from "@/lib/web/params";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState, buttonClass } from "@/components/ui/primitives";
import { CopyButton } from "@/components/ui/copy-button";
import { AdminCodeField } from "../../../admin-code-field";
import { AdminDialog } from "../../../admin-dialog";
import { platformMetadata } from "../../../metadata";
import { confirmBatchAction, dropBatchAction, markTransferAction } from "../../actions";
import { INVOICES, InvoicePager, InvoiceSearch, MemberName, RefusalDialog, smallButton } from "../../parts";

export const generateMetadata = platformMetadata("Administration ALTAIR · Fichier de prélèvements");
export const dynamic = "force-dynamic";

/** Un fichier de prélèvements : l'envoyer à la banque (ou taper chaque ligne), puis enregistrer sa réponse. */
export default async function BatchPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  if (!offerShown() || !(await isPlatformAdmin(s.user.id))) notFound();
  const { id } = await params;
  const r = await batchLines(s.user.id, id, { ip: (await requestMeta()).ip }).catch((e) => {
    if (e instanceof PlatformActionError) notFound();
    throw e;
  });
  const { batch: b, lines } = r;
  const sp = await searchParams;
  const q = uneLigne(param(sp.q)).slice(0, 100);
  const list = invoicesShown(lines, { q, page: pageParam(sp.page), client: (l) => l.debtor });
  const pending = lines.filter((l) => l.status === "en-banque");
  const due = parisDay(new Date()) >= b.collectOn;
  if (b.cancelledAt)
    return (
      <Alert tone="info" title={`Le fichier ${b.reference} est abandonné : ne l'envoyez pas à la banque.`}>
        <Link href="/plateforme/abonnements/prelevements" className="underline">
          Voir les prélèvements
        </Link>
      </Alert>
    );
  return (
    <div className="grid gap-6" data-fichier>
      <Link
        href="/plateforme/abonnements/prelevements"
        className="inline-flex min-h-8 items-center text-sm text-muted underline pointer-coarse:min-h-11"
      >
        Tous les fichiers
      </Link>
      <Card>
        <CardTitle hint={`${b.reference} · ${pluriel(b.count, "prélèvement")} · ${centsLabel(b.totalCents)}`}>
          Débit du {dayFr(b.collectOn)}
        </CardTitle>
        <ol className="list-decimal space-y-3 pl-5 text-sm">
          <li>
            <p className="mb-2">
              Téléchargez le fichier et déposez-le une seule fois sur le site de votre banque (« remise de prélèvements
              SEPA », type Core). Sans dépôt de fichier, tapez les lignes ci-dessous à la main, débit le{" "}
              {dayFr(b.collectOn)}, type récurrent.
            </p>
            <a href={`/plateforme/abonnements/prelevements/${b.id}/xml`} className={buttonClass("secondary")}>
              <Download className="h-4 w-4" aria-hidden /> Télécharger le fichier XML
            </a>
          </li>
          <li>
            Un ou deux jours ouvrés après le débit, regardez votre compte. Un prélèvement refusé ? Signalez-le
            ci-dessous.
          </li>
          <li>
            <p className="mb-2">Le reste est bien arrivé ? Confirmez : les factures passent en « Payée ».</p>
            {pending.length === 0 ? (
              <Badge tone="success">Tout est enregistré</Badge>
            ) : due ? (
              <ActionForm
                action={confirmBatchAction}
                hidden={{ id: b.id }}
                submit={`Tout est encaissé (${pending.length})`}
                pending="…"
                confirm={`Confirmer que ${pluriel(pending.length, "prélèvement")} pour ${centsLabel(pending.reduce((n, l) => n + l.ttcCents, 0))} ${pending.length > 1 ? "sont arrivés" : "est arrivé"} sur votre compte ?`}
              />
            ) : (
              <p className="text-muted">À confirmer à partir du {dayFr(b.collectOn)}.</p>
            )}
          </li>
        </ol>
      </Card>
      {!b.confirmedAt && pending.length === b.count && (
        <div>
          <AdminDialog
            id="fichier-abandonne"
            title="La banque n'a pas pris le fichier"
            triggerClass={smallButton}
            trigger="La banque a refusé tout le fichier"
          >
            <ActionForm action={dropBatchAction} hidden={{ id: b.id }} submit="Abandonner ce fichier" pending="…">
              <p className="text-meta text-muted">
                Seulement si la banque n&apos;a rien prélevé et ne prélèvera rien avec ce fichier : ses factures iront
                dans un nouveau fichier. Dans le doute, demandez à votre banque, sinon les membres seraient prélevés
                deux fois.
              </p>
              <AdminCodeField id="code-fichier" />
            </ActionForm>
          </AdminDialog>
        </div>
      )}
      <Card data-lignes id={INVOICES} className="scroll-mt-24">
        <CardTitle>Prélèvements</CardTitle>
        <InvoiceSearch q={q} count={lines.length} />
        {!list.rows.length && <EmptyState title="Aucune facture ne correspond" />}
        <ul className="divide-y divide-border">
          {list.rows.map((l) => (
            <li key={l.id} className="space-y-2 py-4 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="min-w-0 break-words font-semibold">
                  <MemberName name={l.debtor} id={l.organizationId} />{" "}
                  <span className="font-normal text-muted">· {l.place}</span>
                </span>
                <span className="num text-body font-semibold">{centsLabel(l.ttcCents)}</span>
              </div>
              <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
                <div className="flex items-center gap-2">
                  <dt className="text-xs text-muted">IBAN</dt>
                  <dd className="flex min-w-0 items-center gap-2">
                    <span className="num min-w-0 break-words">{l.iban.replace(/(.{4})(?=.)/g, "$1 ")}</span>
                    <CopyButton text={l.iban} />
                  </dd>
                </div>
                <div className="flex items-center gap-2">
                  <dt className="text-xs text-muted">Mandat</dt>
                  <dd className="flex min-w-0 items-center gap-2">
                    <span className="num min-w-0 break-words">
                      {l.rum}, signé le {dayFr(l.signedOn)}
                    </span>
                    <CopyButton text={l.rum} />
                  </dd>
                </div>
                <div className="flex items-center gap-2">
                  <dt className="text-xs text-muted">Libellé</dt>
                  <dd className="num">{l.number}</dd>
                </div>
              </dl>
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  tone={
                    l.status === "payee"
                      ? "success"
                      : l.status === "a-regler"
                        ? "danger"
                        : l.status === "annulee"
                          ? "neutral"
                          : "info"
                  }
                >
                  {l.status === "payee"
                    ? l.paidBy === "virement"
                      ? "Payée par virement"
                      : "Encaissé"
                    : l.status === "a-regler"
                      ? `Refusé : ${l.refusal ?? "raison inconnue"}`
                      : l.status === "annulee"
                        ? "Annulée"
                        : "En cours"}
                </Badge>
                {(l.status === "en-banque" || (l.status === "payee" && l.paidBy === "prelevement")) && (
                  <RefusalDialog id={l.id} number={l.number} />
                )}
                {l.status === "a-regler" && (
                  <ActionForm
                    action={markTransferAction}
                    hidden={{ id: l.id }}
                    submit="Virement reçu"
                    quoi={l.number}
                    pending="…"
                    confirm={`Le virement de ${centsLabel(l.ttcCents)} est bien sur votre compte ?`}
                    buttonClass={smallButton}
                  />
                )}
              </div>
            </li>
          ))}
        </ul>
        <InvoicePager path={`/plateforme/abonnements/prelevements/${b.id}`} q={q} page={list.page} pages={list.pages} />
      </Card>
    </div>
  );
}
