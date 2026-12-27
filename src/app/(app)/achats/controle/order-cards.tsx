"use client";
import { memo } from "react";
/**
 * Cartes du contrôle des commandes (audit vitesse du 21/12). Même rendu qu'avant, mais :
 * - la page n'envoie que les données (déjà mises en forme côté serveur), plus l'arbre complet de chaque carte ;
 * - le HTML ne contient que les 20 premières cartes, les autres arrivent juste après l'ouverture (useStaged).
 * Audit Achats du 23/12 : 90 livraisons sur un mois = 38 000 px sur téléphone. Les cartes s'affichent par 30
 * (bouton « Afficher les suivantes », rien n'est retiré) et chaque document tient sur une ligne au téléphone.
 */
import Link from "next/link";
import { useRetrouve } from "@/lib/web/retrouve";
import { Badge, buttonClass } from "@/components/ui/primitives";
import { useStaged } from "@/components/ui/use-staged";

type Status = "ecart" | "avoir" | "traite" | "a_completer" | "conforme";
type DocCheck = "ok" | "ecart" | "a_verifier" | null;

export interface OrderControlView {
  orderId: string;
  status: Status;
  label: string;
  supplier: string;
  order: string;
  /** « Livraison du 03/12 · Établissement ». */
  sub: string;
  /** Écart total mis en forme, ou null si aucun. */
  gap: string | null;
  gapFromInvoice: boolean;
  ordered: string;
  received: string | null;
  /** « hors 1 prix à confirmer », ou vide : à la réception (sinon à la commande), puis à la commande. */
  unpriced: string;
  orderedUnpriced: string;
  bl: {
    state: "absent" | "echec" | "lu";
    number: string | null;
    check: DocCheck;
    gapCount: number;
    gap: string | null;
  };
  invoice: {
    state: "non_connecte" | "aucune_facture" | "lignes_absentes" | "compare";
    title: string;
    amountTtc: string | null;
    check: DocCheck;
    gapCount: number;
    gap: string | null;
  };
  orderReceived: boolean;
  requested: string | null;
  credited: string | null;
}

const tone: Record<Status, "warning" | "info" | "success" | "neutral"> = {
  ecart: "warning",
  avoir: "info",
  traite: "neutral",
  a_completer: "neutral",
  conforme: "success",
};

const MISSING = <span className="text-xs text-muted">Donnée manquante</span>;

function DocStatus({ status, gapCount }: { status: DocCheck; gapCount: number }) {
  if (!status) return null;
  return (
    <Badge tone={status === "ok" ? "success" : status === "ecart" ? "warning" : "neutral"}>
      {status === "ok" ? "Conforme" : status === "ecart" ? `${gapCount} écart${gapCount > 1 ? "s" : ""}` : "À vérifier"}
    </Badge>
  );
}

const PAGE = 30;
/** Sur téléphone : intitulé à gauche, contenu à droite (une ligne par document) ; côte à côte dès la tablette. */
const DOC =
  "rounded-lg bg-muted/5 p-3 max-md:flex max-md:items-baseline max-md:justify-between max-md:gap-3 max-md:py-2";
const DOC_BODY = "max-md:text-right";

export function OrderCards({ rows, canManage }: { rows: OrderControlView[]; canManage: boolean }) {
  const [limit, setLimit] = useRetrouve("commandes", PAGE);
  const n = useStaged(Math.min(rows.length, limit), 20, 100);
  const rest = rows.length - limit;
  return (
    <>
      <ul className="space-y-3">
        {rows.slice(0, n).map((r) => (
          <OrderCard key={r.orderId} r={r} canManage={canManage} />
        ))}
      </ul>
      {rest > 0 && (
        <div className="mt-4 flex flex-col items-center gap-1 text-center">
          <p className="text-xs text-muted" data-control-shown>
            {limit} commandes affichées sur {rows.length}
          </p>
          <button
            type="button"
            className={buttonClass("secondary", "sm")}
            onClick={() => setLimit((l) => l + PAGE)}
            data-control-more
          >
            Afficher les {Math.min(PAGE, rest)} suivantes
          </button>
        </div>
      )}
    </>
  );
}

/** Une commande : commande, bon de livraison et facture Pennylane côte à côte (empilés sur téléphone, sans défilement de côté). */
const OrderCard = memo(function OrderCard({ r, canManage }: { r: OrderControlView; canManage: boolean }) {
  const noInvoice = r.invoice.state === "non_connecte" || r.invoice.state === "aucune_facture";
  // Tours 19 et 30 (C03-174, C03-202) : au téléphone, une commande sans aucun document tient dans un seul cadre de deux lignes.
  const bothMissing = r.bl.state === "absent" && noInvoice;
  const doc = bothMissing ? `${DOC} max-md:hidden` : DOC;
  return (
    <li className="rounded-xl border border-border bg-surface p-4 max-md:p-3" data-order-control={r.status}>
      {/* Dès la tablette, le bon, sa date et son état tiennent sur une ligne (C03-246). */}
      <div className="mb-3 max-md:mb-2 md:flex md:items-center md:justify-between md:gap-4">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <Link
            href={`/achats/commandes/${r.orderId}`}
            // Au doigt, le lien fait au moins 44 px de haut (remarque du fil Achats, 21/12).
            className="inline-flex items-center font-semibold text-accent hover:underline pointer-coarse:min-h-11"
          >
            {/* Le numéro de commande reste entier : il se coupait à un tiret au téléphone (tour 87). */}
            <span>
              {r.supplier} · <span className="whitespace-nowrap">{r.order}</span>
            </span>
          </Link>
        </div>
        {/* L'état sur la ligne de la date : une ligne de moins par commande au téléphone. */}
        <div className="flex flex-wrap items-center gap-2 md:max-w-[60%] md:shrink-0">
          <p className="min-w-0 flex-1 text-xs text-muted">{r.sub}</p>
          {r.gap && (
            <span
              className="num text-sm font-semibold text-warning"
              title={
                r.gapFromInvoice
                  ? "Facturé plus cher que dû, d'après la facture Pennylane"
                  : "Livré plus cher que commandé, d'après le bon de livraison"
              }
            >
              +{r.gap} HT
            </span>
          )}
          <Badge tone={tone[r.status]}>{r.label}</Badge>
        </div>
      </div>
      <div className="grid gap-1.5 md:grid-cols-3 md:gap-3">
        <div className={doc}>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Commande</p>
          <div className={DOC_BODY}>
            <p className="num mt-1 text-sm">
              Commandé : {r.ordered} HT
              {r.orderedUnpriced && <span className="block text-xs text-warning">{r.orderedUnpriced}</span>}
            </p>
            <p className="num text-sm">
              Reçu : {r.received ? `${r.received} HT` : <span className="text-xs text-muted">réception à valider</span>}
              {r.received && r.unpriced && <span className="block text-xs text-warning">{r.unpriced}</span>}
            </p>
          </div>
        </div>
        {bothMissing && (
          <div className="rounded-lg bg-muted/5 px-3 py-2 md:hidden" data-both-missing>
            <p className="num text-sm">
              {r.received
                ? `Commandé ${r.ordered} · reçu ${r.received} HT`
                : `Commandé ${r.ordered} HT · réception à valider`}
              {(r.unpriced || r.orderedUnpriced) && (
                <span className="block text-xs text-warning">{r.unpriced || `commandé ${r.orderedUnpriced}`}</span>
              )}
            </p>
            <p className="text-xs text-muted">
              Donnée manquante :{" "}
              {r.invoice.state === "non_connecte"
                ? "pas de photo du bon, Pennylane non connecté"
                : "ni photo du bon, ni facture"}
            </p>
          </div>
        )}
        <div className={doc}>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Bon de livraison</p>
          {r.bl.state === "absent" ? (
            <p className={`mt-1 text-sm ${DOC_BODY}`}>
              {MISSING}
              <span className="block text-xs text-muted">pas encore photographié</span>
            </p>
          ) : r.bl.state === "echec" ? (
            <p className={`mt-1 text-sm text-danger ${DOC_BODY}`}>Illisible, à reprendre en photo</p>
          ) : (
            <div className={`mt-1 space-y-1 text-sm ${DOC_BODY}`}>
              <p>{r.bl.number ? `BL n° ${r.bl.number}` : "BL lu"}</p>
              <DocStatus status={r.bl.check} gapCount={r.bl.gapCount} />
              {r.bl.gap && <p className="num text-xs text-warning">livré plus cher : +{r.bl.gap} HT</p>}
            </div>
          )}
          {r.bl.state !== "absent" && (
            <Link
              href={`/achats/commandes/${r.orderId}#bon-de-livraison`}
              className="-mb-2 inline-block py-2 text-xs font-medium text-accent underline"
            >
              Voir la photo
            </Link>
          )}
        </div>
        <div className={doc}>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Facture Pennylane</p>
          {r.invoice.state === "non_connecte" ? (
            <p className={`mt-1 text-sm ${DOC_BODY}`}>
              {MISSING}
              <span className="block text-xs text-muted">Pennylane non connecté</span>
            </p>
          ) : r.invoice.state === "aucune_facture" ? (
            <p className={`mt-1 text-sm ${DOC_BODY}`}>
              {MISSING}
              <span className="block text-xs text-muted">pas encore reçue</span>
            </p>
          ) : (
            <div className={`mt-1 space-y-1 text-sm ${DOC_BODY}`}>
              <p>{r.invoice.title}</p>
              <p className="num">{r.invoice.amountTtc ? `${r.invoice.amountTtc} TTC` : MISSING}</p>
              {r.invoice.state === "lignes_absentes" ? (
                <p className="text-xs text-muted">détail des lignes absent</p>
              ) : !r.orderReceived ? (
                <p className="text-xs text-muted">comparée après la réception</p>
              ) : (
                <DocStatus status={r.invoice.check} gapCount={r.invoice.gapCount} />
              )}
              {r.invoice.gap && <p className="num text-xs text-warning">facturé en trop : +{r.invoice.gap} HT</p>}
            </div>
          )}
        </div>
      </div>
      {(r.requested || r.status === "ecart") && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <span>
            {r.requested && (
              <>
                Avoir demandé {r.requested} HT
                {r.credited ? ` · obtenu ${r.credited} HT` : ""}.{" "}
              </>
            )}
          </span>
          {r.status === "ecart" &&
            canManage &&
            (r.orderReceived ? (
              <Link href={`/achats/avoirs/nouvelle?commande=${r.orderId}`} className={buttonClass("primary", "sm")}>
                Demander l&apos;avoir
              </Link>
            ) : (
              <Link href={`/achats/commandes/${r.orderId}`} className={buttonClass("secondary", "sm")}>
                Valider la réception
              </Link>
            ))}
        </div>
      )}
    </li>
  );
});
