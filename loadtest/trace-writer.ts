// Photos d'étiquettes HACCP (430 Ko) écrites par le service, au rythme de la tablette HACCP du générateur de charge.
import "../scripts/env";
import { readFileSync } from "node:fs";
import { pool } from "@/lib/db/pool";
import { recordTrace } from "@/lib/services/haccp/haccp-trace";
const [DUR = 120, SPEED = 1, COPIES = 1] = process.argv.slice(2).map(Number);
const R = JSON.parse(readFileSync("loadtest/restaurants.json", "utf8"));
const P = readFileSync("/tmp/trace.jpg");
const end = Date.now() + DUR * 1000;
const lat: number[] = [];
let err = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function loop(r: { owner: string; org: string; est: string }) {
  await sleep((Math.random() * 30000) / SPEED);
  while (Date.now() < end) {
    const t = performance.now();
    try {
      await recordTrace(
        { userId: r.owner, organizationId: r.org, role: "owner", establishmentIds: null } as never,
        { establishmentId: r.est, productLabel: "Étiquette en rafale", usage: "ouverture" } as never,
        new Uint8Array(P),
      );
    } catch {
      err++;
    }
    lat.push(performance.now() - t);
    await sleep((30000 * (0.5 + Math.random())) / SPEED);
  }
}
async function main() {
  await Promise.all(Array.from({ length: COPIES }, () => R.map(loop)).flat());
  lat.sort((a, b) => a - b);
  console.log(
    `photo étiquette (service) n=${lat.length} p50=${lat[Math.floor(lat.length / 2)]?.toFixed(0)}ms p95=${lat[Math.floor(lat.length * 0.95)]?.toFixed(0)}ms erreurs=${err}`,
  );
  await pool.end();
}
void main();
