import { souffleur } from "@/lib/web/souffleur";
import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { consentSourceLabel, customerView, exportCustomers } from "@/lib/services/reservations/customers";
import { formatPhone } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { csvCell as cell } from "@/lib/web/csv";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";

const day = (d: string | null | undefined) => (d ? d.split("-").reverse().join("/") : "");
/** Un seul formateur pour tout le fichier : en créer un par date prenait les deux tiers de l'export (6 000 fiches). */
const SHORT = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short" });
const stamp = (d: Date | null) => (d ? SHORT.format(d) : "");

/** Export des fiches clients (CSV, séparateur « ; », ouvrable dans Excel). Mêmes recherche et filtres que la liste. L'export est tracé dans le journal. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "customers.manage") || !hasPermission(s.ctx, "customers.view"))
    return new Response("Accès refusé", { status: 403 });
  const today = todayParis();
  const params = new URL(req.url).searchParams;
  const rows = await exportCustomers(
    s.ctx,
    today,
    undefined,
    customerView((k) => params.get(k)),
  );
  const head = [
    "Nom",
    "Prénom",
    "Téléphone",
    "E-mail",
    "VIP",
    "Étiquettes",
    "Anniversaire",
    "Allergies",
    "Préférences",
    "Réservations",
    "Visites",
    "Non venues",
    "Dernière visite",
    "Prochaine réservation",
    "Accord e-mail",
    "Accord SMS",
    "Accord WhatsApp",
    "Mesure des ouvertures",
    "Date de l'accord",
    "Origine de l'accord",
    "Accord e-mail le",
    "Origine accord e-mail",
    "Accord SMS le",
    "Origine accord SMS",
    "Accord WhatsApp le",
    "Origine accord WhatsApp",
    "Fiche créée le",
  ];
  // Des milliers de fiches : le fichier se fabrique sans bloquer les autres personnes (C12-115).
  const souffle = souffleur();
  const lines: string[] = [];
  for (const c of rows) {
    await souffle();
    lines.push(
      [
        cell(c.lastName),
        cell(c.firstName),
        cell(formatPhone(c.phone)),
        cell(c.email),
        c.vip ? "Oui" : "Non",
        cell(c.tags.join(", ")),
        day(c.birthday),
        cell(c.allergies),
        cell(c.preferences),
        c.bookings,
        c.visits,
        c.noShows,
        day(c.lastVisit),
        day(c.nextBooking),
        c.consentEmail ? "Oui" : "Non",
        c.consentSms ? "Oui" : "Non",
        c.consentWhatsapp ? "Oui" : "Non",
        c.consentEmailTracking ? "Oui" : "Non",
        stamp(c.consentAt),
        cell(consentSourceLabel(c.consentSource)),
        stamp(c.consentEmailAt),
        cell(consentSourceLabel(c.consentEmailSource)),
        stamp(c.consentSmsAt),
        cell(consentSourceLabel(c.consentSmsSource)),
        stamp(c.consentWhatsappAt),
        cell(consentSourceLabel(c.consentWhatsappSource)),
        stamp(c.createdAt),
      ].join(";"),
    );
  }
  const body = "﻿" + [head.join(";"), ...lines].join("\r\n");
  const fileName = `altair-clients-${today}.csv`;
  // Journal des fichiers générés (ADR-110) : inscrit avant de remettre le fichier.
  await logGeneratedDownload(s.ctx, {
    permission: "customers.manage",
    source: "data_export",
    fileName,
    disposition: "attachment",
    bytes: body,
    ip: requestIp(req),
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}
