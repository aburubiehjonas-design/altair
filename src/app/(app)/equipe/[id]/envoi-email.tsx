/** « Envoyer par e-mail » : un document du dossier à une personne qui n'ouvre pas Mon planning (tour 190). */
import { ActionForm } from "@/components/ui/action-form";
import { canBeMailed } from "@/lib/services/team/papiers-depart";
import { mailFileAction } from "../space-actions";
import { type DonneesDocuments, small, fr } from "./documents-donnees";

/** « · envoyé par e-mail le 05/01/2027 », ou rien. */
export function envoyeLe(v: DonneesDocuments, fileId: string, sep = " · ") {
  const at = v.mailed.get(fileId);
  if (!at) return null;
  return sep ? `${sep}envoyé par e-mail le ${fr(at)}` : `Envoyé par e-mail le ${fr(at)}`;
}

export function EnvoiParEmail({
  v,
  file,
}: {
  v: DonneesDocuments;
  file: { id: string; title: string; category: string; visibleToEmployee: boolean };
}) {
  const { e, mailTo } = v;
  if (!mailTo || !canBeMailed(file.category)) return null;
  return (
    <ActionForm
      action={mailFileAction}
      hidden={{ fileId: file.id, employeeId: e.id, to: mailTo }}
      submit="Envoyer par e-mail"
      quoi={file.title}
      pending="Envoi…"
      uneFois
      confirm={`Envoyer « ${file.title} » en pièce jointe à ${mailTo} ? Vérifiez l'adresse : un e-mail parti ne se rattrape pas.${file.visibleToEmployee ? "" : " Ce document était marqué non visible par le salarié."}`}
      className="space-y-1"
      buttonClass={small}
    />
  );
}
