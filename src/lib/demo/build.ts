/**
 * Contenu de l'organisation de DÉMONSTRATION (`is_demo = true`) : sociétés, établissements, ventes, charges, équipe,
 * HACCP, salle, réservations, banque, devis, avis, achats… Données 100 % fictives, générées de façon déterministe (graine fixe).
 * Les ventes passent par le vrai parcours d'import CSV ; les charges par le vrai service.
 * Utilisé uniquement par scripts/seed-demo.ts (poste local, CI), dans une organisation de démonstration isolée : jamais dans une organisation réelle.
 */
import { randomBytes } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment, createHolding } from "@/lib/services/account/structure";
import { importSalesFile } from "@/lib/services/finance/sales";
import { createExpense } from "@/lib/services/finance/expenses";
import { recordTemperatures, saveEquipment } from "@/lib/services/haccp/haccp";
import { createCleaningPreset, saveChecklistTemplate } from "@/lib/services/haccp/haccp-routines";
import { recordTrace, startProductTemperature } from "@/lib/services/haccp/haccp-trace";
import { saveTask } from "@/lib/services/steering/tasks";
import { saveEquipmentDetails } from "@/lib/services/compliance/maintenance";
import { createRoom, establishmentTables, saveLayout } from "@/lib/services/reservations/floor-plan";
import {
  createDefaultServices,
  createReservation,
  setReservationStatus,
} from "@/lib/services/reservations/reservations";
import { createCustomer, setConsent, updateCustomer } from "@/lib/services/reservations/customers";
import { createEmployee } from "@/lib/services/team/team";
import { createShift, setAbsence } from "@/lib/services/team/planning";
import { mondayOf } from "@/lib/team/planning";
import type { AccessContext } from "@/lib/auth/permissions";
import { createDefaultRules, importStatement, saveAccount, savePlanItem } from "@/lib/services/finance/bank";
import { createQuote, sendQuote } from "@/lib/services/finance/quotes";
import { addActivity, attachQuote, createLead } from "@/lib/services/marketing/commercial";
import { createScenario } from "@/lib/services/finance/investments";
import { createRule } from "@/lib/services/steering/automations";
import { addReview, saveReply, saveSettings } from "@/lib/services/marketing/reputation";
import { createGooglePost, saveGooglePostSettings } from "@/lib/services/marketing/google-posts";
import { parisInstant } from "@/lib/social/rules";
import { createCampaign } from "@/lib/services/marketing/marketing";
import { addManualEvent } from "@/lib/services/team/clock";
import { serviceDay } from "@/lib/team/clock";
import { seedDemoTeamHistory, type DemoScheduled } from "@/lib/demo/team-history";
import { addDocument } from "@/lib/services/finance/business-docs";
import { saveBudget } from "@/lib/services/finance/budget";
import { createInvoice, createSupplier } from "@/lib/services/purchasing/purchases";
import { createOrder, receiveOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { createTransfer } from "@/lib/services/purchasing/stock-transfers";

function prng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}
const cents = (n: number) =>
  (BigInt(Math.round(n)) / 100n).toString() + "." + String(Math.round(n) % 100).padStart(2, "0");
function addDays(iso: string, n: number) {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** Saisonnalité fictive d'une brasserie (janvier creux, printemps et décembre forts, août en congés partiels). */
const SEASON = [0.82, 0.86, 0.95, 1.02, 1.08, 1.1, 1.05, 0.8, 1.0, 1.03, 0.98, 1.12] as const;
/** Coefficient de l'activité d'un jour : saison du mois, croissance d'environ 6 % sur un an (comparaisons N-1). */
function activity(date: string, today: string) {
  const season = SEASON[Number(date.slice(5, 7)) - 1]!;
  const yearsAgo = (Date.parse(today) - Date.parse(date)) / (365 * 86_400_000);
  return season * Math.pow(1 / 1.06, yearsAgo);
}
/** Nombre de jours entre le 1er janvier de l'année N-2 et aujourd'hui (historiques N-1 et N-2 complets). */
function daysOfHistory(today: string) {
  return Math.round((Date.parse(today) - Date.parse(`${Number(today.slice(0, 4)) - 2}-01-01`)) / 86_400_000);
}
function monthBounds(iso: string, back: number) {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - back);
  const start = d.toISOString().slice(0, 10);
  d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(0);
  return { start, end: d.toISOString().slice(0, 10) };
}

/** Remplit une organisation de démonstration déjà créée (le contexte doit être celui de son propriétaire). Sert à la base de test (scripts/seed-demo.ts). */
export async function populateDemoOrganization(
  ctx: AccessContext,
  today: string,
  log: (line: string) => void = console.log,
) {
  const holding = await createCompany(ctx, { legalName: "Holding Démo SAS", legalForm: "SAS", isHolding: true });
  const brasserieCo = await createCompany(ctx, { legalName: "Brasserie Démo SAS", legalForm: "SAS" });
  const cafeCo = await createCompany(ctx, { legalName: "Café Démo SARL", legalForm: "SARL" });
  await createHolding(ctx, { parentCompanyId: holding.id, childCompanyId: brasserieCo.id, ownershipPct: "100" });
  await createHolding(ctx, { parentCompanyId: holding.id, childCompanyId: cafeCo.id, ownershipPct: "60" });
  const brasserie = await createEstablishment(ctx, {
    companyId: brasserieCo.id,
    name: "Brasserie Démo",
    kind: "brasserie",
    city: "Ville fictive A",
    postalCode: "75011",
  });
  const cafe = await createEstablishment(ctx, {
    companyId: cafeCo.id,
    name: "Café Démo",
    kind: "cafe",
    city: "Ville fictive B",
    postalCode: "69002",
  });

  const rnd = prng(20261127);
  for (const [est, scale] of [
    [brasserie, 1],
    [cafe, 0.45],
  ] as const) {
    // Le café importe au format ALTAIR v2 enrichi (heures, produits, remise, offert, ticket payé avec deux moyens) À LA PLACE
    // du v1 (jamais en plus : le CA serait compté deux fois) ; la brasserie reste en v1 pour montrer les deux formats.
    const v2 = est === cafe;
    const lines = [
      v2
        ? "type_ligne;date;heure;reference;service;canal;serveur;categorie;produit;quantite;montant_ttc;taux_tva;remise_ttc;offert_ttc;couverts;mode_paiement"
        : "date;reference;categorie;montant_ttc;taux_tva;couverts;mode_paiement",
    ];
    // Historique : du 1er janvier de l'année N-2 à aujourd'hui inclus (comparaisons N-1 et N-2 partout).
    for (let i = daysOfHistory(today); i >= 0; i--) {
      const date = addDays(today, -i);
      const dow = new Date(date + "T00:00:00Z").getUTCDay();
      if (dow === 0 && est === cafe) continue; // fermeture fictive le dimanche
      const weekend = dow === 5 || dow === 6 ? 1.35 : 1;
      const covers = Math.max(1, Math.round((110 + rnd() * 60) * scale * weekend * activity(date, today)));
      const food = covers * (2200 + rnd() * 700);
      const soft = covers * (350 + rnd() * 200);
      const alcohol = covers * (600 + rnd() * 400);
      if (v2) {
        // Montants en centimes entiers ; midi payé CB + espèces (lignes de paiement), soir payé CB sur les articles.
        const ref = `DEMO-CAF-${date}`;
        const midiFood = Math.round(food * 0.6),
          soirFood = Math.round(food) - midiFood,
          softC = Math.round(soft),
          alcC = Math.round(alcohol);
        const midiCovers = Math.round(covers * 0.6),
          soirCovers = covers - midiCovers;
        lines.push(
          `article;${date};12:30;${ref}-M;Midi;sur place;Lou;Cuisine;Formule midi;${midiCovers || 1};${cents(midiFood)};10;;;${midiCovers};`,
        );
        lines.push(
          `article;${date};12:45;${ref}-M;Midi;sur place;Lou;Boissons sans alcool;Café;${midiCovers || 1};${cents(softC)};10;;;;`,
        );
        const midiTotal = midiFood + softC,
          cb = Math.round(midiTotal * 0.7);
        lines.push(`paiement;${date};;${ref}-M;;;;;;;${cents(cb)};;;;;CB`);
        lines.push(`paiement;${date};;${ref}-M;;;;;;;${cents(midiTotal - cb)};;;;;Espèces`);
        lines.push(
          `article;${date};19:45;${ref}-S;Soir;sur place;Lou;Cuisine;Plat du soir;${soirCovers || 1};${cents(soirFood)};10;;;${soirCovers};CB`,
        );
        lines.push(
          `article;${date};20:05;${ref}-S;Soir;sur place;Lou;Boissons alcoolisées;Verre de vin;${soirCovers || 1};${cents(alcC)};20;2.00;;;CB`,
        );
        lines.push(
          `article;${date};21:10;${ref}-S;Soir;sur place;Lou;Desserts;Café gourmand offert;1;0.00;10;;6.50;;CB`,
        );
        continue;
      }
      lines.push(
        `${date};DEMO-${est.name.slice(0, 3).toUpperCase()}-${date}-C;Cuisine;${cents(food)};10;${covers};Mixte`,
      );
      lines.push(
        `${date};DEMO-${est.name.slice(0, 3).toUpperCase()}-${date}-S;Boissons sans alcool;${cents(soft)};10;0;Mixte`,
      );
      lines.push(
        `${date};DEMO-${est.name.slice(0, 3).toUpperCase()}-${date}-A;Boissons alcoolisées;${cents(alcohol)};20;0;Mixte`,
      );
    }
    {
      const r = await importSalesFile(ctx, {
        establishmentId: est.id,
        fileName: `demo-ventes-${est.name}.csv`,
        content: lines.join("\n"),
        today,
        format: v2 ? "v2" : "v1",
      });
      if (!r.ok) throw new Error("Import démo refusé : " + JSON.stringify(r.errors.slice(0, 3)));
      log(`Ventes fictives importées pour ${est.name} : ${r.rows} lignes, TTC ${r.totals.ttc} €`);
    }
    // Budget fictif de l'année : mêmes objectifs de janvier à décembre (ordres de grandeur des ventes fictives).
    for (const year of [Number(today.slice(0, 4)) - 2, Number(today.slice(0, 4)) - 1, Number(today.slice(0, 4))])
      await saveBudget(
        ctx,
        {
          establishmentId: est.id,
          month: `${year}-01`,
          revenueHt: est === cafe ? "52000" : "140000",
          covers: est === cafe ? "1900" : "4300",
          foodCostPct: "28",
          beverageCostPct: "22",
          laborCostPct: "35",
        },
        { untilDecember: true },
      );

    // Charges mensuelles sur tout l'historique (N-1 compris), au rythme de l'activité du mois.
    const monthsBack = 24 + Number(today.slice(5, 7)) - 1;
    for (let back = 0; back <= monthsBack; back++) {
      const { start, end } = monthBounds(today, back);
      const k = scale * activity(start, today);
      // Charges fixes (loyer, assurance, abonnements) : même montant chaque mois, sans saisonnalité (repérées comme abonnements, FIN-SUBS-001).
      const FIXED = new Set(["rent", "insurance", "telecom_software", "fees"]);
      const exp = async (
        category: Parameters<typeof createExpense>[1]["category"],
        label: string,
        ht: number,
        vatRate: string,
        dataStatus: "real_unvalidated" | "provisional" | "estimated",
      ) =>
        createExpense(ctx, {
          establishmentId: est.id,
          category,
          label: `${label} (démo)`,
          supplier: "Fournisseur fictif",
          periodStart: start,
          periodEnd: end,
          amountHt: cents(FIXED.has(category) ? ht * scale : ht * k * (0.95 + rnd() * 0.1)),
          vatRate,
          dataStatus,
        });
      const status = back === 0 ? "provisional" : "real_unvalidated";
      await exp("food", "Achats alimentaires", 4_200_000, "0.055", status);
      await exp("beverage", "Achats boissons", 1_100_000, "0.20", status);
      await exp("payroll", "Masse salariale chargée", 5_200_000, "0", back === 0 ? "estimated" : "real_unvalidated");
      await exp("rent", "Loyer", 1_200_000, "0.20", "real_unvalidated");
      await exp("energy", "Électricité et gaz", 450_000, "0.20", back === 0 ? "estimated" : "real_unvalidated");
      await exp("insurance", "Assurance multirisque", 80_000, "0", "real_unvalidated");
      await exp("bank_fees", "Commissions CB", 200_000, "0.20", status);
    }
  }
  // Équipe fictive (aucune personne réelle).
  const staff = [
    {
      est: brasserie,
      team: "Cuisine",
      firstName: "Camille",
      birthName: "Exemple",
      position: "Chef de cuisine",
      kind: "cdi",
      level: "IV",
      hours: "39",
      rate: "16,50",
    },
    {
      est: brasserie,
      team: "Cuisine",
      firstName: "Sacha",
      birthName: "Fictif",
      position: "Commis de cuisine",
      kind: "cdd",
      level: "I",
      hours: "35",
      rate: "12,40",
    },
    {
      est: brasserie,
      team: "Salle",
      firstName: "Alex",
      birthName: "Démo",
      position: "Chef de rang",
      kind: "cdi",
      level: "II",
      hours: "39",
      rate: "13,20",
    },
    {
      est: brasserie,
      team: "Salle",
      firstName: "Noa",
      birthName: "Modèle",
      position: "Serveur",
      kind: "extra",
      level: "I",
      hours: "8",
      rate: "12,40",
    },
    // Lot 5 de l'audit RH du 21/12 : une brigade plus réaliste (un sous-chef, un employé polyvalent embauché récemment).
    {
      est: brasserie,
      team: "Cuisine",
      firstName: "Yanis",
      birthName: "Démo",
      position: "Sous-chef",
      kind: "cdi",
      level: "IV",
      hours: "39",
      rate: "15,10",
    },
    {
      est: brasserie,
      team: "Cuisine",
      firstName: "Maël",
      birthName: "Essai",
      position: "Employé polyvalent",
      kind: "cdi",
      level: "I",
      hours: "35",
      rate: "12,40",
    },
    {
      est: cafe,
      team: "Salle",
      firstName: "Lou",
      birthName: "Essai",
      position: "Barista",
      kind: "cdi",
      level: "II",
      hours: "24",
      rate: "12,60",
    },
  ] as const;
  const monday = mondayOf(today);
  const scheduled: DemoScheduled[] = [];
  const demoClockDays: string[] = [];
  for (const p of staff) {
    // Embauches échelonnées : Maël il y a 45 jours (visite d'information et DPAE encore dans les 3 mois), Yanis il y a 4 mois.
    const start = addDays(today, p.firstName === "Maël" ? -45 : p.firstName === "Yanis" ? -120 : -200);
    const emp = await createEmployee(ctx, {
      establishmentId: p.est.id,
      team: p.team,
      firstName: p.firstName,
      birthName: p.birthName,
      email: `${p.firstName
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()}.demo@exemple.invalid`,
      contract: {
        kind: p.kind,
        startDate: p.kind === "extra" ? addDays(today, -3) : start,
        endDate: p.kind === "cdd" ? addDays(today, 60) : p.kind === "extra" ? addDays(today, -3) : null,
        cddReason: p.kind === "cdd" ? "accroissement" : p.kind === "extra" ? "usage" : null,
        position: p.position,
        level: p.level,
        step: "1",
        weeklyHours: p.hours,
        hourlyRateGross: p.rate,
      },
    });
    if (p.kind !== "cdi") continue;
    scheduled.push({ id: emp.id, establishmentId: p.est.id, team: p.team, firstName: p.firstName });
    // Planning fictif de la semaine : du mardi au samedi, repos dimanche et lundi ; coupure l'après-midi, amplitude
    // sous 13 h (audit RH du 21/12, lot 5 : la démo ne doit pas montrer une alerte par jour et par salarié).
    for (let i = 1; i <= 5; i++) {
      const evening =
        p.team === "Salle" ? { startTime: "11:00", endTime: "15:00" } : { startTime: "10:00", endTime: "14:30" };
      await createShift(ctx, {
        establishmentId: p.est.id,
        employeeId: emp.id,
        date: addDays(monday, i),
        ...evening,
        tag: "Matin",
      });
      await createShift(ctx, {
        establishmentId: p.est.id,
        employeeId: emp.id,
        date: addDays(monday, i),
        startTime: "18:30",
        endTime: p.team === "Salle" ? "23:00" : "22:30",
        tag: "Fermeture",
      });
    }
    // Pointages fictifs de la veille (saisis comme corrections, motif « démo »). Avant 5h à Paris, la journée de service
    // en cours est encore celle de la veille (règle de la pointeuse) : la démo prend alors l'avant-veille, pour que ses
    // pointages ne se mélangent pas à ceux de la journée en cours (e2e de nuit, 15/12/2026).
    const service = serviceDay(new Date());
    const yesterday = addDays(service < today ? service : today, -1);
    if (p.firstName === "Camille") {
      demoClockDays.push(yesterday);
      for (const [kind, time] of [
        ["in", "09:34"],
        ["break_start", "12:00"],
        ["break_end", "12:30"],
        ["out", "14:41"],
      ] as const) {
        await addManualEvent(ctx, {
          employeeId: emp.id,
          kind,
          day: yesterday,
          time,
          reason: "Pointage de démonstration",
        });
      }
    }
    await setAbsence(ctx, { employeeId: emp.id, date: monday, kind: "repos_hebdo" });
    await setAbsence(ctx, { employeeId: emp.id, date: addDays(monday, 6), kind: "repos_hebdo" });
  }
  // Trois semaines passées publiées, validées puis pointées (src/lib/demo/team-history.ts).
  await seedDemoTeamHistory(ctx, scheduled, monday, [...demoClockDays, today]);

  // HACCP fictif : équipements de la brasserie et une tournée de relevés conforme.
  const eqs = [
    { name: "Frigo cuisine (démo)", kind: "refrigerateur", tempMin: "0", tempMax: "4", t: "3" },
    { name: "Chambre froide positive (démo)", kind: "chambre_positive", tempMin: "0", tempMax: "3", t: "2,5" },
    { name: "Congélateur (démo)", kind: "congelateur", tempMin: null, tempMax: "-18", t: "-20" },
  ] as const;
  const entries = [];
  for (const e of eqs) {
    const q = await saveEquipment(ctx, null, {
      establishmentId: brasserie.id,
      name: e.name,
      kind: e.kind,
      tempMin: e.tempMin,
      tempMax: e.tempMax,
      location: "Cuisine",
    });
    entries.push({ equipmentId: q.id, temperature: e.t });
    await saveEquipmentDetails(ctx, q.id, {
      brand: "Marque démo",
      installedOn: addDays(today, -300),
      serviceEveryMonths: "12",
      servicePartner: "Froid Service (démo)",
    });
  }
  await recordTemperatures(ctx, { establishmentId: brasserie.id, entries });
  await saveEquipment(ctx, null, {
    establishmentId: brasserie.id,
    name: "Friteuse (démo)",
    kind: "friteuse",
    tempTracked: false,
    location: "Cuisine",
  });
  await createCleaningPreset(ctx, brasserie.id);
  await saveChecklistTemplate(ctx, null, {
    establishmentId: brasserie.id,
    name: "Contrôles cuisine (démo)",
    items: [
      "Températures des frigos relevées",
      "Plans de travail désinfectés",
      "Dates limites vérifiées",
      "Poubelles vidées",
    ],
  });
  const lv = await saveEquipment(ctx, null, {
    establishmentId: brasserie.id,
    name: "Lave-vaisselle (démo)",
    kind: "lave_vaisselle",
    tempTracked: false,
    location: "Plonge",
  });
  await saveEquipmentDetails(ctx, lv.id, {
    installedOn: addDays(today, -400),
    serviceEveryMonths: "6",
    servicePartner: "Plonge Service (démo)",
  });
  // Plan de salle de démonstration : salle de 14 × 9 m avec bar, entrée, fenêtres et tables des trois formes.
  const salle = await createRoom(ctx, {
    establishmentId: brasserie.id,
    name: "Salle (démo)",
    widthCm: 1400,
    heightCm: 900,
  });
  const T = (
    label: string,
    shape: "round" | "square" | "rect",
    seats: number,
    x: number,
    y: number,
    w = shape === "rect" ? 140 : shape === "round" ? 90 : 75,
    h = shape === "rect" ? 80 : w,
  ) => ({ kind: "table" as const, shape, label, seats, x, y, w, h, rotation: 0 });
  await saveLayout(ctx, salle.id, {
    version: salle.version,
    name: salle.name,
    widthCm: 1400,
    heightCm: 900,
    items: [
      { kind: "bar", label: "Bar", x: 1150, y: 120, w: 400, h: 70, rotation: 0 },
      { kind: "door", x: 700, y: 893, w: 120, h: 15, rotation: 0 },
      { kind: "window", x: 350, y: 5, w: 300, h: 10, rotation: 0 },
      { kind: "window", x: 5, y: 450, w: 300, h: 10, rotation: 90 },
      { kind: "pillar", x: 700, y: 450, w: 40, h: 40, rotation: 0 },
      { kind: "plant", x: 560, y: 830, w: 50, h: 50, rotation: 0 },
      { kind: "zone", label: "Côté fenêtre", color: "#10b981", x: 330, y: 450, w: 560, h: 820, rotation: 0 },
      T("1", "square", 2, 180, 180),
      T("2", "square", 2, 180, 360),
      T("3", "square", 2, 180, 540),
      T("4", "round", 4, 450, 220),
      T("5", "round", 4, 450, 470),
      T("6", "rect", 6, 450, 720, 180, 80),
      T("10", "rect", 4, 950, 360),
      T("11", "rect", 4, 950, 560),
      T("12", "round", 6, 1200, 650, 120),
    ],
  });
  // Réservations de démonstration : services Midi et Soir, quelques tables réservées aujourd'hui et demain (clients fictifs).
  await createDefaultServices(ctx, brasserie.id, { serviceCapacity: 60 });
  const tbl = Object.fromEntries((await establishmentTables(ctx, brasserie.id)).map((t) => [t.label, t.id]));
  const R = (
    day: string,
    time: string,
    covers: number,
    name: string,
    table: string | null,
    extra: Record<string, unknown> = {},
  ) =>
    createReservation(ctx, {
      establishmentId: brasserie.id,
      day,
      time,
      covers,
      name: `${name} (démo)`,
      phone: null,
      tableIds: table ? [tbl[table]!] : [],
      force: true,
      ...extra,
    });
  // Fiches clients de démonstration (numéros fictifs 06 00 00 00 9x) : un habitué VIP avec allergie, venu deux fois.
  for (const ago of [21, 7]) {
    const past = await R(addDays(today, -ago), "12:30", 2, "Lefèvre", "1", {
      source: "telephone",
      phone: "0600000091",
    });
    await setReservationStatus(ctx, past.reservation.id, "arrivee");
    await setReservationStatus(ctx, past.reservation.id, "terminee");
  }
  const lefevre = await R(today, "12:00", 2, "Lefèvre", "1", {
    source: "telephone",
    phone: "0600000091",
    firstName: "Claire",
  });
  await updateCustomer(ctx, lefevre.reservation.customerId!, {
    lastName: "Lefèvre (démo)",
    firstName: "Claire",
    phone: "0600000091",
    vip: true,
    allergies: "Fruits à coque",
    allergyConsent: true,
    preferences: "Table près de la fenêtre",
  });
  await setConsent(ctx, lefevre.reservation.customerId!, { email: false, sms: true, source: "oral" });
  // Doublon volontaire (fiche créée à la main avec l'e-mail) pour montrer la fusion des fiches.
  await createCustomer(ctx, {
    lastName: "Lefèvre (démo)",
    firstName: "C.",
    email: "lefevre.demo@example.com",
    notes: "Fiche saisie depuis un e-mail (doublon de démonstration)",
  });
  await R(today, "12:30", 4, "Moreau", "4", { source: "site", request: "Chaise haute" });
  const garnier = await R(today, "20:00", 6, "Garnier", "6", {
    source: "thefork",
    request: "Anniversaire",
    phone: "0600000092",
  });
  if (garnier.reservation.customerId) {
    await updateCustomer(ctx, garnier.reservation.customerId, {
      lastName: "Garnier (démo)",
      firstName: "Hugo",
      phone: "0600000092",
      email: "garnier.demo@example.com",
    });
    await setConsent(ctx, garnier.reservation.customerId, { email: true, sms: false, source: "ecrit" });
  }
  await R(today, "20:30", 2, "Roux", null, { status: "en_attente", source: "email" });
  await R(addDays(today, 1), "19:30", 5, "Fournier", "12", { source: "telephone" });
  // Banque de démonstration : compte ouvert il y a 70 jours, relevé fictif (remises carte, URSSAF, loyer, salaires, énergie), flux prévus.
  const bank = await saveAccount(ctx, null, {
    establishmentId: brasserie.id,
    name: "Compte courant (démo)",
    bankName: "Banque fictive",
    ibanLast4: "0000",
    openingBalance: "18000.00",
    openingDate: addDays(today, -400),
    alertThreshold: "5000",
  });
  await createDefaultRules(ctx);
  const stmt = ["Date;Libellé;Montant"];
  for (let i = 400; i >= 1; i--) {
    const d = addDays(today, -i);
    const dom = Number(d.slice(8, 10));
    stmt.push(
      `${d.split("-").reverse().join("/")};REMISE CARTE DEMO ${d.replace(/-/g, "")};${cents(380_000 + rnd() * 160_000).replace(".", ",")}`,
    );
    if (dom === 5) stmt.push(`${d.split("-").reverse().join("/")};PRLV LOYER SCI FICTIVE;-14400,00`);
    if (dom === 15)
      stmt.push(
        `${d.split("-").reverse().join("/")};PRLV SEPA URSSAF DEMO;-${cents(780_000 + rnd() * 60_000).replace(".", ",")}`,
      );
    if (dom === 20)
      stmt.push(
        `${d.split("-").reverse().join("/")};PRLV EDF DEMO;-${cents(160_000 + rnd() * 40_000).replace(".", ",")}`,
      );
    if (dom === 28) stmt.push(`${d.split("-").reverse().join("/")};VIR SALAIRES DEMO;-38500,00`);
    if (dom === 24)
      stmt.push(
        `${d.split("-").reverse().join("/")};PRLV DGFIP TVA DEMO;-${cents(1_050_000 + rnd() * 250_000).replace(".", ",")}`,
      );
    if (i % 7 === 3 || i % 7 === 6)
      stmt.push(
        `${d.split("-").reverse().join("/")};VIR GROSSISTE FICTIF;-${cents(450_000 + rnd() * 150_000).replace(".", ",")}`,
      );
  }
  await importStatement(ctx, { accountId: bank.id, fileName: "releve-demo.csv", content: stmt.join("\n") });
  const nextMonthDay = (dom: number) => {
    const d = today.slice(0, 8) + String(dom).padStart(2, "0");
    return d > today ? d : addDays(monthBounds(today, -1).start, dom - 1);
  };
  await savePlanItem(ctx, null, {
    establishmentId: brasserie.id,
    label: "Loyer (démo)",
    category: "loyer",
    direction: "out",
    amount: "14400",
    startDate: nextMonthDay(5),
    recurrence: "monthly",
  });
  await savePlanItem(ctx, null, {
    establishmentId: brasserie.id,
    label: "URSSAF (démo)",
    category: "charges_sociales",
    direction: "out",
    amount: "8100",
    startDate: nextMonthDay(15),
    recurrence: "monthly",
  });
  await savePlanItem(ctx, null, {
    establishmentId: brasserie.id,
    label: "Salaires (démo)",
    category: "salaires",
    direction: "out",
    amount: "38500",
    startDate: nextMonthDay(28),
    recurrence: "monthly",
  });
  await savePlanItem(ctx, null, {
    establishmentId: brasserie.id,
    label: "TVA (démo)",
    category: "impots_tva",
    direction: "out",
    amount: "11500",
    startDate: nextMonthDay(24),
    recurrence: "monthly",
  });
  // Devis fictif envoyé (aucun e-mail : la boîte d'envoi n'est pas configurée dans la démo).
  const demoQuote = await createQuote(
    ctx,
    {
      establishmentId: brasserie.id,
      title: "Repas de fin d'année (démo)",
      eventKind: "seminaire",
      eventDate: addDays(today, 20),
      eventTime: "20:00",
      guests: 30,
      clientName: "Paul Martin (démo)",
      clientCompany: "Société Exemple (démo)",
      clientEmail: "devis.demo@example.com",
      validUntil: addDays(today, 14),
      depositPercent: "30",
      lines: [
        {
          label: "Menu de fête (démo)",
          description: "Entrée, plat, dessert",
          quantity: "30",
          unitPriceTtc: "48",
          vatRate: "10",
        },
        { label: "Forfait vins (démo)", quantity: "30", unitPriceTtc: "15", vatRate: "20" },
      ],
    },
    today,
  );
  await sendQuote(ctx, demoQuote.id, "http://localhost", { email: false });
  // Demandes commerciales fictives : l'une liée au devis envoyé, l'autre à relancer (en retard).
  const demoLead = await createLead(ctx, {
    establishmentId: brasserie.id,
    title: "Repas de fin d'année (démo)",
    eventKind: "seminaire",
    eventDate: addDays(today, 20),
    guests: 30,
    budgetTtc: "2000",
    contactName: "Paul Martin (démo)",
    company: "Société Exemple (démo)",
    email: "devis.demo@example.com",
    source: "telephone",
    nextActionOn: addDays(today, 3),
    nextAction: "Appeler pour la réponse au devis",
  });
  await attachQuote(ctx, demoLead.id, demoQuote.id);
  const demoLead2 = await createLead(ctx, {
    establishmentId: brasserie.id,
    title: "Anniversaire 40 ans (démo)",
    eventKind: "privatisation",
    eventDate: addDays(today, 45),
    guests: 60,
    budgetTtc: "4500",
    contactName: "Sarah Durand (démo)",
    source: "site",
  });
  await addActivity(ctx, demoLead2.id, {
    kind: "appel",
    text: "Souhaite privatiser la salle du haut, compare avec un autre lieu (démo).",
    nextActionOn: addDays(today, -1),
    nextAction: "Envoyer la proposition de menu",
  });
  // Simulation de rachat fictive (chiffres d'exemple, aucune affaire réelle).
  await createScenario(ctx, {
    name: "Rachat d'un bistrot voisin (démo)",
    kind: "rachat_fonds",
    price: "320000",
    fees: "28000",
    works: "45000",
    workingCapital: "12000",
    equity: "90000",
    loanRatePct: "4.2",
    loanYears: 7,
    revenueHt: "680000",
    ebe: "118000",
    adjustments: "15000",
    ownerPay: "42000",
    maintenanceCapex: "6000",
    notes: "Chiffres d'exemple pour la démonstration.",
  });
  // Règle d'automatisation fictive (cloche seulement ; aucun e-mail n'est jamais envoyé depuis la démonstration).
  await createRule(ctx, {
    name: "Ruptures et produits sous le minimum (démo)",
    trigger: "stock",
    minSeverity: "warning",
    recipientIds: [ctx.userId],
  });
  // Avis clients fictifs (aucun lien avec une plateforme réelle).
  const demoReviews = [
    {
      rating: 5,
      author: "Claire M. (démo)",
      text: "Accueil chaleureux, blanquette excellente. On reviendra !",
      days: 3,
      source: "google" as const,
    },
    {
      rating: 4,
      author: "Hugo (démo)",
      text: "Très bon repas, un peu d'attente au dessert.",
      days: 9,
      source: "google" as const,
    },
    {
      rating: 2,
      author: "Nadia B. (démo)",
      text: "Plat arrivé tiède et serveur débordé samedi soir.",
      days: 4,
      source: "google" as const,
    },
    {
      rating: 5,
      author: "Tom (démo)",
      text: "Terrasse au top, prix raisonnables.",
      days: 20,
      source: "tripadvisor" as const,
    },
    { rating: 3, author: null, text: "Correct sans plus.", days: 40, source: "thefork" as const },
  ];
  for (const r of demoReviews) {
    const added = await addReview(
      ctx,
      {
        establishmentId: brasserie.id,
        source: r.source,
        reviewedOn: addDays(today, -r.days),
        rating: r.rating,
        author: r.author,
        text: r.text,
      },
      today,
    );
    if (r.rating === 5 && r.source === "google")
      await saveReply(ctx, added.id, "Merci Claire pour ce joli message, à très bientôt ! L'équipe (démo)");
  }
  await saveSettings(ctx, brasserie.id, {
    reviewUrl: "https://example.com/avis-demo",
    signature: "L'équipe de la Brasserie (démo)",
  });
  // Actualités Google fictives (v0.133) : une à valider (modèle), une planifiée, une « publiée (démo) » sans identifiant Google.
  // Rien n'est jamais envoyé à Google depuis la démonstration ; publication automatique laissée désactivée.
  await saveGooglePostSettings(ctx, brasserie.id, {
    enabled: true,
    scheduleMode: "per_week",
    weekdays: [2, 5],
    perWeek: 2,
    postTime: "10:00",
    leadHours: 48,
    srcMenu: true,
    srcEvents: true,
    srcHours: true,
    srcBestSellers: true,
    srcSeasonal: true,
    srcReviews: true,
    srcPhotos: true,
    reviewMinRating: 5,
    defaultCtaType: null,
    defaultCtaUrl: null,
    language: "fr",
  });
  await createGooglePost(ctx, brasserie.id, {
    topicType: "STANDARD",
    summary: "Notre carte d'hiver arrive vendredi : pot-au-feu, gratin de cardons et chocolat chaud maison. (démo)",
    ctaType: "CALL",
    scheduledFor: `${addDays(today, 3)}T10:00`,
  });
  const gpDemo = (
    status: "brouillon" | "publie",
    day: string,
    summary: string,
    extra: { source: string; generator: string } & Partial<typeof schema.googlePosts.$inferInsert>,
  ): typeof schema.googlePosts.$inferInsert => ({
    organizationId: ctx.organizationId,
    establishmentId: brasserie.id,
    topicType: "STANDARD",
    summary,
    publicToken: randomBytes(24).toString("base64url"),
    scheduledFor: parisInstant(day, "10:00"),
    status,
    ...extra,
  });
  await db.insert(schema.googlePosts).values([
    gpDemo(
      "brouillon",
      addDays(today, 2),
      "Merci à nos clients ! « Accueil chaleureux, blanquette excellente. On reviendra ! » (avis 5 étoiles). Toute l'équipe de la Brasserie vous attend. (démo)",
      {
        source: "avis",
        sourceKey: "demo-avis",
        generator: "modele",
        rationale: "Avis récent de 5 étoiles (extrait anonyme). (Modèle ALTAIR : aucune clé d'IA active.)",
        facts: {
          source: "avis",
          key: "demo-avis",
          rating: 5,
          excerpt: "Accueil chaleureux, blanquette excellente. On reviendra !",
        },
      },
    ),
    gpDemo(
      "publie",
      addDays(today, -4),
      "Ce week-end, brunch maison de 11 h à 15 h : œufs brouillés, pancakes et jus pressés. (démo)",
      {
        source: "manuel",
        generator: "humain",
        approvedBy: ctx.userId,
        approvedAt: parisInstant(addDays(today, -5), "09:00"),
        publishedAt: parisInstant(addDays(today, -4), "10:00"),
        attempts: 1,
      },
    ),
  ]);
  // Campagne e-mail fictive en brouillon (jamais envoyée : organisation de démonstration).
  await createCampaign(ctx, {
    establishmentId: brasserie.id,
    title: "Carte d'hiver (démo)",
    segment: "accord",
    subject: "{prénom}, notre carte d'hiver arrive",
    body: "Bonjour {prénom},\n\nNotre carte d'hiver arrive vendredi : pot-au-feu, gratin de cardons et chocolat chaud maison.\n\nRéservez votre table en répondant à cet e-mail.\n\nÀ très vite,\nL'équipe (démo)",
  });
  // Documents fictifs avec échéances (sans fichier).
  await addDocument(
    ctx,
    {
      establishmentId: brasserie.id,
      category: "assurance",
      title: "Assurance multirisque (démo)",
      party: "Assureur fictif",
      expiresOn: addDays(today, 40),
      annualCost: "3200",
    },
    null,
  );
  await addDocument(
    ctx,
    {
      establishmentId: brasserie.id,
      category: "controle",
      title: "Nettoyage de la hotte (démo)",
      party: "Prestataire fictif",
      expiresOn: addDays(today, -5),
    },
    null,
  );
  await addDocument(
    ctx,
    {
      establishmentId: brasserie.id,
      category: "bail",
      title: "Bail commercial (démo)",
      expiresOn: addDays(today, 900),
    },
    null,
  );
  await saveTask(ctx, null, {
    establishmentId: brasserie.id,
    title: "Vérifier les DLC de la chambre froide (démo)",
    frequency: "daily",
    dueTime: "10:00",
    category: "hygiene",
  });
  await saveTask(ctx, null, {
    establishmentId: brasserie.id,
    title: "Sortir les poubelles (démo)",
    frequency: "daily",
    dueTime: "23:30",
    category: "hygiene",
  });
  await saveTask(ctx, null, {
    establishmentId: brasserie.id,
    title: "Commande boucher (démo)",
    frequency: "weekly",
    weekdays: [1, 4],
    dueTime: "10:00",
    category: "commandes",
  });
  await saveTask(ctx, null, {
    establishmentId: brasserie.id,
    title: "Inventaire du mois (démo)",
    frequency: "monthly",
    monthDay: 31,
    category: "commandes",
  });
  await recordTrace(
    ctx,
    {
      establishmentId: brasserie.id,
      productLabel: "Crème fraîche 35 % (démo)",
      usage: "ouverture",
      lotNumber: "DEMO-L001",
      dlc: "2030-01-15",
      allergens: ["lait"],
    },
    null,
  );
  await startProductTemperature(ctx, {
    establishmentId: brasserie.id,
    kind: "coeur_chaud",
    productLabel: "Poulet rôti (démo)",
    temperature: "74",
  });

  // Achats rentables (v0.85, démo) : deux offres comparées au kg (sac de 5 kg et vrac au kg), puis un transfert Brasserie → Café.
  const minoterie = await createSupplier(ctx, { name: "Minoterie fictive (démo)" });
  const grossiste = await createSupplier(ctx, { name: "Grossiste fictif (démo)" });
  await createInvoice(ctx, {
    establishmentId: brasserie.id,
    supplierId: grossiste.id,
    invoiceNumber: "DEMO-F-001",
    invoiceDate: addDays(today, -20),
    lines: [
      {
        label: "Farine T55 (démo)",
        category: "food",
        quantity: "20",
        unit: "kg",
        unitPriceHt: "1.10",
        vatRate: "5,5",
        trackPrice: true,
      },
    ],
  });
  const [farine] = await db
    .select({ id: schema.purchaseItems.id })
    .from(schema.purchaseItems)
    .where(
      and(
        eq(schema.purchaseItems.organizationId, ctx.organizationId),
        eq(schema.purchaseItems.name, "Farine T55 (démo)"),
      ),
    );
  await saveOffer(ctx, {
    itemId: farine!.id,
    supplierId: minoterie.id,
    supplierRef: "DEMO-SAC5",
    label: "Sac de 5 kg (démo)",
    priceHt: "4,60",
    contentQuantity: "5",
    contentUnit: "kg",
    priceDate: addDays(today, -10),
  });
  await saveOffer(ctx, {
    itemId: farine!.id,
    supplierId: grossiste.id,
    label: "Vrac au kg (démo)",
    priceHt: "1,10",
    contentQuantity: "1",
    contentUnit: "kg",
    priceDate: addDays(today, -20),
  });
  const stockCount = await createInventory(ctx, {
    establishmentId: brasserie.id,
    countDate: addDays(today, -15),
    label: "Inventaire (démo)",
  });
  await saveInventoryCounts(ctx, stockCount.id, [{ itemId: farine!.id, quantity: "15" }]);
  await validateInventory(ctx, stockCount.id);
  await createTransfer(ctx, {
    fromEstablishmentId: brasserie.id,
    toEstablishmentId: cafe.id,
    transferDate: addDays(today, -3),
    comment: "Dépannage du Café (démo)",
    lines: [{ itemId: farine!.id, quantity: "3", unit: "kg" }],
  });

  await seedDemoPurchasing(ctx, brasserie.id, today);

  return { brasserie, cafe };
}

/**
 * Achats de démonstration (audit total v0.700 AX-04, v0.704) : avant, un seul produit et aucune commande, rien à juger
 * dans Commander, Suivi des commandes ou Meilleur prix. Quatre fournisseurs FICTIFS, une facture chacun (elle crée les
 * produits et leur prix), puis trois bons : un brouillon, un envoyé, un reçu. Noms et prix inventés, jamais de vraie marque.
 */
async function seedDemoPurchasing(ctx: AccessContext, establishmentId: string, today: string) {
  const catalogue: {
    supplier: string;
    lines: [string, "food" | "beverage", string, "kg" | "L" | "pièce" | "bouteille", string][];
  }[] = [
    {
      supplier: "Maraîcher fictif (démo)",
      lines: [
        ["Pommes de terre (démo)", "food", "25", "kg", "0.95"],
        ["Oignons jaunes (démo)", "food", "10", "kg", "1.20"],
        ["Salade batavia (démo)", "food", "12", "pièce", "0.85"],
        ["Tomates grappe (démo)", "food", "8", "kg", "2.90"],
      ],
    },
    {
      supplier: "Boucherie fictive (démo)",
      lines: [
        ["Poulet fermier (démo)", "food", "10", "kg", "8.40"],
        ["Bœuf haché 15 % (démo)", "food", "6", "kg", "11.20"],
        ["Lardons fumés (démo)", "food", "3", "kg", "7.60"],
      ],
    },
    {
      supplier: "Crèmerie fictive (démo)",
      lines: [
        ["Beurre doux (démo)", "food", "5", "kg", "9.10"],
        ["Crème entière 35 % (démo)", "food", "6", "L", "4.30"],
        ["Œufs frais (démo)", "food", "90", "pièce", "0.24"],
      ],
    },
    {
      supplier: "Cave fictive (démo)",
      lines: [
        ["Vin rouge en BIB (démo)", "beverage", "20", "L", "4.80"],
        ["Eau gazeuse 1 l (démo)", "beverage", "24", "bouteille", "0.62"],
        ["Café en grains (démo)", "beverage", "3", "kg", "14.50"],
      ],
    },
  ];
  const suppliers: { id: string; items: { id: string; qty: string; price: string }[] }[] = [];
  for (const [n, c] of catalogue.entries()) {
    const sup = await createSupplier(ctx, { name: c.supplier });
    await createInvoice(ctx, {
      establishmentId,
      supplierId: sup.id,
      invoiceNumber: `DEMO-F-1${n}0`,
      invoiceDate: addDays(today, -12 + n),
      lines: c.lines.map(([label, category, quantity, unit, unitPriceHt]) => ({
        label,
        category,
        quantity,
        unit,
        unitPriceHt,
        vatRate: category === "beverage" ? "20" : "5,5",
        trackPrice: true,
      })),
    });
    const rows = await db
      .select({ id: schema.purchaseItems.id, name: schema.purchaseItems.name })
      .from(schema.purchaseItems)
      .where(
        and(
          eq(schema.purchaseItems.organizationId, ctx.organizationId),
          inArray(
            schema.purchaseItems.name,
            c.lines.map((l) => l[0]),
          ),
        ),
      );
    const byName = new Map(rows.map((r) => [r.name, r.id]));
    // Une référence par produit chez son fournisseur : Mercuriales et Meilleur prix ont de quoi comparer.
    for (const [k, [label, , , unit, price]] of c.lines.entries())
      await saveOffer(ctx, {
        itemId: byName.get(label)!,
        supplierId: sup.id,
        supplierRef: `DEMO-${n + 1}${String(k + 1).padStart(2, "0")}`,
        label,
        priceHt: price.replace(".", ","),
        contentQuantity: "1",
        contentUnit: unit,
        priceDate: addDays(today, -12 + n),
      });
    suppliers.push({
      id: sup.id,
      items: c.lines.map(([label, , quantity, , price]) => ({ id: byName.get(label)!, qty: quantity, price })),
    });
  }
  // Le grossiste fictif propose aussi les pommes de terre et le beurre, un peu plus cher : Meilleur prix a un choix à montrer.
  const grossiste = await db
    .select({ id: schema.suppliers.id })
    .from(schema.suppliers)
    .where(
      and(
        eq(schema.suppliers.organizationId, ctx.organizationId),
        eq(schema.suppliers.name, "Grossiste fictif (démo)"),
      ),
    );
  if (grossiste[0])
    for (const [s, k, price, unit] of [
      [0, 0, "1,05", "kg"],
      [2, 0, "9,60", "kg"],
    ] as const)
      await saveOffer(ctx, {
        itemId: suppliers[s]!.items[k]!.id,
        supplierId: grossiste[0].id,
        supplierRef: `DEMO-G${s}${k}`,
        label: "Offre grossiste (démo)",
        priceHt: price,
        contentQuantity: "1",
        contentUnit: unit,
        priceDate: addDays(today, -5),
      });
  // Trois bons de commande : brouillon (maraîcher), envoyé (crèmerie), reçu (boucherie).
  const order = async (s: (typeof suppliers)[number], days: number) => {
    const o = await createOrder(ctx, { establishmentId, supplierId: s.id, expectedDate: addDays(today, days) });
    await saveOrderDraft(ctx, o.id, {
      expectedDate: addDays(today, days),
      lines: s.items.map((i) => ({ itemId: i.id, amount: i.qty, unitPriceHt: i.price })),
    });
    return o;
  };
  await order(suppliers[0]!, 2);
  const sent = await order(suppliers[2]!, 1);
  await sendOrder(ctx, sent.id, db, { approved: true });
  const received = await order(suppliers[1]!, 1);
  await sendOrder(ctx, received.id, db, { approved: true });
  const lines = await db
    .select({
      id: schema.purchaseOrderLines.id,
      qty: schema.purchaseOrderLines.quantity,
      price: schema.purchaseOrderLines.unitPriceHt,
    })
    .from(schema.purchaseOrderLines)
    .where(eq(schema.purchaseOrderLines.orderId, received.id));
  await receiveOrder(ctx, received.id, {
    receivedDate: today,
    lines: lines.map((l) => ({
      lineId: l.id,
      receivedQuantity: l.qty,
      receivedUnitPriceHt: l.price,
    })),
  });
}
