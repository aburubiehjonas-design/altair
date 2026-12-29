import { AlreadyCounted } from "@/components/purchasing/already-counted";
import { AnswerOnTop } from "@/components/ui/answer-on-top";
import { HaccpReceptionAlert, RecalledReceptionAlert } from "@/components/purchasing/haccp-reception-alert";
import Link from "next/link";
import { hasPermission } from "@/lib/auth/permissions";
import { ORDER_STATUS_LABELS, type OrderStatus } from "@/lib/services/purchasing/orders-commun";
import { Money, formatEUR } from "@/lib/finance";
import { Alert } from "@/components/ui/primitives";
import { ApprovalActions } from "@/components/purchasing/approval-actions";
import { RowHistory } from "@/components/ui/row-history";
import { OrderMailNotice } from "@/components/purchasing/order-mail-notice";
import { day } from "./order-format";
import type { OrderView } from "./view-data";

/** Brouillon : validation demandée, refus, produits archivés, reprise d'un bon précédent. */
function Brouillon({ v, skipped }: { v: OrderView; skipped?: string }) {
  const { s, id, ok, status, o } = v;
  return (
    <>
      {status === "draft" && o.approvalRequestedAt && (
        <div className="mb-4 rounded-2xl border border-warning/40 bg-warning/10 p-4" data-order-approval>
          <p className="font-semibold">
            {ok === "a_valider"
              ? "Budget dépassé : envoyée pour validation."
              : "À valider : budget de la semaine dépassé."}
          </p>
          {hasPermission(s.ctx, "purchases.approve") ? (
            <div className="mt-3 max-w-md">
              <ApprovalActions orderId={id} totalHt={o.totalHt} />
            </div>
          ) : (
            <p className="text-meta text-muted">
              Elle partira chez le fournisseur dès qu&apos;un responsable la valide.
            </p>
          )}
        </div>
      )}
      {status === "draft" && !o.approvalRequestedAt && o.rejectedAt && (
        <div className="mb-4" data-order-rejected>
          <Alert tone="danger" title={`Refusée${o.rejectReason ? ` : ${o.rejectReason}` : ""}`}>
            Modifiez-la puis renvoyez-la.
          </Alert>
        </div>
      )}
      <ProduitsArchives v={v} />
      {ok === "recommande" && status === "draft" && (
        <div className="mb-4">
          <Alert tone="success" title="Nouveau brouillon prérempli depuis la commande précédente.">
            Vérifiez les quantités et les prix (derniers prix connus), puis validez la commande.
          </Alert>
        </div>
      )}
      {status === "draft" && typeof skipped === "string" && /^[1-9]\d{0,2}$/.test(skipped) && (
        <div className="mb-4" data-order-skipped>
          <Alert
            tone="warning"
            title={
              skipped === "1"
                ? "Un produit archivé n'a pas été repris."
                : `${skipped} produits archivés n'ont pas été repris.`
            }
          >
            Ajoutez au besoin le produit qui le remplace avant de valider.
          </Alert>
        </div>
      )}
    </>
  );
}

/** Produits du bon archivés depuis sa création. */
function ProduitsArchives({ v }: { v: OrderView }) {
  const { status } = v;
  // Produit archivé depuis que le brouillon existe : l'éditeur ne le propose plus, on dit lequel et pourquoi (C03-306).
  // Livré, il entrerait dans un stock que personne ne voit : on le dit avant la réception (C03-308).
  const waited = status === "sent" || status === "confirmed";
  const archived = status === "draft" || waited ? v.lines.filter((l) => l.archivedAt).map((l) => l.name) : [];
  const fate =
    archived.length > 1
      ? waited
        ? "n'apparaîtront pas dans les stocks"
        : "ne seront pas commandés"
      : waited
        ? "une fois livré, il n'apparaîtra pas dans les stocks"
        : "il ne sera pas commandé";
  if (!archived.length) return null;
  return (
    <div className="mb-4" data-order-archived>
      <Alert
        tone="warning"
        title={
          archived.length === 1
            ? `« ${archived[0]} » est archivé : ${fate}.`
            : `${archived.length} produits archivés ${fate}.`
        }
      >
        {archived.length > 1 && `${archived.join(", ")}. `}
        {waited
          ? "S'il sert encore, réactivez-le sur sa fiche produit."
          : v.canManage
            ? "Vérifiez la commande puis enregistrez-la, ou réactivez le produit sur sa fiche."
            : "Un responsable des achats doit vérifier la commande."}
      </Alert>
    </div>
  );
}

/** Pourquoi le bon validé n'est pas parti par e-mail. */
const ENVOI_REFUSE: Record<string, string | undefined> = {
  sans_boite:
    "Aucune boîte d'envoi n'est reliée. À relier sur le site ALTAIR : Réglages › Connexions, « Boîte Gmail d'envoi ».",
  limite_envoi: "Limite d'envoi d'e-mails du jour atteinte.",
  sans_adresse: "L'adresse du fournisseur manque ou est invalide sur sa fiche.",
  adresse_invalide: "L'adresse du fournisseur manque ou est invalide sur sa fiche.",
};

/** Réponse au bouton « Valider la commande » : partie par e-mail, pas partie, ou à transmettre soi-même. */
function CommandeValidee({ v }: { v: OrderView }) {
  const { ok, o, status, mailResult } = v;
  if (ok !== "envoyee" || !o.number || status === "draft") return null;
  if (mailResult === "ok" && o.emailedTo)
    return (
      <div className="mb-4" data-order-emailed>
        <Alert tone="success" title={`Commande ${o.number} validée, e-mail en route vers ${o.emailedTo}.`}>
          Elle attend maintenant sa livraison dans Réceptions, le {day(o.expectedDate)}.
        </Alert>
      </div>
    );
  if (mailResult)
    return (
      <div className="mb-4">
        <Alert tone="warning" title={`Commande ${o.number} validée, mais pas envoyée.`}>
          {ENVOI_REFUSE[mailResult] ?? "L'e-mail n'a pas pu être préparé."}
        </Alert>
      </div>
    );
  // Envoi sans e-mail demandé : validée ; l'encadré « À transmettre » dessous dit quoi faire.
  return (
    <div className="mb-4">
      <Alert tone="success" title={`Commande ${o.number} validée.`} />
    </div>
  );
}

/** Bon reçu : alertes d'hygiène, montant livré, stock. */
function Reception({ v, countedOn }: { v: OrderView; countedOn?: string }) {
  const { s, id, ok, status, haccpResult, o } = v;
  return (
    <>
      {status === "received" && <RecalledReceptionAlert ctx={s.ctx} orderId={id} />}
      {haccpResult === "erreur" && <HaccpReceptionAlert />}
      {ok === "recue" && status === "received" && o.receivedHt && (
        <div className="mb-4">
          <Alert
            tone="success"
            title={`Réception enregistrée : ${formatEUR(Money.of(o.receivedHt))} HT livrés.${countedOn === "jamais" ? " Votre stock s'affichera après votre premier inventaire." : countedOn ? "" : " Le stock est à jour."}`}
          />
        </div>
      )}
      {ok === "recue" && status === "received" && <AlreadyCounted on={countedOn} />}
    </>
  );
}

/** Commande groupée, commande d'origine et reliquats. */
function BonsLies({ v }: { v: OrderView }) {
  const { o, status, canManage, links, groupOpen } = v;
  return (
    <>
      {o.groupId && (
        <div className="mb-4">
          <Alert tone="info" title="Ce bon fait partie d'une commande groupée.">
            Il garde ses propres lignes, sa réception et sa facture ; les frais de livraison sont répartis entre les
            établissements et l&apos;envoi se fait en une fois.{" "}
            {groupOpen ? (
              <Link href={`/achats/commandes-groupees/${o.groupId}`} className="underline">
                Voir la commande groupée
              </Link>
            ) : status === "draft" && canManage ? (
              "Enregistrez vos quantités ici : une personne qui a accès à tous ces établissements enverra le tout."
            ) : null}
          </Alert>
        </div>
      )}
      {links.parent && (
        <div className="mb-4">
          <Alert tone="info" title={`Reliquat de la commande ${links.parent.number ?? ""}`}>
            Reste non livré à la première réception, déjà commandé chez le fournisseur : il se réceptionne ici.{" "}
            <Link href={`/achats/commandes/${links.parent.id}`} className="underline">
              Voir la commande d&apos;origine
            </Link>
          </Alert>
        </div>
      )}
      {links.children.length > 0 && (
        <div className="mb-4">
          <Alert tone="info" title="Livraison partielle : le reste suit dans un reliquat.">
            {links.children.map((c, i) => (
              <span key={c.id}>
                {i ? " · " : ""}
                <Link href={`/achats/commandes/${c.id}`} className="underline">
                  {c.number}
                </Link>{" "}
                ({ORDER_STATUS_LABELS[c.status as OrderStatus].toLowerCase()}, prévu le {day(c.expectedDate)})
              </span>
            ))}
          </Alert>
        </div>
      )}
    </>
  );
}

/** Numéro client chez ce fournisseur : manquant, ou changé depuis l'envoi. */
function NumeroClient({ v }: { v: OrderView }) {
  const { status, canManage, manager, data, supplier } = v;
  return (
    <>
      {status === "draft" && canManage && (manager || data.customerRefRequired) && !data.customerRef && (
        <div className="mb-4" data-order-no-customer-ref>
          <Alert
            tone={data.customerRefRequired ? "warning" : "info"}
            title={`Numéro client manquant chez ${supplier.name} pour ${data.establishmentName}.`}
          >
            {data.customerRefRequired
              ? "La commande ne pourra pas partir sans lui : votre restaurant exige ce numéro."
              : "Vous pouvez envoyer quand même : le bon indiquera « Code client : À communiquer », jamais le numéro d'un autre établissement."}{" "}
            Ajoutez-le sur la{" "}
            <Link href={`/fournisseurs/${supplier.id}`} className="text-accent underline">
              fiche du fournisseur
            </Link>
            .
          </Alert>
        </div>
      )}
      {data.customerRefChanged && (
        <div className="mb-4" data-order-customer-ref-changed>
          <Alert tone="warning" title="Numéro client changé depuis l'envoi">
            Ce bon est parti avec le numéro « {data.customerRef ?? "À communiquer"} » ; celui de{" "}
            {data.establishmentName} est aujourd&apos;hui « {data.currentCustomerRef ?? "aucun"} ». Vérifiez la facture
            du fournisseur.
          </Alert>
        </div>
      )}
    </>
  );
}

/** Historique et messages du bon : validation, envoi, réception, reliquats, retard. */
export function OrderNotices({ v, countedOn, skipped }: { v: OrderView; countedOn?: string; skipped?: string }) {
  const { s, id, ok, data, status, canManage, mailto, mailState, o, supplier } = v;
  return (
    <>
      <AnswerOnTop answer={ok} />
      <RowHistory ctx={s.ctx} entityType="purchase_order" entityId={id} className="-mt-3 mb-4" />
      <Brouillon v={v} skipped={skipped} />
      <CommandeValidee v={v} />
      {mailState &&
        (status === "sent" || status === "confirmed") &&
        !(ok === "envoyee" && mailState.kind === "parti") && (
          <OrderMailNotice
            state={mailState}
            phone={supplier.phone?.trim() || null}
            mailto={mailto}
            canManage={canManage}
          />
        )}
      <Reception v={v} countedOn={countedOn} />
      <BonsLies v={v} />
      {data.late && (
        <div className="mb-4">
          <Alert tone="danger" title="Livraison en retard">
            La date souhaitée ({day(o.expectedDate)}) est dépassée et la commande n&apos;est pas réceptionnée.
            {canManage && (
              <>
                {" "}
                <a href="#jour-de-livraison" className="underline">
                  Le fournisseur livre un autre jour ?
                </a>
              </>
            )}
          </Alert>
        </div>
      )}
      <NumeroClient v={v} />
    </>
  );
}
