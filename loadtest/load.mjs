// Générateur de charge LOCAL (jamais vers la production). Usage : node load.mjs <durée_s> <facteur_rythme> <copies>
import { existsSync, readFileSync } from "node:fs";
import { execSync } from "node:child_process";
const [DUR = 120, SPEED = 1, COPIES = 1] = process.argv.slice(2).map(Number);
const PORTS = (process.env.PORTS ?? "3000").split(",");
let rr = 0;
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
const rec = (k, ms, ok, why) => {
  if (!stats.has(k)) stats.set(k, []);
  stats.get(k).push(ms);
  if (!ok) errs.set(k + " " + why, (errs.get(k + " " + why) ?? 0) + 1);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const think = (s) => sleep((s * 1000 * (0.5 + Math.random())) / SPEED);
const end = Date.now() + DUR * 1000;
async function hit(key, path, r, init = {}) {
  const t = performance.now();
  try {
    const host = `http://127.0.0.1:${PORTS[rr++ % PORTS.length]}`;
    const res = await fetch(host + path, {
      ...init,
      redirect: "manual",
      headers: { Cookie: `__Host-altair_session=${r.token}`, Origin: host, ...(init.headers ?? {}) },
    });
    const body = await res.text();
    if (body.includes("ne suit pas le pr")) {
      rec(key, performance.now() - t, true, "");
      return "flip";
    }
    const ok = res.status === 200 && !body.includes('"ok":false') && !body.includes('"status":"error"');
    rec(key, performance.now() - t, ok, ok ? "" : `${res.status} ${body.slice(0, 120).replace(/\s+/g, " ")}`);
  } catch (e) {
    rec(key, performance.now() - t, false, String(e.cause?.code ?? e.message));
  }
}
const action = (key, path, r, id, body, ct) =>
  hit(key, path, r, {
    method: "POST",
    headers: { "Next-Action": id, Accept: "text/x-component", ...(ct ? { "Content-Type": ct } : {}) },
    body,
  });
const stagger = (s) => sleep((Math.random() * s * 1000) / SPEED);
async function kiosk(r) {
  let k = 0;
  const st = {};
  await stagger(20);
  while (Date.now() < end) {
    await hit("borne (page)", "/pointeuse/borne", r);
    const emp = r.emps[(k++ * 7) % 20];
    st[emp] = st[emp] === "in" ? "out" : "in";
    if (
      (await action(
        "pointage photo+signature",
        "/pointeuse/borne",
        r,
        A.kioskPunchAction,
        JSON.stringify([{ establishmentId: r.est, employeeId: emp, kind: st[emp], photo: PHOTO, signature: SIGN }]),
        "text/plain;charset=UTF-8",
      )) === "flip"
    )
      st[emp] = st[emp] === "in" ? "out" : "in";
    await think(20);
  }
}
async function haccp(r) {
  await stagger(15);
  while (Date.now() < end) {
    await hit("HACCP accueil", "/haccp", r);
    await action(
      "relevé températures",
      "/haccp",
      r,
      A.submitRoundAction,
      JSON.stringify([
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
      ]),
      "text/plain;charset=UTF-8",
    );
    await think(15);
    await hit("HACCP traçabilité", "/haccp/tracabilite", r);
    await think(15);
  }
}
const PAGES = [
  "/",
  "/planning",
  "/pointeuse/emargement",
  "/pointeuse/semaine",
  "/achats/commandes",
  "/achats/commandes/du-jour",
  "/equipe",
  "/haccp/historique",
  "/haccp/releves",
  "/rh/presence",
  "/stocks",
];
async function manager(r) {
  await stagger(8);
  while (Date.now() < end) {
    const p = PAGES[Math.floor(Math.random() * PAGES.length)];
    await hit("gérant " + p, p, r);
    await think(8);
  }
}
async function staffPhone(r) {
  await stagger(30);
  while (Date.now() < end) {
    await hit("téléphone salarié (planning)", "/planning", r);
    await think(30);
  }
}

function sample() {
  try {
    const pid = execSync("pgrep -f 'next-server|standalone/server.js' | head -1").toString().trim();
    const o = [0, 0, readFileSync(`/proc/${pid}/status`, "utf8").match(/VmRSS:\s+(\d+)/)[1]];
    const pg = execSync("ps -u postgres -o pcpu= | awk '{s+=$1} END {print s}'").toString().trim();
    return { rssMB: Math.round(+o[2] / 1024), pg: +pg };
  } catch {
    return null;
  }
}
const mem = [];
const memT = setInterval(() => {
  const s = sample();
  if (s) mem.push(s);
}, 2000);
let cpu0;
const cpuIdle = () =>
  readFileSync("/proc/stat", "utf8")
    .split("\n")
    .filter((l) => /^cpu[01] /.test(l))
    .map((l) => l.trim().split(/\s+/).slice(1).map(Number));
cpu0 = cpuIdle();
const jobs = [];
for (let c = 0; c < COPIES; c++)
  for (const r of R) {
    jobs.push(kiosk(r), haccp(r), manager(r), manager(r), staffPhone(r), staffPhone(r), staffPhone(r));
  }
const t0 = Date.now();
await Promise.all(jobs);
clearInterval(memT);
const cpu1 = cpuIdle();
const busy = cpu1.map((v, i) => {
  const d = v.map((x, j) => x - cpu0[i][j]);
  const tot = d.reduce((a, b) => a + b, 0);
  return Math.round(100 * (1 - (d[3] + d[4]) / tot));
});
const q = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
let total = 0,
  slow = 0;
const rows = [];
for (const [k, a] of [...stats].sort()) {
  a.sort((x, y) => x - y);
  total += a.length;
  slow += a.filter((x) => x > 2000).length;
  rows.push(
    `${k.padEnd(40)} n=${String(a.length).padStart(5)} p50=${q(a, 0.5).toFixed(0).padStart(5)}ms p95=${q(a, 0.95).toFixed(0).padStart(5)}ms max=${a[a.length - 1].toFixed(0).padStart(6)}ms`,
  );
}
console.log(
  `=== ${R.length * COPIES} restaurants, rythme x${SPEED}, ${((Date.now() - t0) / 1000).toFixed(0)} s, ${jobs.length} utilisateurs simultanés ===`,
);
console.log(rows.join("\n"));
console.log(
  `requêtes: ${total} (${(total / DUR).toFixed(1)}/s), > 2 s: ${slow}, erreurs: ${[...errs.values()].reduce((a, b) => a + b, 0)}`,
);
for (const [k, n] of errs) console.log("  ERR", n, k);
console.log(
  `CPU app (cœur 0): ${busy[0]} %, CPU base (cœur 1): ${busy[1]} %, mémoire app max: ${Math.max(...mem.map((m) => m.rssMB))} Mo`,
);
