/** Le tableau des documents du salarié : filtre, demandes de signature en attente et fichiers. */
import { PhoneTable } from "@/components/ui/phone-table";
import Link from "next/link";
import { FileText, Plus } from "lucide-react";
import { FILE_CATEGORIES, fileCategoryLabel } from "@/lib/services/team/employee-fichiers";
import { SIGNATURE_STATUS_LABEL, signatureFileCategory } from "@/lib/services/team/signatures";
import { signatureEventLabel } from "@/lib/documents/sign";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Input, Select } from "@/components/ui/primitives";
import { deleteFileAction } from "../space-actions";
import { cancelSignatureAction, resendSignatureAction } from "../signature-actions";
import { EnvoiParEmail, envoyeLe } from "./envoi-email";
import { EmptyRows, Menu, Section, softTable } from "./fiche-parts";
import { pluriel } from "@/lib/format/pluriel";
import { type DonneesDocuments, small, fr } from "./documents-donnees";

/** Par type et par nom. */
function FiltreDocuments({ v }: { v: DonneesDocuments }) {
  const { e, sp, canSensitive, type, usedTypes } = v;
  return (
    <form method="get" action={`/equipe/${e.id}`} className="mb-4 flex flex-wrap gap-2" role="search">
      <input type="hidden" name="onglet" value="documents" />
      <Select name="type_doc" defaultValue={type} aria-label="Type de document" className="h-10 w-auto rounded-full">
        <option value="">
          Type de document ({usedTypes}/{FILE_CATEGORIES.length - 1})
        </option>
        {FILE_CATEGORIES.filter(
          (c) => c.code !== "bulletin" && c.code !== "entretien" && (c.code !== "sante" || canSensitive),
        ).map((c) => (
          <option key={c.code} value={c.code}>
            {c.label}
          </option>
        ))}
      </Select>
      <Input
        name="q_doc"
        type="search"
        defaultValue={sp.q_doc ?? ""}
        placeholder="Chercher un document"
        aria-label="Chercher un document"
        className="h-10 min-w-0 flex-1 rounded-full"
      />
      <button
        type="submit"
        className="inline-flex h-10 items-center rounded-full border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:bg-surface-2"
      >
        Filtrer
      </button>
    </form>
  );
}

/** Une demande de signature en attente, refusée ou annulée. Une fonction, pas un composant : le tableau en cartes du téléphone lit les vraies lignes. */
function ligneSignature(v: DonneesDocuments, x: DonneesDocuments["pending"][number]) {
  const { e, canManage } = v;
  const expired = x.status === "en_attente" && x.expiresAt < new Date();
  return (
    <tr key={x.id} data-signature-row>
      <td>
        <span className="font-medium">{x.title}</span>
        <span className="block text-xs text-muted">
          {x.signerEmail ? `envoyé à ${x.signerEmail}` : "envoyé au salarié"}
          {x.status === "en_attente" && x.events.length > 1
            ? ` · ${signatureEventLabel(x.events[x.events.length - 1]!.event).toLowerCase()}`
            : ""}
        </span>
        {x.refusalNote && <span className="block text-xs text-danger">Motif du refus : {x.refusalNote}</span>}
      </td>
      <td className="text-xs">{fileCategoryLabel(signatureFileCategory(x.kind))}</td>
      <td>
        <Badge tone={x.status === "en_attente" ? (expired ? "danger" : "warning") : "neutral"}>
          {expired ? "Lien expiré" : SIGNATURE_STATUS_LABEL[x.status]}
        </Badge>
      </td>
      <td className="num text-xs">{fr(x.createdAt)}</td>
      <td>
        <div className="flex flex-wrap gap-1.5">
          <a href={`/equipe/signatures/${x.id}`} target="_blank" rel="noopener" className={small}>
            Voir
          </a>
          {canManage && x.status === "en_attente" && (
            <>
              <ActionForm
                action={resendSignatureAction}
                hidden={{ id: x.id, employeeId: e.id }}
                submit="Renvoyer"
                pending="Envoi…"
                className="space-y-1"
                buttonClass={small}
              />
              <ActionForm
                action={cancelSignatureAction}
                hidden={{ id: x.id, employeeId: e.id }}
                submit="Annuler"
                pending="…"
                confirm="Annuler cette demande de signature ? Le lien envoyé au salarié ne fonctionnera plus. Vous pourrez refaire une demande."
                className="space-y-1"
                buttonClass={small}
              />
            </>
          )}
        </div>
      </td>
    </tr>
  );
}

/** Un document rangé, signé ou non. */
function ligneFichier(v: DonneesDocuments, f: DonneesDocuments["shown"][number]) {
  const { e, canManage, signedBy } = v;
  const sig = signedBy.get(f.id);
  return (
    <tr key={f.id}>
      <td>
        <span className="font-medium">{f.title}</span>
        {f.duplicateOfId && (
          <Badge tone="warning" className="ml-2" title="Même contenu qu'un fichier déjà déposé">
            Doublon
          </Badge>
        )}
        <span className="block text-xs text-muted">
          {Math.max(1, Math.round(f.size / 1024))} Ko
          {envoyeLe(v, f.id)}
          {!f.visibleToEmployee && " · non visible par le salarié"}
          {f.sensitivity !== "normal" ? ` · ${f.sensitivity === "restreint" ? "accès restreint" : "confidentiel"}` : ""}
        </span>
      </td>
      <td className="text-xs">{fileCategoryLabel(f.category)}</td>
      <td>
        {sig ? (
          <Badge tone="success">Signé le {sig.signedAt ? fr(sig.signedAt) : ""}</Badge>
        ) : (
          <span className="text-xs text-muted">-</span>
        )}
      </td>
      <td className="num text-xs">{fr(f.createdAt)}</td>
      <td>
        <div className="flex flex-wrap gap-1.5">
          {sig ? (
            <a href={`/equipe/signatures/${sig.id}`} target="_blank" rel="noopener" className={small}>
              Voir l&apos;exemplaire signé
            </a>
          ) : (
            <a href={`/fichiers/${f.id}`} target="_blank" rel="noopener" className={small}>
              Voir
            </a>
          )}
          <EnvoiParEmail v={v} file={f} />
          {canManage && (
            <ActionForm
              action={deleteFileAction}
              hidden={{ fileId: f.id, employeeId: e.id }}
              submit="Supprimer"
              confirm={
                sig
                  ? "Supprimer ce document signé ? Il disparaît du dossier et ne peut pas être récupéré ici. Gardez d'abord une copie de l'exemplaire signé."
                  : "Supprimer ce fichier ? Il disparaît du dossier et ne peut pas être récupéré. Téléchargez-le avant si vous en avez encore besoin."
              }
              className="space-y-1"
              buttonClass={small}
            />
          )}
        </div>
      </td>
    </tr>
  );
}

/** Tous les documents sauf les bulletins de paie. */
export function ListeDocuments({ v }: { v: DonneesDocuments }) {
  const { canManage, fileList, mail, base, type, q, shown, pending } = v;
  return (
    <Section
      id="signatures"
      icon={<FileText />}
      title="Documents"
      action={
        canManage ? (
          <Menu
            label="Ajouter un document"
            icon={<Plus className="h-4 w-4" aria-hidden />}
            testId="ajouter-document"
            items={[
              { href: `${base}&fenetre=generer`, label: "Générer un document" },
              { href: `${base}&fenetre=importer`, label: "Importer un document" },
            ]}
          />
        ) : undefined
      }
    >
      <FiltreDocuments v={v} />
      <div className="overflow-x-auto">
        <PhoneTable className={softTable}>
          <thead>
            <tr>
              <th>Document</th>
              <th>Type</th>
              <th>Signature</th>
              <th>Date</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {pending.map((x) => ligneSignature(v, x))}
            {shown.map((f) => ligneFichier(v, f))}
          </tbody>
        </PhoneTable>
        {!shown.length && !pending.length && (
          <EmptyRows title="Aucun document pour l'instant">
            {q || type
              ? "Aucun document ne correspond au filtre."
              : "Générez ou importez un document : il peut ensuite être signé en ligne."}
          </EmptyRows>
        )}
      </div>
      {fileList.hiddenCount > 0 && (
        <p className="mt-3 text-xs text-muted">
          {pluriel(fileList.hiddenCount, "document confidentiel réservé")} à la direction et aux RH.
        </p>
      )}
      {canManage && mail === "limite" && (
        <p className="mt-3 text-xs text-muted">
          Limite d&apos;envoi d&apos;e-mails atteinte pour le moment : la signature par e-mail revient dans
          l&apos;heure, au plus tard demain.
        </p>
      )}
      {canManage && !mail && (
        <p className="mt-3 text-xs text-muted">
          Pour faire signer par e-mail,{" "}
          <Link href="/equipe/emails" className="text-accent hover:underline">
            activez l&apos;envoi d&apos;e-mails
          </Link>
          .
        </p>
      )}
    </Section>
  );
}
