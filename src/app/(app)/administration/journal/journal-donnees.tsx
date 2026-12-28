/** Journal et données : mes données et contrôle du journal. */
import { Archive, Clock, DoorClosed, ShieldAlert, ShieldCheck } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { ActionForm } from "@/components/ui/action-form";
import { verifyAuditChainAction } from "../member-actions";
import { lastChainCheck } from "@/lib/services/core/audit-chain";
import { buttonClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { SettingsDisclosure, SettingsGroup, SettingsLink } from "@/components/ui/settings-list";
import { ASSISTANCE_BLOCKED } from "@/lib/services/core/assistance-guard";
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
    <div className={`mb-6 grid items-start gap-6 ${mayDelete ? "xl:grid-cols-2" : ""}`}>
      {mayDelete && (
        <SettingsGroup title="Mes données" data-my-data>
          {s.assistance ? (
            <SettingsDisclosure icon={Archive} label="Tout télécharger (ZIP)" data-export-reserve>
              <p className="text-sm text-muted">{ASSISTANCE_BLOCKED}</p>
            </SettingsDisclosure>
          ) : (
            <SettingsLink
              href="/administration/donnees/export"
              download
              icon={Archive}
              label="Tout télécharger (ZIP)"
              hint="Toutes vos données, photos et documents compris"
              data-export-all
            />
          )}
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
      {/* Une ligne comme les autres réglages (C07-142) : le résultat se lit d'un coup d'œil, la vérification s'ouvre dessous. */}
      <SettingsDisclosure
        icon={night && !night.ok ? ShieldAlert : ShieldCheck}
        label={
          <span
            className={night && !night.ok ? "text-danger" : undefined}
            data-audit-night={night ? (night.ok ? "ok" : "ko") : "none"}
          >
            {!night ? "Contrôle chaque nuit" : night.ok ? "Chaîne intacte" : "Chaîne rompue : prévenez l'exploitant"}
          </span>
        }
        hint={
          !night
            ? "Pas encore fait"
            : night.ok
              ? `Nuit du ${SHORT.format(night.checkedAt)}, ${pluriel(night.lines.toLocaleString("fr-FR"), "ligne")}`
              : `Nuit du ${SHORT.format(night.checkedAt)} : ${night.reason}${night.brokenSeq !== null ? ` (ligne n° ${night.brokenSeq})` : ""}`
        }
      >
        <ActionForm
          action={verifyAuditChainAction}
          submit="Vérifier l'intégrité du journal"
          pending="Vérification…"
          className="space-y-3"
          buttonClass={buttonClass("secondary", "sm")}
        />
      </SettingsDisclosure>
    </SettingsGroup>
  );
}
