/** Journal et données : mes données et contrôle du journal. */
import { Archive, Clock, DoorClosed } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { ActionForm } from "@/components/ui/action-form";
import { verifyAuditChainAction } from "../member-actions";
import { lastChainCheck } from "@/lib/services/core/audit-chain";
import { buttonClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { SettingsGroup, SettingsLink } from "@/components/ui/settings-list";
import { SHORT } from "./journal-commun";

type Session = Awaited<ReturnType<typeof requirePage>>;

export function MesDonnees({
  s,
  night,
  mayDelete,
}: {
  s: Session;
  night: Awaited<ReturnType<typeof lastChainCheck>>;
  mayDelete: boolean;
}) {
  return (
    <div className={`mb-6 grid gap-6 ${mayDelete ? "xl:grid-cols-2" : ""}`}>
      {mayDelete && (
        <SettingsGroup title="Mes données" data-my-data>
          <SettingsLink
            href="/administration/donnees/export"
            download
            icon={Archive}
            label="Tout télécharger (ZIP)"
            hint="Toutes vos données, photos et documents compris"
            data-export-all
          />
          <SettingsLink
            href="/administration/donnees/conservation"
            icon={Clock}
            label="Durées de conservation"
            data-retention-link
          />
          {s.ctx.role === "owner" && !s.org.isTest && (
            <SettingsLink
              href="/administration/fermer"
              icon={DoorClosed}
              label={
                <span className="text-danger">
                  {s.org.closureRequestedAt ? "Fermeture prévue…" : "Fermer le compte du restaurant…"}
                </span>
              }
              data-close-account
            />
          )}
        </SettingsGroup>
      )}
      <ControleJournal night={night} />
    </div>
  );
}

function ControleJournal({ night }: { night: Awaited<ReturnType<typeof lastChainCheck>> }) {
  return (
    <SettingsGroup title="Contrôle du journal" data-audit-integrity>
      <div className="px-4 py-4">
        <p className="mb-3 text-meta text-muted" data-audit-night={night ? (night.ok ? "ok" : "ko") : "none"}>
          {!night ? (
            "Contrôle automatique chaque nuit : pas encore fait."
          ) : night.ok ? (
            <>
              Contrôle de la nuit du {SHORT.format(night.checkedAt)} : chaîne intacte,{" "}
              {pluriel(night.lines.toLocaleString("fr-FR"), "ligne")}.
            </>
          ) : (
            <span className="font-semibold text-danger">
              Contrôle de la nuit du {SHORT.format(night.checkedAt)} : {night.reason}
              {night.brokenSeq !== null ? ` (ligne n° ${night.brokenSeq})` : ""}. Prévenez l&apos;exploitant.
            </span>
          )}
        </p>
        <ActionForm
          action={verifyAuditChainAction}
          submit="Vérifier l'intégrité du journal"
          pending="Vérification…"
          className="space-y-3"
          buttonClass={buttonClass("secondary", "sm")}
        />
      </div>
    </SettingsGroup>
  );
}
