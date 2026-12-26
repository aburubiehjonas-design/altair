/** Dernières pages du planning du mois en PDF : signatures des salariés et règles de paie. */
import { souffleur } from "@/lib/web/souffleur";
import { enTete, GRID, H, hex, M, MUTED, NAVY, type Plume, W, wrap } from "./planning-month-dessin";
import { fmtCount, SIGNATURE_TONE } from "./planning-month-grille";
import type { Grille } from "./planning-month-mesures";

/** Page « Signatures des salariés » (v0.323) : preuve des présences signées (contrôle URSSAF). */
export async function pagesDesSignatures(d: Plume, g: Grille) {
  const { p, doc, bold, put } = d;
  const { allRows, sigImages } = g;
  const souffler = souffleur();
  let sp = doc.addPage([W, H]);
  enTete(d, sp, "Signatures des salariés");
  const nW = 170,
    stW = 120,
    imgW = 120,
    perX = M + nW + stW,
    perW = W - M - imgW - perX - 10;
  let sy = H - M - 62;
  put(sp, "Salarié", M, sy, { size: 7.5, font: bold, color: MUTED });
  put(sp, "Horaires du mois", M + nW, sy, { size: 7.5, font: bold, color: MUTED });
  put(sp, "Périodes signées (date et heure de la signature)", perX, sy, { size: 7.5, font: bold, color: MUTED });
  put(sp, "Signature", W - M - imgW, sy, { size: 7.5, font: bold, color: MUTED, width: imgW, align: "center" });
  sy -= 6;
  sp.drawLine({ start: { x: M, y: sy }, end: { x: W - M, y: sy }, thickness: 1, color: NAVY });
  for (const r of allRows) {
    await souffler();
    const sg = r.signature;
    if (!sg) continue;
    const per = (sg.periods ?? []).map((x) => `${x.label} : ${x.signedAt}`);
    const h = Math.max(34, per.length * 10 + 10);
    if (sy - h < M + 30) {
      sp = doc.addPage([W, H]);
      enTete(d, sp, "Signatures des salariés (suite)");
      sy = H - M - 62;
    }
    put(sp, r.name, M, sy - 13, { size: 8.5, font: bold, width: nW - 8 });
    const full = {
      signe: "Signés en entier",
      partiel: "Signés en partie",
      a_resigner: "Modifiés après signature",
      non_signe: "Non signés",
      aucun: "Aucune journée au planning",
    }[sg.status];
    put(sp, full, M + nW, sy - 13, { size: 8, font: bold, color: hex(SIGNATURE_TONE[sg.status]), width: stW - 8 });
    if (sg.status === "partiel") put(sp, sg.label, M + nW, sy - 24, { size: 7, color: MUTED, width: stW - 8 });
    per.forEach((t, i) => put(sp, t, perX, sy - 13 - i * 10, { size: 7.5, width: perW }));
    if (!per.length) put(sp, "-", perX, sy - 13, { size: 7.5, color: MUTED });
    const img = sigImages.get(r);
    if (img && sg.status !== "aucun") {
      const k = Math.min((imgW - 8) / img.width, (h - 8) / img.height);
      sp.drawImage(img, {
        x: W - M - imgW + (imgW - img.width * k) / 2,
        y: sy - h + (h - img.height * k) / 2,
        width: img.width * k,
        height: img.height * k,
      });
    }
    sy -= h;
    sp.drawLine({ start: { x: M, y: sy }, end: { x: W - M, y: sy }, thickness: 0.4, color: GRID });
  }
  put(
    sp,
    "Signature tracée par le salarié dans Mon planning. Preuve complète (compte, date, IP, appareil, empreinte des horaires) dans ALTAIR. Planning modifié : à re-signer.",
    M,
    M,
    { size: 6.5, color: MUTED, width: W - 2 * M - 150 },
  );
  put(sp, `ALTAIR · ${p.generatedAt}`, W - M - 150, M, { size: 6.5, color: MUTED, width: 150, align: "right" });
}

/** Dernière page : règles de paie des codes présents dans le mois (v0.264). */
export function pagesDesRegles(d: Plume, g: Grille) {
  const { p, doc, reg, bold, clean, put } = d;
  const { rules } = g;
  let pg = doc.addPage([W, H]);
  enTete(d, pg, "Règles de paie des absences du mois");
  const codeW = 34,
    labelW = 150,
    daysColW = 40,
    textX = M + codeW + labelW + daysColW + 12,
    textW = W - M - textX;
  let ry = H - M - 62;
  put(pg, "Code", M, ry, { size: 7.5, font: bold, color: MUTED });
  put(pg, "Type", M + codeW + 6, ry, { size: 7.5, font: bold, color: MUTED });
  put(pg, "Jours", M + codeW + labelW, ry, { size: 7.5, font: bold, color: MUTED, width: daysColW, align: "center" });
  put(pg, "Règle à appliquer en paie", textX, ry, { size: 7.5, font: bold, color: MUTED });
  ry -= 6;
  pg.drawLine({ start: { x: M, y: ry }, end: { x: W - M, y: ry }, thickness: 1, color: NAVY });
  for (const l of rules) {
    const lines = wrap(clean(l.rule), reg, 8, textW);
    const h = Math.max(16, lines.length * 10.5 + 6);
    if (ry - h < M + 30) {
      pg = doc.addPage([W, H]);
      enTete(d, pg, "Règles de paie (suite)");
      ry = H - M - 62;
    }
    pg.drawRectangle({
      x: M,
      y: ry - 14,
      width: codeW - 6,
      height: 11,
      color: hex(l.bg),
      borderColor: GRID,
      borderWidth: 0.4,
    });
    put(pg, l.code, M, ry - 11, {
      size: l.code.length > 3 ? 6 : 7,
      font: bold,
      color: hex(l.fg),
      width: codeW - 6,
      align: "center",
    });
    put(pg, l.label, M + codeW + 6, ry - 11, { size: 8, font: bold, width: labelW - 12 });
    put(pg, fmtCount(l.days) || "-", M + codeW + labelW, ry - 11, { size: 8, width: daysColW, align: "center" });
    lines.forEach((t, i) => put(pg, t, textX, ry - 11 - i * 10.5, { size: 8 }));
    ry -= h;
    pg.drawLine({ start: { x: M, y: ry }, end: { x: W - M, y: ry }, thickness: 0.4, color: GRID });
  }
  put(
    pg,
    "Repères du droit du travail et de la CCN HCR (vérifiés le 08/12/2026) : le gestionnaire de paie confirme le traitement exact selon l'ancienneté, la prévoyance et les accords de l'entreprise.",
    M,
    M,
    { size: 6.5, color: MUTED, width: W - 2 * M - 150 },
  );
  put(pg, `ALTAIR · ${p.generatedAt}`, W - M - 150, M, { size: 6.5, color: MUTED, width: 150, align: "right" });
}
