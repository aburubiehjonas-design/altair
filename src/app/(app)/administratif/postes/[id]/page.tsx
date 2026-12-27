import { RestaurantFiche } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Copy, FileDown, Pencil } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { SHEET_SECTIONS } from "@/lib/administratif/job-sheets";
import { getJobSheet, type SheetHolder, type SignState } from "@/lib/services/administratif/administratif-postes";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, buttonClass } from "@/components/ui/primitives";
import { NotFoundError } from "@/lib/errors";
import { loadScope } from "../../../scope-data";
import { AdminShell, linkButton } from "../../admin-shell";
import { MailOff } from "../../mail-off";
import { archiveSheetAction, sendSheetAction } from "../actions";

export const metadata: Metadata = { title: "Administratif · Fiche de poste" };
const day = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
const STATE: Record<SignState, { label: string; tone: "success" | "info" | "warning" | "danger" }> = {
  signee: { label: "Signée", tone: "success" },
  a_signer: { label: "En attente de signature", tone: "info" },
  ancienne: { label: "Ancienne version signée", tone: "warning" },
  refusee: { label: "Refusée", tone: "danger" },
  a_envoyer: { label: "À envoyer", tone: "warning" },
};

function Holder({ h, sheet, send }: { h: SheetHolder; sheet: string; send: boolean }) {
  const st = STATE[h.state];
  return (
    <li className="py-2.5" data-holder={h.name} data-state={h.state}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <Link
          href={`/equipe/${h.id}`}
          className="inline-flex min-h-11 items-center text-sm font-semibold hover:underline"
        >
          {h.name}
        </Link>
        <Badge tone={st.tone}>{st.label}</Badge>
      </div>
      {h.signedAt && (
        <p className="text-xs text-muted">
          Version {h.signedVersion} signée le {day(h.signedAt)}, rangée dans son dossier.
        </p>
      )}
      {h.state !== "signee" && !h.hasEmail && (
        <p className="text-xs text-muted">Ajoutez son e-mail sur sa fiche pour l&apos;envoyer.</p>
      )}
      {send && h.hasEmail && h.state !== "signee" && (
        <ActionForm
          action={sendSheetAction}
          uneFois
          hidden={{ id: sheet, employeeId: h.id }}
          submit={h.state === "a_signer" ? "Renvoyer" : "Envoyer à signer"}
          pending="Envoi…"
          buttonClass={buttonClass("secondary", "sm")}
          className="mt-1"
        />
      )}
    </li>
  );
}

/** Une fiche de poste (v0.801) : le texte, les salariés concernés et l'état de leur signature. */
export default async function SheetPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("compliance.view");
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const sheet = await getJobSheet(s.ctx, id).catch((e) => {
    if (e instanceof NotFoundError || e instanceof PermissionDeniedError) notFound();
    throw e;
  });
  const scope = await loadScope(s.ctx, { e: sheet.establishmentId }, { allowAll: false });
  const manage = hasPermission(s.ctx, "compliance.manage"),
    maySend = hasPermission(s.ctx, "team.manage"),
    send = maySend && sheet.mailReady;
  const q = `?e=${sheet.establishmentId}`;
  const due = (sheet.holders ?? []).filter((h) => h.hasEmail && (h.state === "a_envoyer" || h.state === "ancienne"));
  return (
    <AdminShell
      path="/administratif/postes"
      detail
      title={sheet.title}
      description={`${sheet.team} · version ${sheet.version}, modifiée le ${day(sheet.updatedAt)}.`}
      est={{ id: sheet.establishmentId }}
      ests={scope.establishments}
      actions={
        <>
          <a href={`/administratif/postes/${id}/pdf`} target="_blank" rel="noopener" className={linkButton()}>
            <FileDown className="h-4 w-4" aria-hidden />
            Imprimer ou télécharger
          </a>
          {manage && (
            <Link href={`/administratif/postes/${id}/modifier`} className={linkButton("primary")}>
              <Pencil className="h-4 w-4" aria-hidden />
              Modifier
            </Link>
          )}
        </>
      }
    >
      <RestaurantFiche id={sheet.establishmentId} />
      {sp.ok === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Fiche enregistrée.">
            {Number(sp.annulees) > 0 &&
              "L'ancien texte n'est plus à signer. Renvoyez la fiche aux salariés qui ne l'avaient pas encore signée."}
          </Alert>
        </div>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Card>
          {sheet.pdfName ? (
            <>
              <CardTitle>Fiche importée</CardTitle>
              <p className="break-words text-sm">{sheet.pdfName}</p>
              <p className="mt-1 text-sm text-muted">Le salarié lit et signe ce PDF.</p>
            </>
          ) : (
            <>
              {sheet.mission && (
                <>
                  <CardTitle>Mission</CardTitle>
                  <p className="text-sm leading-relaxed">{sheet.mission}</p>
                </>
              )}
              <div className="mt-5 grid gap-5 sm:grid-cols-2">
                {SHEET_SECTIONS.filter((x) => sheet.sections[x.code]?.length).map((x) => (
                  <section key={x.code}>
                    <h3 className="mb-1.5 text-sm font-semibold">{x.label}</h3>
                    <ul className="list-disc space-y-1 pl-5 text-sm">
                      {sheet.sections[x.code]!.map((l) => (
                        <li key={l}>{l}</li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            </>
          )}
          {manage && (
            <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-border pt-4">
              {!sheet.pdfName && (
                <Link href={`/administratif/postes/nouvelle${q}&copie=${id}`} className={linkButton()}>
                  <Copy className="h-4 w-4" aria-hidden />
                  Dupliquer pour un autre poste
                </Link>
              )}
              <ActionForm
                action={archiveSheetAction}
                hidden={{ id, establishmentId: sheet.establishmentId }}
                submit="Retirer cette fiche"
                pending="…"
                confirm={`Retirer la fiche « ${sheet.title} » ? Les exemplaires signés restent dans le dossier des salariés, les demandes de signature en attente sont annulées.`}
                buttonClass="inline-flex min-h-11 items-center px-3 text-sm font-semibold text-muted hover:text-danger"
              />
            </div>
          )}
        </Card>
        {sheet.holders && (
          <Card>
            <CardTitle>Salariés à ce poste ({sheet.holders.length})</CardTitle>
            {!sheet.holders.length ? (
              <p className="text-sm text-muted">
                Personne n&apos;a ce poste sur son contrat
                {sheet.positions.length ? ` (${sheet.positions.join(", ")})` : ""}.
              </p>
            ) : (
              <ul className="divide-y divide-border border-t border-border">
                {sheet.holders.map((h) => (
                  <Holder key={h.id} h={h} sheet={id} send={send} />
                ))}
              </ul>
            )}
            {sheet.moved.length > 0 && (
              <div className="mt-3 border-t border-border pt-3 text-sm" data-moved>
                <p className="text-muted">
                  N&apos;{sheet.moved.length > 1 ? "ont" : "a"} plus ce poste, mais la fiche est encore à signer.
                  Annulez la demande dans son dossier :
                </p>
                <ul>
                  {sheet.moved.map((m) => (
                    <li key={m.id}>
                      <Link
                        href={`/equipe/${m.id}?onglet=documents`}
                        className="inline-flex min-h-11 items-center font-semibold hover:underline"
                      >
                        {m.name}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {maySend && !sheet.mailReady && sheet.holders.some((h) => h.hasEmail && h.state !== "signee") && (
              <div className="mt-3">
                <MailOff can={hasPermission(s.ctx, "connect.manage")}>
                  La fiche part par e-mail, avec un code pour la signer.
                </MailOff>
              </div>
            )}
            {send && due.length > 1 && (
              <ActionForm
                action={sendSheetAction}
                uneFois
                hidden={{ id }}
                submit={`Envoyer aux ${due.length} salariés`}
                pending="Envoi…"
                confirm={`Envoyer la fiche à signer à ${due.map((h) => h.name).join(", ")} ?`}
                buttonClass={buttonClass("primary", "md") + " w-full"}
                className="mt-3"
              />
            )}
          </Card>
        )}
      </div>
    </AdminShell>
  );
}
