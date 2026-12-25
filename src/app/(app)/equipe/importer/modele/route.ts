import { requirePage } from "@/lib/auth/session";

/** Modèle CSV de l'import d'équipe (audit RH R-22) : en-têtes reconnus et une ligne d'exemple fictive. */
export async function GET() {
  await requirePage("team.manage");
  const rows = [
    [
      "Prénom",
      "Nom",
      "E-mail",
      "Téléphone",
      "Date de naissance",
      "Poste",
      "Type de contrat",
      "Date d'entrée",
      "Date de fin",
      "Motif du CDD",
      "Heures par semaine",
      "Taux horaire brut",
    ],
    [
      "Camille",
      "EXEMPLE",
      "camille@exemple.invalid",
      "0600000000",
      "15/04/1998",
      "Serveur",
      "CDI",
      "01/01/2027",
      "",
      "",
      "35",
      "13,50",
    ],
  ];
  const csv =
    "﻿" +
    rows.map((r) => r.map((c) => (/[;"\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(";")).join("\r\n") +
    "\r\n";
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="modele-equipe-altair.csv"',
    },
  });
}
