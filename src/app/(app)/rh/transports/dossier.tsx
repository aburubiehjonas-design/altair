/** Navigo et transports : abonnements d'un salarié, à vérifier ou à supprimer. */
import Link from "next/link";
import { type BoardRow } from "@/lib/services/team/transport";
import "@/components/ui/phone-cards.css";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Input, Label } from "@/components/ui/primitives";
import { deletePassAction, refusePassAction, validatePassAction } from "./actions";
import { btn, euros, fr, type Adresse } from "./commun";

/** Panneau ouvert sous le tableau. */
export function Dossier({
  sel,
  sensitive,
  canManage,
  href,
}: {
  sel: BoardRow;
  sensitive: boolean;
  canManage: boolean;
  href: Adresse;
}) {
  return (
    <div id="panneau" className="mt-4 rounded-tile border border-border bg-surface-2/40 p-4" data-transport-panel>
      <div className="mb-3 flex items-center justify-between">
        <p className="font-semibold">{sel.name}</p>
        <Link href={href({ salarie: null })} scroll={false} className="text-sm text-muted hover:text-fg">
          Fermer
        </Link>
      </div>
      {!sel.passes.length && <p className="text-sm text-muted">Aucun abonnement enregistré.</p>}
      <ul className="space-y-3">
        {sel.passes
          .slice()
          .reverse()
          .map((p) => (
            <Abonnement key={p.id} p={p} sensitive={sensitive} canManage={canManage} />
          ))}
      </ul>
    </div>
  );
}

/** Un titre : dates, prix, justificatif et état. */
function Abonnement({
  p,
  sensitive,
  canManage,
}: {
  p: BoardRow["passes"][number];
  sensitive: boolean;
  canManage: boolean;
}) {
  return (
    <li className="rounded-tile border border-border bg-surface p-3" data-pass={p.review}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <b>{p.label}</b>
        <span>
          {fr(p.coverStart)} → {fr(p.coverEnd)}
        </span>
        {p.amount && (
          <span className="num">
            {euros(p.amount.replace(/(\.\d\d)\d+$/, "$1"))} · {p.rate?.replace(/\.00$/, "")} %
          </span>
        )}
        <Badge tone={p.review === "valide" ? "success" : p.review === "refuse" ? "danger" : "warning"}>
          {p.review === "valide" ? "Vérifié" : p.review === "refuse" ? "Refusé" : "À vérifier"}
        </Badge>
        <span className="text-xs text-muted">
          {p.source === "salarie" ? "déposé par le salarié" : "saisi par la direction"}
        </span>
        {p.fileId && (
          <a
            href={`/fichiers/${p.fileId}`}
            target="_blank"
            rel="noreferrer"
            className="text-xs font-semibold underline"
          >
            Voir le justificatif
          </a>
        )}
      </div>
      {p.refusalReason && <p className="mt-1 text-xs text-danger">Motif : {p.refusalReason}</p>}
      {canManage && p.review === "a_verifier" && <Controle p={p} sensitive={sensitive} />}
      {canManage && p.review !== "a_verifier" && (
        <ActionForm
          action={deletePassAction}
          hidden={{ passId: p.id }}
          submit="Supprimer"
          confirm="Supprimer cet abonnement ? Le justificatif reste dans le dossier du salarié."
          className="mt-2 space-y-0"
        />
      )}
    </li>
  );
}

/** Valider avec le prix et le taux, ou refuser avec un motif. */
function Controle({ p, sensitive }: { p: BoardRow["passes"][number]; sensitive: boolean }) {
  return (
    <div className="mt-3 grid gap-3 md:grid-cols-2">
      <ActionForm
        action={validatePassAction}
        hidden={{ passId: p.id }}
        submit="Valider"
        className="flex flex-wrap items-end gap-2"
      >
        <div>
          <Label htmlFor={`a-${p.id}`}>Prix</Label>
          <Input
            id={`a-${p.id}`}
            name="amount"
            defaultValue={p.amount?.replace(/(\.\d\d)\d+$/, "$1").replace(".", ",") ?? ""}
            inputMode="decimal"
            placeholder={sensitive ? undefined : "Inchangé"}
            className="w-24"
          />
        </div>
        {/* Le taux enregistré est caché à ce rôle : proposer 50 % le remplaçait (C02-136). */}
        {sensitive && (
          <div>
            <Label htmlFor={`r-${p.id}`}>Taux %</Label>
            <Input id={`r-${p.id}`} name="rate" defaultValue={p.rate?.replace(/\.00$/, "") ?? "50"} className="w-16" />
          </div>
        )}
      </ActionForm>
      <ActionForm
        action={refusePassAction}
        hidden={{ passId: p.id }}
        submit="Refuser"
        buttonClass={`${btn} border border-ko-line text-ko`}
        className="flex flex-wrap items-end gap-2"
      >
        <div className="min-w-48 flex-1">
          <Label htmlFor={`m-${p.id}`} required>
            Motif (vu par le salarié)
          </Label>
          <Input id={`m-${p.id}`} name="reason" maxLength={300} placeholder="Ex. nom illisible" />
        </div>
      </ActionForm>
    </div>
  );
}
