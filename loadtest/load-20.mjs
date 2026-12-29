// Générateur de charge LOCAL par rôle (jamais vers la production).
// Usage : node loadtest/load-20.mjs <durée_s> <rythme> <salariés_actifs_par_restaurant> [vague]
//  - rythme : 1 = plein service normal, 2 = rush ×2…
//  - salariés actifs : nombre de téléphones « Mon espace » ouverts en même temps par restaurant (18 au plus)
//  - vague : « vague » = tous les salariés ouvrent Mon planning dans la même minute (planning publié)
//  - RAMPE=60 : la première minute (tout le monde arrive, serveur froid) est comptée à part, le total porte sur la suite
import { existsSync, readFileSync } from "node:fs";
import { execSync } from "node:child_process";
const [DUR = 120, SPEED = 1, STAFF = 6] = process.argv.slice(2, 5).map(Number);
const WAVE = process.argv[5] === "vague";
const RAMPE = Number(process.env.RAMPE ?? 0);
const PORT = process.env.PORT ?? "3000";
const HOST = `http://127.0.0.1:${PORT}`;
const R = JSON.parse(readFileSync(new URL("./restaurants.json", import.meta.url)));
const A = JSON.parse(readFileSync(new URL("./actions.json", import.meta.url)));
// Photo de pointage et signature : /tmp/kiosk.jpg et /tmp/sign.png s'ils existent (poids réaliste), sinon de petites
// images valides intégrées (le test ne s'arrête plus faute de fichier).
const fileOr = (path, fallback) => (existsSync(path) ? readFileSync(path).toString("base64") : fallback);
const PHOTO = fileOr(
    "/tmp/kiosk.jpg",
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDrKKKK4TqP/9k=",
  ),
  SIGN = fileOr(
    "/tmp/sign.png",
    "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFUlEQVR4nGNkYGD4z4AHMOGTHD4KAAxTAQ8VzYiVAAAAAElFTkSuQmCC",
  );
const stats = new Map();
const errs = new Map();
const sizes = new Map();
const debut = Date.now();
const montee = [];
const rec = (k, ms, ok, why, bytes = 0) => {
  if (Date.now() - ms < debut + RAMPE * 1000) {
    montee.push(ms);
    if (!ok) errs.set(k + " (montée) " + why, (errs.get(k + " (montée) " + why) ?? 0) + 1);
    return;
  }
  if (!stats.has(k)) stats.set(k, []);
  stats.get(k).push(ms);
  if (bytes) sizes.set(k, Math.max(sizes.get(k) ?? 0, bytes));
  if (!ok) errs.set(k + " " + why, (errs.get(k + " " + why) ?? 0) + 1);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const think = (s) => sleep((s * 1000 * (0.5 + Math.random())) / SPEED);
const end = debut + DUR * 1000;
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const addDays = (iso, n) => {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

async function hit(key, path, token, init = {}) {
  const t = performance.now();
  try {
    const res = await fetch(HOST + path, {
      ...init,
      redirect: "manual",
      headers: { Cookie: `__Host-altair_session=${token}`, Origin: HOST, ...(init.headers ?? {}) },
    });
    const body = await res.text();
    if (body.includes("ne suit pas le pr")) {
      rec(key, performance.now() - t, true, "");
      return "flip";
    }
    const ok =
      res.status === 200 &&
      !body.includes('"ok":false') &&
      !body.includes('"status":"error"') &&
      !body.includes("Erreur technique");
    rec(
      key,
      performance.now() - t,
      ok,
      ok ? "" : `${res.status} ${res.headers.get("location") ?? ""} ${body.slice(0, 160).replace(/\s+/g, " ")}`,
      body.length,
    );
    return ok ? body : null;
  } catch (e) {
    rec(key, performance.now() - t, false, String(e.cause?.code ?? e.message));
    return null;
  }
}
const action = (key, path, token, id, args) =>
  hit(key, path, token, {
    method: "POST",
    headers: { "Next-Action": id, Accept: "text/x-component", "Content-Type": "text/plain;charset=UTF-8" },
    body: JSON.stringify(args),
  });
/** Action avec FormData (useActionState) : encodage React « $K1 », champs préfixés « _1_ », racine « 0 » en dernier (comme le navigateur). */
function formAction(key, path, token, id, prev, fields) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(`_1_${k}`, v);
  fd.append("0", JSON.stringify([prev, "$K1"]));
  return hit(key, path, token, {
    method: "POST",
    headers: { "Next-Action": id, Accept: "text/x-component" },
    body: fd,
  });
}
const stagger = (s) => sleep((Math.random() * s * 1000) / SPEED);

// Borne de pointage : arrivées et départs avec photo + signature.
async function kiosk(r) {
  let k = 0;
  const st = {};
  await stagger(20);
  while (Date.now() < end) {
    await hit("borne › page", "/pointeuse/borne", r.token);
    const emp = r.emps[(k++ * 7) % 20];
    st[emp] = st[emp] === "in" ? "out" : "in";
    if (
      (await action("borne › pointage photo+signature", "/pointeuse/borne", r.token, A.kioskPunchAction, [
        { establishmentId: r.est, employeeId: emp, kind: st[emp], photo: PHOTO, signature: SIGN },
      ])) === "flip"
    )
      st[emp] = st[emp] === "in" ? "out" : "in";
    await think(20);
  }
}
// Tablette HACCP en cuisine (compte du chef).
async function haccpTablet(r) {
  await stagger(15);
  while (Date.now() < end) {
    await hit("chef › HACCP accueil", "/haccp", r.chefToken);
    await action("chef › relevé températures", "/haccp", r.chefToken, A.submitRoundAction, [
      {
        establishmentId: r.est,
        readAt: new Date().toISOString(),
        entries: r.eqs.map((e, n) => ({
          equipmentId: e,
          temperature: n === 3 ? "-19" : "3",
          correctiveAction: "",
          comment: "",
          clientRef: crypto.randomUUID(),
        })),
      },
    ]);
    await think(15);
    await hit(
      "chef › HACCP traçabilité",
      pick(["/haccp/tracabilite", "/haccp/nettoyage", "/haccp/receptions"]),
      r.chefToken,
    );
    await think(15);
  }
}
// Chef de cuisine sur téléphone : Commander, panier partagé, envoi, suivi.
async function chefAchats(r) {
  await stagger(20);
  let n = 0;
  while (Date.now() < end) {
    await hit("chef › Commander", "/achats/catalogue", r.chefToken);
    const sup = r.sups[n++ % r.sups.length];
    const lines = sup.items.slice(0, 6).map((itemId) => ({ itemId, supplierId: sup.id, amount: String(1 + (n % 4)) }));
    await action("chef › panier partagé", "/achats/catalogue", r.chefToken, A.saveSharedCartAction, [
      { establishmentId: r.est, lines, baseVersion: 0, force: true },
    ]);
    await think(10);
    if (n % 3 === 0)
      await formAction(
        "chef › envoyer la commande",
        "/achats/catalogue",
        r.chefToken,
        A.submitCartAction,
        { status: "idle", message: null, results: [] },
        {
          payload: JSON.stringify({
            establishmentId: r.est,
            lines,
            send: true,
            email: false,
            costCenter: "cuisine",
            suppliers: { [sup.id]: { expectedDate: addDays(today, 2) } },
          }),
        },
      );
    await hit("chef › suivi", pick(["/achats/commandes", "/achats/receptions"]), r.chefToken);
    await think(20);
  }
}
// Directeur : accueil, finance, achats, RH, HACCP (21/12 : « /finance », « /stocks » et « /achats/accueil » retirés, ce
// sont des redirections, comptées à tort comme erreurs).
const DIR_PAGES = [
  "/",
  "/finance/mon-argent",
  "/finance/benefice",
  "/finance/factures",
  "/finance/a-payer",
  "/achats/tableau-de-bord",
  "/rh/presence",
  "/rh",
  "/planning",
  "/pointeuse/emargement",
  "/haccp/suivi",
  "/haccp/historique",
  "/equipe",
].filter((p) => !(process.env.NOFIN && p.startsWith("/finance")));
async function director(r) {
  await stagger(10);
  while (Date.now() < end) {
    const p = pick(DIR_PAGES);
    await hit("directeur › " + p, p, r.token);
    await think(12);
  }
}
// Responsable de salle : planning de l'équipe, émargement, absences, modifications de shifts.
async function salle(r) {
  await stagger(10);
  let n = 0;
  while (Date.now() < end) {
    await hit("responsable › /planning", "/planning", r.salleToken);
    await think(8);
    if (n++ % 2 === 0)
      await action("responsable › ajouter un shift", "/planning", r.salleToken, A.quickSaveShift, [
        {
          establishmentId: r.est,
          employeeId: pick(r.emps.slice(9)),
          team: "Salle",
          date: addDays(today, 8 + (n % 6)),
          startTime: "07:00",
          endTime: "09:30",
          breakMinutes: "",
          tag: "",
          note: null,
        },
      ]);
    const p = pick(["/pointeuse/emargement", "/rh/absences", "/equipe", "/pointeuse/semaine"]);
    await hit("responsable › " + p, p, r.salleToken);
    await think(12);
  }
}
// Salarié sur son téléphone : application « Mon espace ».
async function staff(r, k) {
  await stagger(WAVE ? 60 : 30);
  let n = 0;
  while (Date.now() < end) {
    await hit("salarié › Mon planning", "/mon-planning", r.staffTokens[k]);
    if (WAVE) {
      await think(8);
      await hit("salarié › /mon-planning/heures", "/mon-planning/heures", r.staffTokens[k]);
      return;
    }
    await think(20);
    const p = pick([
      "/mon-planning/heures",
      "/mon-planning/absences",
      "/mon-planning/documents",
      "/mon-planning?semaine=" + addDays(today, 7),
    ]);
    await hit("salarié › " + p.split("?")[0], p, r.staffTokens[k]);
    if (!WAVE && n++ % 10 === 9)
      await formAction(
        "salarié › demande d'absence",
        "/mon-planning/absences",
        r.staffTokens[k],
        A.requestMyAbsenceAction,
        { status: "idle", message: null },
        {
          kind: "conge_paye",
          part: "journee",
          // Un autre jour à chaque fois : la même demande deux fois est refusée, à raison.
          startDate: addDays(today, 20 + Math.floor(n / 10)),
          endDate: "",
          comment: "test de charge",
        },
      );
    await think(40);
  }
}

function sample() {
  try {
    const pids = execSync("pgrep -f 'next-server|standalone/cluster.cjs'").toString().trim().split("\n");
    let rss = 0;
    for (const p of pids) {
      try {
        const m = readFileSync(`/proc/${p}/status`, "utf8").match(/VmRSS:\s+(\d+)/);
        if (m) rss += +m[1];
      } catch {}
    }
    return { rssMB: Math.round(rss / 1024) };
  } catch {
    return null;
  }
}
const mem = [];
const memT = setInterval(() => {
  const s = sample();
  if (s) mem.push(s);
}, 2000);
const cpuLines = () =>
  readFileSync("/proc/stat", "utf8")
    .split("\n")
    .filter((l) => /^cpu\d /.test(l))
    .map((l) => l.trim().split(/\s+/).slice(1).map(Number));
const cpu0 = cpuLines();
const jobs = [];
for (const r of R) {
  if (!WAVE) jobs.push(kiosk(r), haccpTablet(r), chefAchats(r), director(r), salle(r));
  else jobs.push(director(r));
  for (let k = 0; k < Math.min(STAFF, r.staffTokens.length); k++) jobs.push(staff(r, k));
}
const t0 = Date.now();
await Promise.all(jobs);
clearInterval(memT);
const cpu1 = cpuLines();
const busy = cpu1.map((v, i) => {
  const d = v.map((x, j) => x - cpu0[i][j]);
  const tot = d.reduce((a, b) => a + b, 0);
  return Math.round(100 * (1 - (d[3] + d[4]) / tot));
});
const q = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
let total = 0,
  slow = 0;
const rows = [];
const all = [];
for (const [k, a] of [...stats].sort()) {
  a.sort((x, y) => x - y);
  total += a.length;
  all.push(...a);
  slow += a.filter((x) => x > 2000).length;
  rows.push(
    `${k.padEnd(44)} n=${String(a.length).padStart(5)} p50=${q(a, 0.5).toFixed(0).padStart(5)}ms p95=${q(a, 0.95).toFixed(0).padStart(5)}ms max=${a[a.length - 1].toFixed(0).padStart(6)}ms ${sizes.get(k) ? Math.round(sizes.get(k) / 1024) + " Ko" : ""}`,
  );
}
all.sort((x, y) => x - y);
const nerr = [...errs.values()].reduce((a, b) => a + b, 0);
console.log(
  `=== ${R.length} restaurants, rythme x${SPEED}, ${WAVE ? "VAGUE planning publié, " : ""}${STAFF} salariés actifs/restaurant, ${((Date.now() - t0) / 1000).toFixed(0)} s, ${jobs.length} utilisateurs simultanés ===`,
);
console.log(rows.join("\n"));
console.log(
  `TOTAL requêtes: ${total} (${(total / (DUR - RAMPE)).toFixed(1)}/s), p50=${q(all, 0.5)?.toFixed(0)}ms p95=${q(all, 0.95)?.toFixed(0)}ms, > 2 s: ${slow} (${((100 * slow) / total).toFixed(1)} %), erreurs: ${nerr} (${((100 * nerr) / total).toFixed(2)} %)`,
);
if (RAMPE) {
  montee.sort((x, y) => x - y);
  console.log(
    `Montée (${RAMPE} premières secondes, à part) : ${montee.length} requêtes, p50=${q(montee, 0.5)?.toFixed(0)}ms p95=${q(montee, 0.95)?.toFixed(0)}ms`,
  );
}
for (const [k, n] of errs) console.log("  ERR", n, k);
console.log(
  `CPU par cœur: ${busy.map((b, i) => `c${i}=${b}%`).join(" ")} (appli c0-c1, base c2, générateur c3), mémoire appli max: ${Math.max(0, ...mem.map((m) => m.rssMB))} Mo`,
);
