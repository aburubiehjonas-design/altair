import { createCanvas } from "@napi-rs/canvas";
function scene(w: number, h: number, seed: number) {
  const c = createCanvas(w, h);
  const g = c.getContext("2d");
  let s = seed;
  const r = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const grd = g.createLinearGradient(0, 0, w, h);
  grd.addColorStop(0, `rgb(${80 + r() * 100},${70 + r() * 80},${60 + r() * 60})`);
  grd.addColorStop(1, `rgb(${150 + r() * 80},${140 + r() * 80},${120 + r() * 80})`);
  g.fillStyle = grd;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 60; i++) {
    g.fillStyle = `rgba(${r() * 255},${r() * 255},${r() * 255},${0.2 + r() * 0.5})`;
    g.beginPath();
    g.ellipse(r() * w, r() * h, 10 + (r() * w) / 6, 10 + (r() * h) / 6, r() * 3, 0, 6.3);
    g.fill();
  }
  g.fillStyle = "#fff";
  g.fillRect(w * 0.2, h * 0.3, w * 0.6, h * 0.35);
  g.fillStyle = "#111";
  g.font = `${Math.round(h / 18)}px sans-serif`;
  for (let i = 0; i < 6; i++)
    g.fillText(`LOT ${Math.floor(r() * 1e6)} DLC 2026-12-${10 + i}`, w * 0.22, h * 0.36 + (i * h) / 20);
  // grain capteur : c'est lui qui rend une vraie photo lourde
  const img = g.getImageData(0, 0, w, h);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (r() - 0.5) * 28;
    img.data[i] = img.data[i]! + n;
    img.data[i + 1] = img.data[i + 1]! + n;
    img.data[i + 2] = img.data[i + 2]! + n;
  }
  g.putImageData(img, 0, 0);
  return c;
}
export const kioskPhoto = (seed: number) => scene(320, 240, seed).toBuffer("image/jpeg", 70);
export const tracePhoto = (seed: number) => scene(1600, 1200, seed).toBuffer("image/jpeg", 82);
export function signature(seed: number) {
  const c = createCanvas(600, 224);
  const g = c.getContext("2d");
  let s = seed;
  const r = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  g.strokeStyle = "#1d1a1b";
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(40, 120);
  for (let i = 0; i < 40; i++) g.lineTo(40 + i * 13, 60 + r() * 110);
  g.stroke();
  return c.toBuffer("image/png");
}
