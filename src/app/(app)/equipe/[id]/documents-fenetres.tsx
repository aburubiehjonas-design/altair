/** Les fenêtres « Générer un document » et « Importer un document ». */

import Link from "next/link";
import { FILE_CATEGORIES } from "@/lib/services/team/employee-fichiers";
import { signableFor, signatureFileCategory } from "@/lib/services/team/signatures";
import { SETTLEMENT_LINES, WARNING_KINDS } from "@/lib/team/templates";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Input, Label, Select, fileInputClass } from "@/components/ui/primitives";
import { uploadFileAction } from "../space-actions";
import { GenerateDocumentForm, type DocModel } from "./document-form";
import { Modal } from "./fiche-parts";
import { AVIS_HORS_HCR, horsHcr } from "@/lib/structure/identifiers";
import { type DonneesDocuments } from "./documents-donnees";

const mentionsEmployeur = (establishmentId: string) =>
  `/administration/etablissements/${establishmentId}?onglet=employeur`;

/** Où se saisit une information manquante : établissement, contrat ou fiche du salarié. */
function ouCompleter(e: DonneesDocuments["e"], m: string, contractId: string | null) {
  const label = m.replace(/\s*\(Réglages › Mes restaurants\)/, "");
  if (/Durée hebdomadaire|Rémunération du contrat|^Répartition des heures/.test(m))
    return {
      label,
      href: contractId
        ? `/equipe/${e.id}?onglet=contrats&fenetre=corriger&contrat=${contractId}`
        : `/equipe/${e.id}?onglet=contrats`,
    };
  if (/du salarié/.test(m)) return { label, href: `/equipe/${e.id}?onglet=informations&modifier=1` };
  if (/SIRET|Adresse de l'établissement|Ville de l'établissement/.test(m))
    return { label, href: `/administration/etablissements/${e.establishmentId}` };
  return { label, href: mentionsEmployeur(e.establishmentId) };
}

/** Les modèles proposés, avec ce qui manque pour chacun. */
function modelesProposes({ e, docs, mail }: Pick<DonneesDocuments, "e" | "docs" | "mail">): DocModel[] {
  // Salarié parti : les papiers de sortie d'abord, au lieu de les chercher sous le contrat et l'avertissement.
  const exitFirst = (d: { kind: string }) => (["solde_tout_compte", "certificat"].includes(d.kind) ? 0 : 1);
  const sorted = e.archivedAt ? [...docs].sort((a, b) => exitFirst(a) - exitFirst(b)) : docs;
  return sorted.map((d) => ({
    value: `${d.kind}~${d.contractId ?? ""}`,
    kind: d.kind,
    contractId: d.contractId,
    label: d.label,
    detail: d.detail,
    ready: !d.blocked && !d.missing.length,
    reason: d.blocked ?? (d.missing.length ? `À compléter : ${d.missing.join(" ; ")}` : null),
    fixes: d.blocked ? [] : d.missing.map((m) => ouCompleter(e, m, d.contractId)),
    needsInput: !!d.needsInput,
    signable: !!mail && mail !== "limite" && !!e.email && signableFor(d.kind, !!e.archivedAt),
    category: signatureFileCategory(d.kind),
    docx: !!d.docx,
  }));
}

/** Modèles ALTAIR remplis avec la fiche. */
export function FenetreGenerer({ v }: { v: DonneesDocuments }) {
  const { e, canManage, sp, today, idcc, marks, base, missingAny } = v;
  const models = v.sp.fenetre === "generer" ? modelesProposes(v) : [];
  const mentions = mentionsEmployeur(v.e.establishmentId);
  return (
    <>
      {sp.fenetre === "generer" && canManage && (
        <Modal title="Générer un document" closeHref={base} wide>
          {/* Audit juridique J-03 (v0.605) : ALTAIR fournit des modèles, le restaurant reste seul responsable de ses contrats. */}
          <p className="mb-3 text-xs text-muted" data-modele-a-verifier>
            Modèle à vérifier avant signature : ALTAIR ne donne pas de conseil juridique, faites-le relire par votre
            conseil en cas de doute.
          </p>
          {horsHcr(idcc) && (
            <div className="mb-3" data-hors-hcr>
              <Alert tone="warning" title={`Votre restaurant est réglé sur la convention IDCC ${idcc}.`}>
                {AVIS_HORS_HCR}{" "}
                <Link
                  href={`/administration/etablissements/${e.establishmentId}?onglet=employeur#trames-contrat`}
                  className="underline"
                >
                  Déposer une trame
                </Link>
              </Alert>
            </div>
          )}
          {models.length ? (
            <GenerateDocumentForm
              employeeId={e.id}
              models={models}
              categories={FILE_CATEGORIES}
              warningKinds={WARNING_KINDS}
              settlementLines={SETTLEMENT_LINES}
              today={today}
              marks={marks}
            />
          ) : (
            <p className="text-sm text-muted">
              Saisissez d&apos;abord un contrat (onglet Contrats) : les modèles se remplissent avec la fiche et le
              contrat.
            </p>
          )}
          {missingAny && (
            <p className="mt-3 text-xs text-muted">
              Un modèle grisé attend une information : cliquez l&apos;information manquante pour la compléter, ou ouvrez
              les{" "}
              <Link href={mentions} className="text-accent hover:underline">
                mentions employeur de l&apos;établissement
              </Link>{" "}
              (Réglages › Mes restaurants).
            </p>
          )}
          <p className="mt-3 text-xs text-muted">
            Modèles repris de vos contrats et courriers, remplis avec la fiche et les mentions employeur : faites-les
            relire une fois par votre expert-comptable.
          </p>
        </Modal>
      )}
    </>
  );
}

/** Un fichier PDF ou une image, bulletin compris. */
export function FenetreImporter({ v }: { v: DonneesDocuments }) {
  const { e, canManage, sp, canSensitive, base } = v;
  return (
    <>
      {sp.fenetre === "importer" && canManage && (
        <Modal title="Importer un document" closeHref={base}>
          <ActionForm
            action={uploadFileAction}
            uneFois
            hidden={{ employeeId: e.id }}
            submit="Importer le document"
            pending="Envoi…"
            reset
            buttonClass="inline-flex h-10 items-center rounded-full bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="f-cat" required>
                  Type de document
                </Label>
                <Select id="f-cat" name="category" defaultValue={sp.categorie === "bulletin" ? "bulletin" : "autre"}>
                  {FILE_CATEGORIES.filter((c) => c.code !== "sante" || canSensitive).map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="f-period">Mois (bulletin)</Label>
                <Input id="f-period" name="period" type="month" />
              </div>
            </div>
            <div>
              <Label htmlFor="f-title">Nom du document</Label>
              <Input id="f-title" name="title" maxLength={120} placeholder="Automatique pour un bulletin" />
            </div>
            <div>
              <Label htmlFor="f-file" required>
                Fichier (PDF ou image, 5 Mo maximum)
              </Label>
              <Input
                id="f-file"
                name="file"
                type="file"
                accept="application/pdf,image/jpeg,image/png,image/webp"
                required
                className={fileInputClass}
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="hidden" /> Ne pas montrer ce fichier au salarié
            </label>
          </ActionForm>
        </Modal>
      )}
    </>
  );
}
