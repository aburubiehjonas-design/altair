import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { platformAccess } from "@/lib/services/platform/platform";
import { listTrames } from "@/lib/services/team/contract-trames";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, PageHeader, tableClass } from "@/components/ui/primitives";
import { deleteTrameAction, uploadTramesAction } from "./actions";
import { PlatformTabs, dateTimeFr, iconButton } from "../tabs";

export const metadata: Metadata = { title: "Administration ALTAIR · Contrats" };
export const dynamic = "force-dynamic";

/**
 * Trames de contrats de l'avocat (v0.271) : un CDI Word par poste de la liste, zones à compléter en rouge.
 * Les 21 trames sont intégrées (dossier `trames/cdi`) ; une nouvelle version déposée ici (zip ou .docx) remplace celle du poste, pour tous les restaurants.
 */
export default async function PlatformContractsPage() {
  const s = await requirePage();
  const access = await platformAccess(s.user.id);
  if (!access || (!access.admin && !access.poles.includes("rh"))) notFound();
  const rows = await listTrames(s.user.id);
  const done = rows.filter((r) => r.trame || r.builtIn).length;
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="contrats" admin={access.admin} poles={access.poles} />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Card>
          <CardTitle>
            Trames de CDI · {done} / {rows.length} postes
          </CardTitle>
          <p className="mb-3 text-sm text-muted">
            Sur un CDI de 35, 39 ou 42 h, ALTAIR remplit la trame du poste : zones rouges, durée, salaire, société et
            salarié. Sans trame, le modèle ALTAIR reste utilisé.
          </p>
          <div className="overflow-x-auto">
            <table className={tableClass} data-trames>
              <thead>
                <tr>
                  <th>N°</th>
                  <th>Poste</th>
                  <th>Classification</th>
                  <th>Trame</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.position} data-trame-poste={r.position}>
                    <td className="text-muted">{String(r.number).padStart(2, "0")}</td>
                    <td>
                      <p className="font-medium">{r.position}</p>
                      <p className="text-xs text-muted">{r.pole}</p>
                    </td>
                    <td className="text-xs">{r.expected}</td>
                    <td>
                      {r.trame ? (
                        <>
                          <Badge tone="success">Déposée</Badge>
                          <p className="mt-1 text-xs text-muted">
                            {r.trame.fileName} · {dateTimeFr(r.trame.uploadedAt)}
                          </p>
                          {r.trame.trameTitle !== r.position && (
                            <p className="text-xs text-muted">Intitulé de la trame : {r.trame.trameTitle}</p>
                          )}
                        </>
                      ) : r.builtIn ? (
                        <>
                          <Badge tone="success">Intégrée</Badge>
                          <p className="mt-1 text-xs text-muted">{r.builtIn.fileName}</p>
                        </>
                      ) : (
                        <Badge tone="neutral">Modèle ALTAIR</Badge>
                      )}
                    </td>
                    <td>
                      {(r.trame || r.builtIn) && (
                        <div className="flex gap-1.5">
                          <a
                            href={`/plateforme/contrats/trame?${new URLSearchParams({ poste: r.position }).toString()}`}
                            className={iconButton}
                          >
                            Word
                          </a>
                          {r.trame && (
                            <ActionForm
                              action={deleteTrameAction}
                              hidden={{ position: r.position }}
                              submit="Retirer"
                              pending="…"
                              buttonClass={iconButton}
                              className="space-y-0"
                              confirm={`Retirer la trame déposée pour ${r.position} ?`}
                            />
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card>
          <CardTitle>Déposer les trames</CardTitle>
          <ActionForm action={uploadTramesAction} submit="Déposer" pending="Contrôle des trames…" reset>
            <input
              type="file"
              name="files"
              multiple
              accept=".zip,.docx,application/zip,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              className="block w-full text-sm"
              aria-label="Zip ou fichiers Word des trames"
            />
            <p className="text-xs text-muted">
              Les 21 trames de l&apos;avocat sont déjà intégrées. Pour une nouvelle version : le zip ou des .docx ;
              ALTAIR reconnaît le poste écrit à l&apos;article 2, vérifie chaque zone rouge, et la trame déposée
              remplace celle du poste.
            </p>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
