/**
 * Mon planning dans l'agenda du téléphone (audit RH v0.610, lot 3, v0.632).
 *
 * Fichier iCalendar (RFC 5545) des shifts publiés du salarié : un événement par shift, en heure UTC (pas de fuseau à
 * déclarer, le téléphone affiche l'heure locale), rappel 1 heure avant. L'identifiant (UID) est celui du shift : réimporter
 * le fichier met à jour un shift déplacé au lieu de le doubler (Google Agenda, Apple Calendrier, Outlook).
 * Ni collègue, ni taux, ni note de la direction : les heures, l'équipe et le lieu seulement.
 */
import { aLieu } from "@/lib/format/lieu";
import { shiftInstants } from "@/lib/team/planning";

export interface CalendarShift {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  team: string;
  tag: string | null;
  /** Autre restaurant que le sien aujourd'hui ; `loan` : il y est en prêt (sinon, son restaurant d'avant une mutation). */
  place: string | null;
  loan?: boolean;
}

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const utc = (d: Date) =>
  d
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");

/** Lignes de 75 octets au plus (RFC 5545 §3.1) : pliage sur les octets UTF-8, sans couper un caractère. */
function fold(line: string): string {
  const out: string[] = [];
  let cur = "",
    bytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (bytes + b > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
      bytes = 0;
    }
    cur += ch;
    bytes += b;
  }
  out.push(cur);
  return out.join("\r\n ");
}

export function shiftsToIcs(
  shifts: readonly CalendarShift[],
  o: { stamp: Date; home: string; calendarName?: string },
): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ALTAIR//Mon planning//FR",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${esc(o.calendarName ?? "Mon planning ALTAIR")}`,
  ];
  for (const s of shifts) {
    const { start, end } = shiftInstants(s.date, s.startTime, s.endTime);
    const where = s.place ?? o.home;
    lines.push(
      "BEGIN:VEVENT",
      `UID:shift-${s.id}@altair`,
      `DTSTAMP:${utc(o.stamp)}`,
      `DTSTART:${utc(start)}`,
      `DTEND:${utc(end)}`,
      `SUMMARY:${esc(`Travail : ${s.team}${s.tag ? ` (${s.tag})` : ""}${s.place && s.loan ? ` · prêt ${aLieu(s.place)}` : ""}`)}`,
      `LOCATION:${esc(where)}`,
      `DESCRIPTION:${esc(`Shift ${s.startTime} – ${s.endTime}, planning publié. À jour au moment du téléchargement : le planning dans l'application fait foi.`)}`,
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "TRIGGER:-PT1H",
      `DESCRIPTION:${esc(`Travail à ${s.startTime}`)}`,
      "END:VALARM",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
