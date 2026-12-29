/**
 * Remplissage automatique de la configuration (§20, étapes 13 et 14) à partir des données déjà reçues, sans saisie :
 * - la carte, depuis les produits vendus des ventes importées (format v2) : une fiche par produit, au dernier prix TTC vendu,
 *   reliée aussitôt au produit vendu (correspondance) pour le stock théorique et le menu engineering ;
 * - les fournisseurs, depuis les tiers des factures fournisseurs synchronisées de Pennylane.
 * Rien n'est créé sans la validation d'une personne habilitée : ALTAIR propose, la direction coche et valide.
 * Les fiches créées n'ont pas d'ingrédients : leur coût matière reste « Donnée manquante » jusqu'à ce qu'on les complète.
 */
import { contractYearErrors, ficheContactErrors } from "@/lib/contact";
import { heuresSaisies } from "@/lib/format/heures-saisies";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { normalizeLabelKey } from "@/lib/finance/sales-metrics-commun";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { COURSES } from "@/lib/services/purchasing/recipes-commun";
import { setProductMapping } from "@/lib/services/purchasing/sales-recipes";
import { createSupplier, supplierSchema } from "@/lib/services/purchasing/purchases-fournisseurs";
import {
  contractSchema,
  employeeSchema,
  type ContractInput,
  type EmployeeInput,
} from "@/lib/services/team/team-commun";
import { createEmployee } from "@/lib/services/team/team";
import { ageAt, belowMinimum } from "@/lib/team/minimum-wage";
import { pluriel } from "@/lib/format/pluriel";
import { todayParis } from "@/lib/web/scope";
import { contractKindLabel, hcrPosition, HCR_POSITIONS } from "@/lib/team/hr";
import { requireEstablishment } from "@/lib/services/core/scope";
import type { z } from "zod";
import {
  EMPLOYEE_FIELDS,
  SUPPLIER_FIELDS,
  nameKey,
  parseCddReason,
  parseContractKind,
  parseFrDate,
  parseFrDecimal,
  parseGender,
  parseSetupFile,
  restorePhoneZero,
  restorePostalZero,
  personKey,
} from "@/lib/imports/setup-files";

type SupplierInput = z.input<typeof supplierSchema>;
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { guessCourseOf } from "@/lib/recipes/course";
import { DomainError, raisonLisible } from "@/lib/errors";

export class AutofillError extends DomainError {}
export type CourseCode = (typeof COURSES)[number]["code"];

export type MenuCandidate = {
  key: string;
  label: string;
  code: string | null;
  category: string | null;
  course: CourseCode;
  priceTtc: string | null;
  vatRate: string;
  quantity: string;
  lastSale: string;
};

/**
 * Produits vendus (ventes v2 de l'organisation) qui n'ont ni correspondance ni fiche du même nom.
 * Prix = dernier prix unitaire TTC vendu (montant TTC ÷ quantité, calcul en numérique PostgreSQL, arrondi au centime).
 */
export async function menuCandidates(ctx: AccessContext, dbx: DB = defaultDb): Promise<MenuCandidate[]> {
  assertPermission(ctx, "recipes.manage");
  const S = schema.salesEntries;
  const rows = await dbx
    .select({
      product: S.product,
      code: S.productCode,
      category: S.category,
      vatRate: S.vatRate,
      businessDate: S.businessDate,
      unit: sql<
        string | null
      >`case when ${S.quantity} > 0 and ${S.amountTtc} > 0 then round(${S.amountTtc} / ${S.quantity}, 2)::text end`,
      quantity: sql<string>`coalesce(${S.quantity}, 0)::text`,
    })
    .from(S)
    .where(and(eq(S.organizationId, ctx.organizationId), isNotNull(S.product)))
    .orderBy(desc(S.businessDate), desc(S.createdAt));
  if (!rows.length) return [];
  const [mappings, recipes] = await Promise.all([
    dbx
      .select({ key: schema.salesProductRecipes.matchKey })
      .from(schema.salesProductRecipes)
      .where(eq(schema.salesProductRecipes.organizationId, ctx.organizationId)),
    dbx
      .select({ name: schema.recipes.name })
      .from(schema.recipes)
      .where(eq(schema.recipes.organizationId, ctx.organizationId)),
  ]);
  const known = new Set([...mappings.map((m) => m.key), ...recipes.map((r) => normalizeLabelKey(r.name))]);
  const out = new Map<string, MenuCandidate & { qty: bigint }>();
  for (const r of rows) {
    const label = (r.product ?? "").trim().replace(/\s+/g, " ");
    if (label.length < 2 || label.length > 120) continue;
    const key = normalizeLabelKey(label);
    if (known.has(key)) continue;
    // Quantités additionnées en millièmes entiers (jamais de flottant).
    const [i, f = ""] = r.quantity.split(".");
    const milli = BigInt(i || "0") * 1000n + BigInt((f + "000").slice(0, 3));
    const cur = out.get(key);
    if (cur) {
      cur.qty += milli;
      cur.priceTtc ??= r.unit;
      cur.code ??= r.code;
      cur.category ??= r.category;
      continue;
    }
    out.set(key, {
      key,
      label,
      code: r.code,
      category: r.category,
      course: guessCourseOf({ name: label, category: r.category, sellingPriceTtc: r.unit }),
      priceTtc: r.unit,
      vatRate: r.vatRate,
      quantity: "0",
      lastSale: r.businessDate,
      qty: milli,
    });
  }
  return [...out.values()]
    .map(({ qty, ...c }) => ({
      ...c,
      quantity: `${qty / 1000n}${
        qty % 1000n
          ? "," +
            String(qty % 1000n)
              .padStart(3, "0")
              .replace(/0+$/, "")
          : ""
      }`,
      _q: qty,
    }))
    .sort((a, b) => (a._q === b._q ? a.label.localeCompare(b.label, "fr") : a._q > b._q ? -1 : 1))
    .map(({ _q, ...c }) => c);
}

/** Crée les fiches de la carte pour les produits choisis et les relie aux ventes. Ignore ce qui a été traité entre-temps. */
export async function createMenuFromSales(
  ctx: AccessContext,
  picks: { key: string; course?: string }[],
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "recipes.manage");
  if (ctx.establishmentIds !== null) throw new PermissionDeniedError("establishment");
  if (!picks.length) throw new AutofillError("Cochez au moins un produit.");
  if (picks.length > 500) throw new AutofillError("500 produits au plus à la fois.");
  const byKey = new Map((await menuCandidates(ctx, dbx)).map((c) => [c.key, c]));
  const codes = new Set<string>(COURSES.map((c) => c.code));
  const created: string[] = [];
  for (const p of picks) {
    const c = byKey.get(p.key);
    if (!c) continue;
    const course = p.course && codes.has(p.course) ? p.course : c.course;
    // Un plat et son lien avec les ventes ensemble : une coupure laissait une fiche sans ventes (C13-228).
    await dbx.transaction(async (tx) => {
      const recipe = await saveRecipe(
        ctx,
        null,
        { name: c.label, course, portions: "1", sellingPriceTtc: c.priceTtc, vatRate: c.vatRate, lines: [] },
        tx,
      );
      await setProductMapping(ctx, { label: c.label, recipeId: recipe.id, portionsPerSale: "1", code: c.code }, tx);
    });
    created.push(c.label);
  }
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "onboarding.menu_from_sales",
    entityType: "organization",
    entityId: ctx.organizationId,
    after: { count: created.length, names: created.slice(0, 50) },
  });
  return { created };
}

export type SupplierCandidate = { key: string; name: string; invoices: number; lastInvoice: string | null };

/** Tiers des factures fournisseurs Pennylane sans fournisseur du même nom dans ALTAIR. */
export async function supplierCandidates(ctx: AccessContext, dbx: DB = defaultDb): Promise<SupplierCandidate[]> {
  assertPermission(ctx, "purchases.manage");
  const P = schema.pennylaneRecords;
  const rows = await dbx
    .select({ name: P.thirdParty, n: sql<number>`count(*)::int`, last: sql<string | null>`max(${P.date})::text` })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.kind, "supplier_invoice"),
        isNotNull(P.thirdParty),
        // Une facture retirée de Pennylane ne fait plus proposer son fournisseur (C19-210).
        sql`${P.raw}->>'archived_at' IS NULL`,
      ),
    )
    .groupBy(P.thirdParty);
  const existing = new Set(
    (
      await dbx
        .select({ name: schema.suppliers.name })
        .from(schema.suppliers)
        .where(eq(schema.suppliers.organizationId, ctx.organizationId))
    ).map((s) => normalizeLabelKey(s.name)),
  );
  const out = new Map<string, SupplierCandidate>();
  for (const r of rows) {
    const name = (r.name ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
    if (name.length < 2) continue;
    const key = normalizeLabelKey(name);
    if (existing.has(key)) continue;
    const cur = out.get(key);
    if (cur) {
      cur.invoices += r.n;
      if (r.last && (!cur.lastInvoice || r.last > cur.lastInvoice)) cur.lastInvoice = r.last;
      // Variantes d'écriture (« METRO », « Metro ») : garder la forme en casse mixte, sinon la première dans l'ordre alphabétique.
      const caps = (v: string) => v === v.toUpperCase();
      if ((caps(cur.name) && !caps(name)) || (caps(cur.name) === caps(name) && name < cur.name)) cur.name = name;
      continue;
    }
    out.set(key, { key, name, invoices: r.n, lastInvoice: r.last });
  }
  return [...out.values()].sort((a, b) => b.invoices - a.invoices || a.name.localeCompare(b.name, "fr"));
}

/** Crée les fournisseurs choisis parmi les tiers Pennylane. */
export async function createSuppliersFromPennylane(ctx: AccessContext, keys: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  if (!keys.length) throw new AutofillError("Cochez au moins un fournisseur.");
  const byKey = new Map((await supplierCandidates(ctx, dbx)).map((c) => [c.key, c]));
  const created: string[] = [];
  for (const k of new Set(keys)) {
    const c = byKey.get(k);
    if (!c) continue;
    await createSupplier(
      ctx,
      { name: c.name, notes: "Créé depuis les factures Pennylane (configuration guidée)." } as never,
      dbx,
    );
    created.push(c.name);
  }
  return { created };
}

/* ───────────── Import en masse par fichier (salariés, fournisseurs) ───────────── */

export type ImportLine = { line: number; label: string; status: "new" | "duplicate" | "error"; message: string | null };
export type ImportReport = { lines: ImportLine[]; created: number; dryRun: boolean; columns: Record<string, string> };

const firstIssue = (e: unknown) => raisonLisible(e, "Ligne invalide");

/**
 * Salariés depuis un fichier (export du logiciel de paie, tableur). Aperçu (dryRun) puis création, tout ou rien.
 * Doublon = même prénom et nom déjà présents dans l'organisation ou plus haut dans le fichier, sauf dates de naissance différentes. NIR et IBAN ne sont jamais lus
 * depuis un fichier. Audit RH R-22 (v0.438) : quand la ligne donne le poste, le type de contrat et la date d'entrée, le contrat
 * est créé avec (heures, taux, fin, motif) et l'équipe suit le poste ; sans ces colonnes, le contrat se complète sur la fiche.
 */
export async function importEmployeesFile(
  ctx: AccessContext,
  input: { establishmentId: string; fileName: string; bytes: Uint8Array; defaultTeam?: string; dryRun: boolean },
  dbx: DB = defaultDb,
): Promise<ImportReport> {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, input.establishmentId, dbx);
  const parsed = parseSetupFile(input.fileName, input.bytes, EMPLOYEE_FIELDS);
  const people = (q: Pick<DB, "select">) =>
    q
      .select({
        f: schema.employees.firstName,
        l: schema.employees.birthName,
        u: schema.employees.lastName,
        b: schema.employees.birthDate,
      })
      .from(schema.employees)
      .where(eq(schema.employees.organizationId, ctx.organizationId));
  const existing = await people(dbx);
  // Deux homonymes nés à des dates différentes sont deux personnes (C02-031) ; sans date d'un côté, on garde l'avertissement.
  const seen = new Map<string, (string | null)[]>();
  const remember = (key: string, birth: string | null) => seen.set(key, [...(seen.get(key) ?? []), birth]);
  for (const e of existing) for (const k of new Set([personKey(e.f, e.l), personKey(e.f, e.u)])) remember(k, e.b);
  const team = (input.defaultTeam ?? "").trim() || "Salle";
  const emails = new Map<string, number>();
  const plan: { line: ImportLine; input: (EmployeeInput & { contract?: ContractInput }) | null }[] = parsed.rows.map(
    (r) => {
      const v = r.values;
      const label = `${v.firstName ?? ""} ${v.birthName ?? ""}`.trim() || `Ligne ${r.line}`;
      const key = personKey(v.firstName ?? "", v.birthName ?? "");
      const birthDate = parseFrDate(v.birthDate ?? "");
      if (seen.get(key)?.some((b) => !b || !birthDate || b === birthDate))
        return { line: { line: r.line, label, status: "duplicate", message: "Déjà présent : ignoré." }, input: null };
      if (birthDate === undefined)
        return {
          line: {
            line: r.line,
            label,
            status: "error",
            message: `Date de naissance illisible : « ${v.birthDate} » (JJ/MM/AAAA).`,
          },
          input: null,
        };
      const contract = importedContract(v);
      if (typeof contract === "string")
        return { line: { line: r.line, label, status: "error", message: contract }, input: null };
      const pole = contract ? hcrPosition(contract.position)?.pole : undefined;
      const candidate: EmployeeInput & { contract?: ContractInput } = {
        establishmentId: input.establishmentId,
        team: (pole || v.team || team).slice(0, 40),
        ...(contract ? { contract } : {}),
        firstName: v.firstName ?? "",
        birthName: v.birthName ?? "",
        lastName: v.lastName || null,
        email: v.email || null,
        phone: restorePhoneZero(v.phone ?? "") || null,
        birthDate,
        addressLine: v.addressLine || null,
        postalCode: restorePostalZero(v.postalCode ?? "") || null,
        city: v.city || null,
        gender: parseGender(v.gender ?? ""),
      } as EmployeeInput & { contract?: ContractInput };
      const check = employeeSchema.safeParse(candidate);
      if (!check.success)
        return {
          line: { line: r.line, label, status: "error", message: check.error.issues[0]?.message ?? "Ligne invalide" },
          input: null,
        };
      const contact = ficheContactErrors(check.data)[0]?.message;
      if (contact) return { line: { line: r.line, label, status: "error", message: contact }, input: null };
      remember(key, birthDate);
      const email = candidate.email?.toLowerCase();
      const sameEmail = email ? emails.get(email) : undefined;
      if (email && !sameEmail) emails.set(email, r.line);
      const doubts = importDoubts(birthDate, contract, sameEmail);
      return {
        line: {
          line: r.line,
          label,
          status: "new",
          message:
            (contract
              ? `Avec contrat : ${contractKindLabel(contract.kind)}, ${contract.position}`
              : "Sans contrat : à compléter sur la fiche.") +
            (doubts.length ? `${contract ? "." : ""} À vérifier : ${doubts.join(" ; ")}.` : ""),
        },
        input: candidate,
      };
    },
  );
  const report: ImportReport = {
    lines: plan.map((p) => p.line),
    created: 0,
    dryRun: input.dryRun,
    columns: parsed.columns,
  };
  if (input.dryRun) return report;
  if (plan.some((p) => p.line.status === "error"))
    throw new AutofillError("Corrigez les lignes en erreur avant d'importer (rien n'a été créé).");
  const todo = plan.filter((p) => p.input);
  if (!todo.length) throw new AutofillError("Aucun nouveau salarié dans ce fichier.");
  await dbx.transaction(async (tx) => {
    // C07-079 : le même fichier importé deux fois au même instant annonçait deux créations, et créait des doublons si le
    // premier import durait plus d'une minute (délai de `dejaSaisi`).
    await unSeulGeste(tx, `employees:${ctx.organizationId}`);
    if ((await people(tx)).length !== existing.length)
      throw new AutofillError(
        "La liste des salariés vient de changer. Relancez l'aperçu avant d'importer. Rien n'a été créé.",
      );
    for (const p of todo) {
      try {
        await createEmployee(ctx, p.input!, tx);
      } catch (e) {
        throw new AutofillError(`Ligne ${p.line.line} (${p.line.label}) : ${firstIssue(e)}. Rien n'a été créé.`);
      }
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "onboarding.employees_import",
      entityType: "establishment",
      entityId: input.establishmentId,
      after: { file: input.fileName, created: todo.length },
    });
  });
  return { ...report, created: todo.length };
}

/**
 * Ce qu'une ligne valable a de douteux, dit dès l'aperçu sans bloquer (C07-157) : faute de frappe dans l'année de
 * naissance, taux sous le minimum, même e-mail que plus haut. La fiche le signalait seulement après la création.
 */
function importDoubts(
  birthDate: string | null,
  contract: ContractInput | null,
  sameEmail: number | undefined,
): string[] {
  const out: string[] = [];
  const start = contract?.startDate ?? todayParis();
  if (birthDate) {
    const age = ageAt(birthDate, start);
    if (age < 14) out.push(age < 0 ? "date de naissance après l'embauche" : `${pluriel(age, "an")} à l'embauche`);
  }
  if (contract) {
    const p = hcrPosition(contract.position);
    const low = belowMinimum(
      {
        kind: contract.kind,
        weeklyHours: contract.weeklyHours ?? null,
        hourlyRateGross: contract.hourlyRateGross ?? null,
        monthlyGross: null,
        level: p?.level,
        step: p?.step,
      },
      birthDate,
      start,
      start,
    );
    if (low)
      out.push(
        `taux de ${low.rate.replace(".", ",")} €, sous le ${low.source === "smic" ? "SMIC" : "minimum"} (${low.minimum.replace(".", ",")} €)`,
      );
  }
  if (sameEmail) out.push(`même e-mail que la ligne ${sameEmail}`);
  return out;
}

const posKey = (s: string) => personKey(s, "");
/** Contrat d'une ligne importée : null sans colonnes de contrat, un message d'erreur si incomplet ou illisible. */
function importedContract(v: Record<string, string>) {
  const given = [
    "position",
    "contractKind",
    "startDate",
    "endDate",
    "weeklyHours",
    "hourlyRateGross",
    "cddReason",
  ].filter((k) => (v[k] ?? "").trim());
  if (!given.length) return null;
  const missing = [
    ["position", "le poste"],
    ["contractKind", "le type de contrat"],
    ["startDate", "la date d'entrée"],
  ]
    .filter(([k]) => !(v[k!] ?? "").trim())
    .map(([, l]) => l);
  if (missing.length) return `Contrat incomplet : il manque ${missing.join(", ")}.`;
  const kind = parseContractKind(v.contractKind!);
  if (!kind)
    return `Type de contrat inconnu : « ${v.contractKind} » (CDI, CDD, Extra, Saisonnier, Apprentissage, Stage…).`;
  const startDate = parseFrDate(v.startDate!);
  if (!startDate) return `Date d'entrée illisible : « ${v.startDate} » (JJ/MM/AAAA).`;
  const endDate = parseFrDate(v.endDate ?? "");
  if (endDate === undefined) return `Date de fin illisible : « ${v.endDate} » (JJ/MM/AAAA).`;
  const weeklyHours = parseFrDecimal(heuresSaisies(v.weeklyHours ?? ""));
  if (weeklyHours === undefined) return `Heures par semaine illisibles : « ${v.weeklyHours} ».`;
  const hourlyRateGross = parseFrDecimal(v.hourlyRateGross ?? "");
  if (hourlyRateGross === undefined) return `Taux horaire illisible : « ${v.hourlyRateGross} ».`;
  const cddReason = parseCddReason(v.cddReason ?? "");
  if (cddReason === undefined)
    return `Motif du CDD inconnu : « ${v.cddReason} » (remplacement, accroissement, saisonnier, usage).`;
  // Le poste de la liste HCR (sans accents ni casse) impose sa classification ; un autre intitulé est gardé tel quel.
  const position = HCR_POSITIONS.find((p) => posKey(p.label) === posKey(v.position!))?.label ?? v.position!.trim();
  const candidate = {
    kind,
    startDate,
    endDate,
    position,
    weeklyHours,
    hourlyRateGross,
    cddReason: cddReason ?? (kind === "extra" ? "usage" : kind === "saisonnier" ? "saisonnier" : null),
  };
  const check = contractSchema.safeParse(candidate);
  if (!check.success) return check.error.issues[0]?.message ?? "Contrat invalide";
  const year = contractYearErrors(candidate, todayParis())[0]?.message;
  if (year) return year;
  return candidate as ContractInput & { kind: string; position: string };
}

/** Fournisseurs depuis un fichier (export comptable, ancien logiciel, tableur). Aperçu puis création, tout ou rien. */
export async function importSuppliersFile(
  ctx: AccessContext,
  input: { fileName: string; bytes: Uint8Array; dryRun: boolean },
  dbx: DB = defaultDb,
): Promise<ImportReport> {
  assertPermission(ctx, "purchases.manage");
  const parsed = parseSetupFile(input.fileName, input.bytes, SUPPLIER_FIELDS);
  const seen = new Set(
    (
      await dbx
        .select({ name: schema.suppliers.name })
        .from(schema.suppliers)
        .where(eq(schema.suppliers.organizationId, ctx.organizationId))
    ).map((s) => nameKey(s.name)),
  );
  const plan: { line: ImportLine; input: SupplierInput | null }[] = parsed.rows.map((r) => {
    const v = r.values;
    const label = v.name || `Ligne ${r.line}`;
    const key = nameKey(v.name ?? "");
    if (seen.has(key))
      return { line: { line: r.line, label, status: "duplicate", message: "Déjà présent : ignoré." }, input: null };
    // Champ vide = absent (undefined), jamais une valeur inventée.
    const opt = (x: string | undefined) => (x && x.trim() ? x.trim() : undefined);
    const candidate = {
      name: v.name ?? "",
      siret: opt((v.siret ?? "").replace(/\s/g, "")),
      vatNumber: opt(v.vatNumber),
      contactName: opt(v.contactName),
      email: opt(v.email),
      phone: opt(restorePhoneZero(v.phone ?? "")),
      addressLine: opt(v.addressLine),
      postalCode: opt(restorePostalZero(v.postalCode ?? "")),
      city: opt(v.city),
      paymentTermsDays: opt((v.paymentTermsDays ?? "").replace(/\D/g, "")),
    } as SupplierInput;
    const check = supplierSchema.safeParse(candidate);
    if (!check.success)
      return {
        line: { line: r.line, label, status: "error", message: check.error.issues[0]?.message ?? "Ligne invalide" },
        input: null,
      };
    seen.add(key);
    return { line: { line: r.line, label, status: "new", message: null }, input: candidate };
  });
  const report: ImportReport = {
    lines: plan.map((p) => p.line),
    created: 0,
    dryRun: input.dryRun,
    columns: parsed.columns,
  };
  if (input.dryRun) return report;
  if (plan.some((p) => p.line.status === "error"))
    throw new AutofillError("Corrigez les lignes en erreur avant d'importer (rien n'a été créé).");
  const todo = plan.filter((p) => p.input);
  if (!todo.length) throw new AutofillError("Aucun nouveau fournisseur dans ce fichier.");
  await dbx.transaction(async (tx) => {
    for (const p of todo) {
      try {
        await createSupplier(ctx, p.input!, tx);
      } catch (e) {
        throw new AutofillError(`Ligne ${p.line.line} (${p.line.label}) : ${firstIssue(e)}. Rien n'a été créé.`);
      }
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "onboarding.suppliers_import",
      entityType: "organization",
      entityId: ctx.organizationId,
      after: { file: input.fileName, created: todo.length },
    });
  });
  return { ...report, created: todo.length };
}
