/** Personnes parties qui ont travaillé sur la période : sans Mon planning, elles signent leur relevé d'heures par e-mail. */
import Link from "next/link";
import { ActionForm } from "@/components/ui/action-form";
import { buttonClass } from "@/components/ui/primitives";
import type { LeaverSheet } from "@/lib/services/team/papiers-depart";
import { sendLeaverSheetAction } from "./actions";

const mois = (m: string) =>
  new Date(`${m}-01T00:00:00Z`).toLocaleDateString("fr-FR", { timeZone: "UTC", month: "long", year: "numeric" });
const jour = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });

function etat(s: LeaverSheet) {
  if (s.status === "signe") return `Relevé signé${s.at ? ` le ${jour(s.at)}` : ""}`;
  if (s.status === "envoye") return `Relevé envoyé${s.at ? ` le ${jour(s.at)}` : ""}, pas encore signé`;
  if (s.status === "refuse") return "Relevé refusé : voyez le motif dans ses documents";
  return "Relevé pas encore envoyé";
}

export function SalariesPartis({ sheets }: { sheets: LeaverSheet[] }) {
  if (!sheets.length) return null;
  return (
    <section className="mt-6" data-signature-partis>
      <h2 className="text-base font-semibold text-fg">Partis de l&apos;équipe</h2>
      <p className="mb-2 text-sm text-muted">
        Leur accès est fermé : ils signent leur relevé d&apos;heures du mois par un lien reçu par e-mail.
      </p>
      <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
        {sheets.map((s) => (
          <li key={s.id} className="space-y-2 px-3 py-3 text-sm">
            <p className="font-medium text-fg">
              {s.name}
              <span className="block text-xs font-normal text-muted first-letter:uppercase">{mois(s.month)}</span>
              {s.email && <span className="block break-words text-xs font-normal text-muted">{s.email}</span>}
            </p>
            <p className="text-xs text-muted">{etat(s)}</p>
            {s.status === "signe" ? null : s.email ? (
              <ActionForm
                action={sendLeaverSheetAction}
                hidden={{ employeeId: s.id, month: s.month }}
                submit={s.status === "a_envoyer" ? "Envoyer le relevé à signer" : "Renvoyer le relevé à signer"}
                quoi={s.name}
                pending="Envoi…"
                uneFois
                className="space-y-2"
                buttonClass={buttonClass("secondary", "sm")}
              />
            ) : (
              <Link
                href={`/equipe/${s.id}?onglet=informations&modifier=1`}
                className="inline-flex min-h-11 items-center text-sm font-semibold text-accent underline"
              >
                Ajouter son adresse e-mail
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
