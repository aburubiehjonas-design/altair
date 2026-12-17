/**
 * Peinture d'une mise en page du Studio sur un <canvas> (navigateur uniquement).
 * Les images (photo, logo) sont chargées par l'appelant ; une image absente n'est simplement pas dessinée.
 */
import type { DrawOp, Layout } from "./rules";

export type StudioImages = {
  photo?: (CanvasImageSource & { width: number; height: number }) | null;
  logo?: (CanvasImageSource & { width: number; height: number }) | null;
};

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function drawImage(
  ctx: CanvasRenderingContext2D,
  img: NonNullable<StudioImages["photo"]>,
  op: Extract<DrawOp, { k: "image" }>,
) {
  const iw = img.width,
    ih = img.height;
  if (!iw || !ih) return;
  ctx.save();
  if (op.r) {
    roundRect(ctx, op.x, op.y, op.w, op.h, op.r);
    ctx.clip();
  }
  if (op.fit === "cover") {
    const k = Math.max(op.w / iw, op.h / ih),
      sw = op.w / k,
      sh = op.h / k;
    ctx.beginPath();
    ctx.rect(op.x, op.y, op.w, op.h);
    ctx.clip();
    ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, op.x, op.y, op.w, op.h);
  } else {
    const k = Math.min(op.w / iw, op.h / ih),
      dw = iw * k,
      dh = ih * k;
    ctx.drawImage(img, op.x + (op.w - dw) / 2, op.y + (op.h - dh) / 2, dw, dh);
  }
  ctx.restore();
}

export function paint(ctx: CanvasRenderingContext2D, layout: Layout, images: StudioImages) {
  ctx.clearRect(0, 0, layout.width, layout.height);
  for (const op of layout.ops) {
    switch (op.k) {
      case "rect":
        if (op.r) roundRect(ctx, op.x, op.y, op.w, op.h, op.r);
        else {
          ctx.beginPath();
          ctx.rect(op.x, op.y, op.w, op.h);
        }
        if (op.fill !== "transparent") {
          ctx.fillStyle = op.fill;
          ctx.fill();
        }
        if (op.stroke) {
          ctx.strokeStyle = op.stroke;
          ctx.lineWidth = op.lineWidth ?? 2;
          ctx.stroke();
        }
        break;
      case "gradient": {
        const g = ctx.createLinearGradient(0, op.y, 0, op.y + op.h);
        g.addColorStop(0, op.from);
        g.addColorStop(1, op.to);
        ctx.fillStyle = g;
        ctx.fillRect(op.x, op.y, op.w, op.h);
        break;
      }
      case "image": {
        const img = op.src === "photo" ? images.photo : images.logo;
        if (img) drawImage(ctx, img, op);
        break;
      }
      case "text":
        ctx.font = op.font;
        ctx.fillStyle = op.color;
        ctx.textAlign = op.align;
        ctx.textBaseline = op.baseline ?? "alphabetic";
        ctx.fillText(op.text, op.x, op.y);
        break;
      case "line":
        ctx.beginPath();
        ctx.moveTo(op.x1, op.y1);
        ctx.lineTo(op.x2, op.y2);
        ctx.strokeStyle = op.color;
        ctx.lineWidth = op.width;
        ctx.lineCap = "round";
        ctx.stroke();
        break;
      case "star": {
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
          const a = -Math.PI / 2 + (i * Math.PI) / 5,
            r = i % 2 ? op.r * 0.45 : op.r;
          const px = op.cx + Math.cos(a) * r,
            py = op.cy + Math.sin(a) * r;
          if (i) ctx.lineTo(px, py);
          else ctx.moveTo(px, py);
        }
        ctx.closePath();
        ctx.fillStyle = op.fill;
        ctx.fill();
        break;
      }
    }
  }
}

/** Mesure de texte réelle (police du navigateur), pour la mise en page. */
export function canvasMeasure(ctx: CanvasRenderingContext2D) {
  const cache = new Map<string, number>();
  return (text: string, font: string) => {
    const key = `${font}|${text}`;
    let w = cache.get(key);
    if (w === undefined) {
      ctx.font = font;
      w = ctx.measureText(text).width;
      cache.set(key, w);
    }
    return w;
  };
}
