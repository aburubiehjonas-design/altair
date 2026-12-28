import { deNom } from "@/lib/format/lieu";
import Link from "next/link";
import { cn } from "@/components/ui/cn";
import { ActionForm } from "@/components/ui/action-form";
import { SignaturePad } from "@/components/ui/signature-pad";
import { Alert, Input, Label, buttonClass } from "@/components/ui/primitives";
import type { employerSignatureInfo } from "@/lib/services/team/hr-documents";
import {
  deleteEmployerSignatureAction,
  deleteEmployerStampAction,
  saveEmployerInitialsAction,
  saveEmployerSignatureAction,
  saveEmployerStampAction,
} from "@/app/(app)/equipe/employeur/actions";
import { SharedCompanyNote } from "./shared-company-note";
import { StampInput } from "./stamp-input";

const small =
  "rounded-lg border border-border bg-surface px-2.5 py-1 text-xs font-semibold text-muted shadow-xs hover:border-danger hover:text-danger";

/** Titre d'une partie. Un seul bouton plein (la signature) ; paraphe et tampon ont un bouton discret (C07-106). */
const titre = "mb-1 text-sm font-semibold text-fg";

/**
 * Signataire de l'établissement (v0.286, maquette validée le 08/12) : président ou gérant qui signe, signature tracée une fois,
 * paraphe (initiales) et tampon de la société, apposés sur tous les documents RH générés.
 */
export function EmployerSignatory({
  establishmentId,
  info,
  locked = false,
  wide = false,
  mentionsHref,
}: {
  establishmentId: string;
  info: Awaited<ReturnType<typeof employerSignatureInfo>>;
  /** Lecture seule : la personne ne gère pas tous les établissements de la société (C13-022). */
  locked?: boolean;
  /** Page large : la signature à gauche, le paraphe et le tampon à droite (C07-146). */
  wide?: boolean;
  /** Où se saisit le représentant légal. Dans Réglages : l'onglet voisin, ouvert aussi sans RH & Planning (C07-179). */
  mentionsHref?: string;
}) {
  const who = info.representativeName ?? info.signerName;
  if (locked)
    return (
      <div className="space-y-3" data-employer-signatory="lecture">
        <p className="text-sm font-semibold text-fg">{who ?? "Représentant non renseigné"}</p>
        <p className="text-sm text-muted">
          Signature {info.dataUrl ? "enregistrée" : "non enregistrée"} · tampon{" "}
          {info.stampDataUrl ? "enregistré" : "non enregistré"}
        </p>
        <SharedCompanyNote />
      </div>
    );
  return (
    <div className="space-y-5" data-employer-signatory>
      <div className={wide ? "grid items-start gap-x-8 gap-y-5 xl:grid-cols-2" : "space-y-5"}>
        <div className="space-y-5">
          <div>
            <p className={titre}>Président ou gérant qui signe</p>
            {who ? (
              <p className="text-sm font-semibold text-fg">
                {who}
                {info.representativeTitle ? ` · ${info.representativeTitle}` : ""}
              </p>
            ) : (
              <p className="text-sm text-danger">
                Renseignez d&apos;abord le représentant légal dans les{" "}
                <Link href={mentionsHref ?? `/equipe/employeur?e=${establishmentId}`} className="underline">
                  mentions employeur
                </Link>
                .
              </p>
            )}
          </div>
          <div className="border-t border-border pt-5">
            <p className={titre}>Signature (tracée une fois)</p>
            {info.replacedSigner && (
              <div className="mb-3" data-signer-replaced>
                <Alert tone="warning" title={`Ancien signataire : ${info.replacedSigner}`}>
                  Sa signature n&apos;est plus apposée sur les documents. {who} doit tracer la sienne.
                </Alert>
              </div>
            )}
            <ActionForm
              key={`sig-${establishmentId}`}
              action={saveEmployerSignatureAction}
              hidden={{ establishmentId }}
              submit={info.dataUrl ? "Remplacer la signature" : "Enregistrer la signature"}
            >
              {/* Remis à zéro quand la signature enregistrée change : un ancien tracé ne se renvoie pas (C07-038). */}
              <SignaturePad
                key={info.dataUrl?.slice(-48) ?? "vide"}
                name="drawing"
                label={`Signature ${deNom(who ?? "votre représentant")}`}
                initial={info.dataUrl}
              />
            </ActionForm>
            {info.dataUrl && (
              <div className="mt-2">
                <ActionForm
                  action={deleteEmployerSignatureAction}
                  hidden={{ establishmentId }}
                  submit="Supprimer la signature"
                  confirm="Supprimer la signature de l'employeur ? Les prochains documents sortiront sans signature."
                  className="space-y-1"
                  buttonClass={small}
                />
              </div>
            )}
          </div>
        </div>
        <div className="space-y-5">
          <ActionForm
            action={saveEmployerInitialsAction}
            hidden={{ establishmentId }}
            submit="Enregistrer le paraphe"
            className={cn("space-y-2 border-t border-border pt-5", wide && "xl:border-t-0 xl:pt-0")}
            buttonClass={buttonClass("secondary", "sm")}
          >
            <Label htmlFor={`ini-${establishmentId}`}>Paraphe (automatique : initiales)</Label>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Input
                id={`ini-${establishmentId}`}
                name="initials"
                defaultValue={info.initialsCustom ? info.initials : ""}
                placeholder={info.autoInitials || "Ex. A.B."}
                maxLength={12}
                className="w-28 font-semibold"
                data-employer-initials
              />
              <span className="text-xs text-muted">Laissé vide : {info.autoInitials || "initiales du nom"}</span>
            </div>
          </ActionForm>
          <div className="border-t border-border pt-5">
            <p className={titre}>Tampon de la société (image PNG ou JPEG)</p>
            <ActionForm
              key={`stamp-${establishmentId}`}
              action={saveEmployerStampAction}
              hidden={{ establishmentId }}
              submit="Enregistrer le tampon"
              className="space-y-2"
              buttonClass={buttonClass("secondary", "sm")}
            >
              <StampInput key={info.stampDataUrl?.slice(-48) ?? "vide"} name="stamp" initial={info.stampDataUrl} />
            </ActionForm>
            {info.stampDataUrl && (
              <div className="mt-2">
                <ActionForm
                  action={deleteEmployerStampAction}
                  hidden={{ establishmentId }}
                  submit="Retirer le tampon"
                  confirm="Retirer le tampon ? Les prochains documents sortiront sans tampon."
                  className="space-y-1"
                  buttonClass={small}
                />
              </div>
            )}
          </div>
        </div>
      </div>
      <p className="text-xs text-muted">
        La signature et le tampon se placent sur chaque document avant de cliquer « Signer et tamponner ». Le paraphe
        figure en bas de chaque page des contrats et avenants, à côté de celui du salarié.
      </p>
    </div>
  );
}
