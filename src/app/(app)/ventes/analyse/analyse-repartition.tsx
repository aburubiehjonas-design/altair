import Link from "next/link";
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { PhoneTable } from "@/components/ui/phone-table";
import { Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { baseDe, type DetailVentes, type Vue } from "./analyse-donnees";
import { Coverage, GroupTable, V } from "./analyse-tableaux";

/** Chaque table : ventes, tickets et rotation. */
function ParTable({ d }: { d: DetailVentes }) {
  return (
    <Card data-section="tables">
      <CardTitle hint="Rotation = tickets de la table ÷ services où elle a servi (jour × service).">
        Par table
      </CardTitle>
      {d.tables.rows.length === 0 ? (
        <p className="text-sm text-muted">Donnée manquante : {d.tables.coverage.warnings[0]}</p>
      ) : (
        <div className="overflow-x-auto">
          <p className="mb-2 text-sm">
            Rotation moyenne :{" "}
            <strong>
              <V f={d.tables.rotation} />
            </strong>{" "}
            ticket par table et par service.
          </p>
          <PhoneTable className={`${tableClass} [&_th.text-right]:text-right [&_td]:whitespace-nowrap`}>
            <thead>
              <tr>
                <th>Table</th>
                <th className="text-right">CA HT</th>
                <th className="text-right">Tickets</th>
                <th className="text-right">Couverts</th>
                <th className="text-right">Ticket moyen TTC</th>
                <th className="text-right">Services occupés</th>
                <th className="text-right">Rotation</th>
              </tr>
            </thead>
            <tbody>
              {d.tables.rows.map((r) => (
                <tr key={r.key}>
                  <td>{r.label}</td>
                  <td className="text-right">
                    <V f={r.ht} />
                  </td>
                  <td className="text-right">
                    <V f={r.tickets} />
                  </td>
                  <td className="text-right">
                    <V f={r.covers} />
                  </td>
                  <td className="text-right">
                    <V f={r.averageTicketTtc} />
                  </td>
                  <td className="text-right">
                    <V f={r.occupations} />
                  </td>
                  <td className="text-right">
                    <V f={r.rotation} />
                  </td>
                </tr>
              ))}
            </tbody>
          </PhoneTable>
          <MotsDuTableau
            mots={{
              "Services occupés":
                "Le nombre de services (par exemple midi ou soir) où cette table a servi au moins une fois.",
              Rotation:
                "Le nombre de tickets par service sur cette table. 2 veut dire que la table a servi deux fois dans le service.",
            }}
          />
          <Coverage f={d.tables.coverage} />
        </div>
      )}
    </Card>
  );
}

/** Les mêmes ventes, réparties par service, serveur, table et canal. */
export function Repartition({ d, vue }: { d: DetailVentes; vue: Vue }) {
  return (
    <div className="mt-6 grid gap-6">
      <GroupTable
        title="Par service"
        hint="Service du fichier, sinon déduit de l'heure et des horaires réglés (Réglages › Modules, « Familles et services »)."
        g={d.services}
        first="Service"
        testId="services"
        daysLabel="Services"
      />
      {d.servers && (
        <p className="text-xs">
          <Link
            href={`/ventes/serveurs?${new URLSearchParams(baseDe(vue.scope))}`}
            className="inline-flex min-h-8 items-center rounded-btn border border-border bg-surface px-3 py-1.5 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
            data-testid="link-servers"
          >
            Serveurs reliés aux salariés : CA par heure travaillée et classement →
          </Link>
        </p>
      )}
      {d.servers && (
        <GroupTable
          title="Par serveur"
          hint="Chiffres de gestion à partir de la colonne « serveur » de la caisse ; un ticket partagé compte pour chaque serveur."
          g={d.servers}
          first="Serveur"
          testId="servers"
          extra="server"
        />
      )}
      <ParTable d={d} />
      <GroupTable title="Par canal" g={d.channels} first="Canal" testId="channels" />
    </div>
  );
}
