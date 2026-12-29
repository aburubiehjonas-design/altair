/** Sous les documents : signatures de planning, bulletins de paie et dossier numérique. */
import { PhoneTable } from "@/components/ui/phone-table";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { FileText, FolderCheck, Plus, Receipt } from "lucide-react";
import { ActionForm } from "@/components/ui/action-form";
import { Badge } from "@/components/ui/primitives";
import { deleteFileAction } from "../space-actions";
import { EnvoiParEmail, envoyeLe } from "./envoi-email";
import { EmptyRows, Section, softTable } from "./fiche-parts";
import { type DonneesDocuments, small, fr } from "./documents-donnees";

/** v0.272 : journal de preuve des signatures de planning (une signature gardée, apposée à chaque clic). */
export function SignaturesPlanning({ v }: { v: DonneesDocuments }) {
  const { planningLog, seesProof } = v;
  return (
    <>
      {planningLog.length > 0 && (
        <Section icon={<FileText />} title="Signatures de planning">
          <p className="mb-3 text-xs text-muted">
            {seesProof
              ? "Preuve de chaque signature : compte connecté, date et heure, adresse IP, appareil et empreinte des horaires signés."
              : "Date et heure de chaque signature, et empreinte des horaires signés. Le compte et l'appareil sont réservés à la direction et aux RH."}
          </p>
          <div className="overflow-x-auto" data-planning-signature-log>
            <PhoneTable className={softTable}>
              <thead>
                <tr>
                  <th>Période</th>
                  <th>Signé le</th>
                  {seesProof && (
                    <>
                      <th>Compte</th>
                      <th>Adresse IP</th>
                      <th>Appareil</th>
                    </>
                  )}
                  <th>Empreinte</th>
                </tr>
              </thead>
              <tbody>
                {planningLog.map((l) => (
                  <tr key={l.period + l.start}>
                    <td className="first-letter:uppercase">{l.label}</td>
                    <td className="num text-xs">
                      {l.signedAt.toLocaleString("fr-FR", {
                        timeZone: "Europe/Paris",
                        dateStyle: "short",
                        timeStyle: "medium",
                      })}
                    </td>
                    {seesProof && (
                      <>
                        <td className="text-xs">{l.account ?? "-"}</td>
                        <td className="num text-xs">{l.ip ?? "-"}</td>
                        <td className="max-w-[220px] truncate text-xs" title={l.userAgent ?? undefined}>
                          {l.userAgent ?? "-"}
                        </td>
                      </>
                    )}
                    <td className="num text-xs" title={l.hash}>
                      {l.hash.slice(0, 12)}…
                    </td>
                  </tr>
                ))}
              </tbody>
            </PhoneTable>
          </div>
        </Section>
      )}
    </>
  );
}

/** Déposés chaque mois, retrouvés par le salarié dans son espace. */
export function Bulletins({ v }: { v: DonneesDocuments }) {
  const { e, canManage, canSensitive, base, payslips } = v;
  return (
    <Section
      icon={<Receipt />}
      title="Bulletins de paie"
      action={
        canManage ? (
          <Link
            href={`${base}&fenetre=importer&categorie=bulletin`}
            scroll={false}
            className="inline-flex h-10 items-center gap-2 rounded-full border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:bg-surface-2"
          >
            <Plus className="h-4 w-4" aria-hidden /> Déposer un bulletin
          </Link>
        ) : undefined
      }
    >
      <div className="overflow-x-auto">
        <PhoneTable className={softTable}>
          <thead>
            <tr>
              <th>Document</th>
              <th>Mois</th>
              <th>Date de dépôt</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {payslips.map((f) => (
              <tr key={f.id}>
                <td>
                  <span className="font-medium">{f.title}</span>
                  {v.mailed.has(f.id) && <span className="block text-xs text-muted">{envoyeLe(v, f.id, "")}</span>}
                </td>
                <td className="num text-xs">{f.period ? f.period.split("-").reverse().join("/") : "-"}</td>
                <td className="num text-xs">{fr(f.createdAt)}</td>
                <td>
                  <div className="flex flex-wrap gap-1.5">
                    <a href={`/fichiers/${f.id}`} target="_blank" rel="noopener" className={small}>
                      Voir
                    </a>
                    <EnvoiParEmail v={v} file={f} />
                    {canManage && (
                      <ActionForm
                        action={deleteFileAction}
                        hidden={{ fileId: f.id, employeeId: e.id }}
                        submit="Supprimer"
                        confirm="Supprimer ce bulletin ? Il disparaît du dossier et ne peut pas être récupéré : le salarié ne pourra plus l'ouvrir dans ALTAIR."
                        className="space-y-1"
                        buttonClass={small}
                      />
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </PhoneTable>
        {!payslips.length && (
          <EmptyRows title="Aucun bulletin de paie">
            Les bulletins viennent du logiciel de paie : déposez-les ici chaque mois, le salarié les retrouve dans son
            espace.
            {canSensitive && (
              <>
                {" "}
                Pour toute l&apos;équipe d&apos;un coup :{" "}
                <LienIci href="/rh/bulletins" className="font-semibold text-accent underline">
                  RH › Bulletins de paie
                </LienIci>
                .
              </>
            )}
          </EmptyRows>
        )}
      </div>
    </Section>
  );
}

/** Les pièces attendues et leur état. */
export function DossierNumerique({ v }: { v: DonneesDocuments }) {
  const { e, canManage, dossier, base } = v;
  return (
    <Section id="dossier" icon={<FolderCheck />} title="Dossier salarié numérique">
      <p className="mb-3 text-xs text-muted">
        Calculé à partir de la fiche, des fichiers et des signatures : liste indicative ALTAIR, à valider par un
        professionnel.
      </p>
      <div className="mb-3 flex items-center gap-3">
        <div
          className="h-2 flex-1 overflow-hidden rounded-full bg-surface-3"
          role="progressbar"
          aria-valuenow={dossier.pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Dossier complet"
        >
          <div
            className={`h-full ${dossier.pct === 100 ? "bg-success" : "bg-accent"}`}
            style={{ width: `${dossier.pct}%` }}
          />
        </div>
        <span className="text-sm font-medium">
          {dossier.done} / {dossier.total} pièces
        </span>
      </div>
      <ul className="divide-y divide-border">
        {dossier.items.map((it) => (
          <li key={it.code} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span>
              <span className="font-medium">{it.label}</span>
              <span className="block text-xs text-muted">{it.detail}</span>
            </span>
            <span className="flex items-center gap-2">
              {canManage && it.action === "fiche" && (
                <Link href={`/equipe/${e.id}?modifier=1`} className="text-xs text-accent hover:underline">
                  Compléter la fiche
                </Link>
              )}
              {canManage && it.action === "fichier" && (
                <Link href={`${base}&fenetre=importer`} scroll={false} className="text-xs text-accent hover:underline">
                  Déposer
                </Link>
              )}
              <Badge
                tone={
                  it.status === "ok"
                    ? "success"
                    : it.status === "alerte"
                      ? "warning"
                      : it.status === "manquant"
                        ? "danger"
                        : "neutral"
                }
              >
                {it.status === "ok"
                  ? "Présent"
                  : it.status === "alerte"
                    ? "À surveiller"
                    : it.status === "manquant"
                      ? "Manquant"
                      : "Réservé"}
              </Badge>
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
