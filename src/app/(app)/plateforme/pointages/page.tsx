import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { listAllClockEvents, listOversightPlaces } from "@/lib/services/platform/platform-oversight";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PlatformTabs, dateFr, iconButton } from "../tabs";
import { SupervisionFilter, parsePlace } from "../supervision-filter";
import { requirePole } from "../pole";

export const metadata: Metadata = { title: "Pointages · Administration ALTAIR" };
export const dynamic = "force-dynamic";

const KIND = { in: "Arrivée", break_start: "Début de pause", break_end: "Fin de pause", out: "Départ" } as Record<
  string,
  string
>;
const SOURCE = {
  borne: "Tablette",
  hors_ligne: "Tablette (hors ligne)",
  qr: "QR code",
  telephone: "Téléphone",
  manuel: "Saisie manager",
} as Record<string, string>;
const hhmm = (d: Date) =>
  d.toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });

/** Pointages d'une journée de service, tous établissements (v0.330), en lecture. */
export default async function PlatformClockPage({
  searchParams,
}: {
  searchParams: Promise<{ lieu?: string; jour?: string }>;
}) {
  const { s, access } = await requirePole("rh");
  const sp = await searchParams;
  const day = /^\d{4}-\d{2}-\d{2}$/.test(sp.jour ?? "") ? sp.jour! : todayParis();
  const [places, rows] = await Promise.all([
    listOversightPlaces(s.user.id, "rh"),
    listAllClockEvents(s.user.id, day, parsePlace(sp.lieu)),
  ]);
  const link = (d: string) => `/plateforme/pointages?jour=${d}${sp.lieu ? `&lieu=${encodeURIComponent(sp.lieu)}` : ""}`;
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="pointages" admin={access.admin} poles={access.poles} />
      <Card className="p-0 sm:p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pr-4">
          <SupervisionFilter places={places} lieu={sp.lieu} />
          <div className="flex items-center gap-1.5 pl-4 sm:pl-0" data-jour={day}>
            <Link href={link(addDays(day, -1))} className={iconButton} aria-label="Jour précédent">
              <ChevronLeft className="h-4 w-4" />
            </Link>
            <span className="px-1 text-sm font-medium capitalize">
              {new Date(`${day}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "long", timeZone: "Europe/Paris" })}{" "}
              {dateFr(new Date(`${day}T12:00:00Z`))}
            </span>
            <Link href={link(addDays(day, 1))} className={iconButton} aria-label="Jour suivant">
              <ChevronRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
        {rows.length === 0 ? (
          <div className="p-4">
            <EmptyState title="Aucun pointage ce jour-là" />
          </div>
        ) : (
          <div className="overflow-x-auto px-2 pb-2">
            <p className="px-2 pt-3 text-sm text-muted">
              {rows.length} pointage{rows.length > 1 ? "s" : ""}
            </p>
            <table className={tableClass} data-supervision-pointages>
              <thead>
                <tr>
                  <th>Heure</th>
                  <th>Salarié</th>
                  <th>Client</th>
                  <th>Établissement</th>
                  <th>Pointage</th>
                  <th>Depuis</th>
                  <th>État</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="num">{hhmm(r.at)}</td>
                    <td className="font-medium">{r.employeeName}</td>
                    <td>{r.organizationName}</td>
                    <td className="text-muted">{r.establishmentName}</td>
                    <td>{KIND[r.kind] ?? r.kind}</td>
                    <td className="text-muted">{SOURCE[r.source] ?? r.source}</td>
                    <td>
                      {r.status === "a_valider" ? (
                        <Badge tone="warning">À valider</Badge>
                      ) : (
                        <Badge tone="success">Validé</Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
