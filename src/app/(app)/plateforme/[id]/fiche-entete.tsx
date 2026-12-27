import { Pencil } from "lucide-react";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Input } from "@/components/ui/primitives";
import { PACK_LABEL } from "@/lib/modules/packs";
import { renameClientAction } from "../actions";
import { AdminDialog } from "../admin-dialog";
import { AssistButton } from "../assist-button";
import { dateFr } from "../tabs";
import type { FicheClient } from "./fiche-donnees";

/** Nom du client, son état et le bouton pour se connecter à sa place. */
export function EnTete({ c, packs, owner, protectedOrg }: Pick<FicheClient, "c" | "packs" | "owner" | "protectedOrg">) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4" data-fiche-entete>
      <div className="min-w-0">
        <div className="flex items-center gap-1">
          <h2 className="text-xl font-semibold leading-tight tracking-[-0.02em] text-fg">{c.name}</h2>
          <AdminDialog
            id="renommer"
            title={`Renommer « ${c.name} »`}
            triggerLabel="Renommer"
            triggerClass="grid h-9 w-9 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"
            trigger={<Pencil className="h-4 w-4" aria-hidden />}
          >
            <ActionForm action={renameClientAction} hidden={{ organizationId: c.id }} submit="Renommer" pending="…">
              <label htmlFor="pf-name" className="mb-1 block text-xs font-medium text-muted">
                Nouveau nom
              </label>
              <Input id="pf-name" name="name" defaultValue={c.name} required minLength={2} maxLength={80} />
            </ActionForm>
          </AdminDialog>
        </div>
        <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-sm text-muted">
          {c.suspendedAt ? <Badge tone="danger">Suspendu</Badge> : <Badge tone="success">Ouvert</Badge>}
          {c.eraseOn && (
            <Badge tone="danger" className="whitespace-normal!">
              {c.closureByClient ? "Fermeture demandée par le client, effacé le" : "Effacé le"} {dateFr(c.eraseOn)}
            </Badge>
          )}
          {c.isTest && <Badge tone="info">Compte ALTAIR</Badge>}
          {packs.map((p) => (
            <Badge key={p} tone="accent">
              {PACK_LABEL[p]}
            </Badge>
          ))}
          <span className="ml-1">Créé le {dateFr(c.createdAt)}</span>
        </p>
      </div>
      {!c.suspendedAt && !protectedOrg && owner && !owner.disabled && (
        <AssistButton
          organizationId={c.id}
          clientName={c.name}
          className="inline-flex h-11 items-center gap-2 rounded-btn bg-accent px-5 text-sm font-semibold text-white hover:bg-accent-strong"
        />
      )}
    </div>
  );
}
