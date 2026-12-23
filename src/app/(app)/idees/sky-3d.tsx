"use client";
import { useEffect, useRef } from "react";

/*
 * Ciel en trois dimensions de la page IA.LTAIR (v0.800), en WebGL sans bibliothèque : nébuleuse, traversée d'un champ
 * d'étoiles, constellation de l'Aigle qui tourne dans l'espace, lumière qui court le long des traits, étoile filante.
 * Suit la souris, le doigt, l'inclinaison du téléphone (quand le navigateur la donne sans autorisation) et le défilement.
 * Décor : sans WebGL, le dessin fixe de `sky.tsx` reste affiché ; animations réduites → une seule image ; hors écran → arrêt.
 */

/** Aigle : x, y à plat (mêmes repères que `sky.tsx`), z profondeur, taille. Altaïr en premier. */
const EAGLE = [
  [68, 71, 26, 15],
  [79, 54, -30, 8],
  [57, 96, 10, 7],
  [17, 168, -34, 6],
  [64, 150, 30, 6],
  [131, 129, -8, 7],
  [182, 21, 34, 7.5],
  [196, 9, -14, 5],
  [179, 209, 22, 7],
] as const;
const LINKS = [
  [7, 6],
  [6, 1],
  [1, 0],
  [0, 2],
  [2, 3],
  [3, 4],
  [4, 5],
  [5, 6],
  [5, 8],
] as const;
const FIELD = 2400;
const TRAIL = 110;

const QUAD_VS = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }`;
const NEBULA_FS = `precision highp float;
uniform vec2 res; uniform float t, calm, unit; uniform vec2 look;
float h(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float v = 0., a = .5; for(int i=0;i<5;i++){ v += a*n(p); p = mat2(1.6,1.2,-1.2,1.6)*p; a *= .5; } return v; }
void main(){
  vec2 uv = gl_FragCoord.xy / res;
  vec2 p = (gl_FragCoord.xy - vec2(.5*res.x, res.y - .5*unit)) / unit;
  vec3 c = mix(vec3(.016,.055,.15), vec3(.04,.15,.33), clamp(uv.x*.75 + (1.-uv.y)*.35, 0., 1.));
  vec2 far = p*1.5 + look*.10 + vec2(t*.010, 0.);
  vec2 near = p*2.3 + look*.28 + vec2(t*.022, t*.006);
  float w = fbm(far + 1.7*fbm(far*1.3 + t*.015));
  float d = fbm(near + 1.4*fbm(near + 7. - t*.02));
  float right = smoothstep(-.1, 1., uv.x);
  c += vec3(.12,.30,.70) * pow(w, 2.2) * (.35 + 1.25*right);
  c += vec3(.32,.55,.95) * pow(d, 4.) * (.25 + 1.5*right);
  c += vec3(.75,.16,.26) * pow(fbm(far*1.7 + 20.), 5.) * 1.5 * right;
  // Sous le texte d'une demande, le ciel reste sombre pour que tout se lise.
  gl_FragColor = vec4(c * mix(.5, 1., smoothstep(calm, calm + .2, uv.x)), 1.);
}`;
/** Nébuleuse agrandie depuis sa petite image, avec un grain invisible contre les bandes de couleur. */
const SHOW_FS = `precision highp float; uniform sampler2D sky; uniform vec2 res;
void main(){ float g = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5;
  gl_FragColor = vec4(texture2D(sky, gl_FragCoord.xy / res).rgb + g / 160., 1.); }`;
/** Points : « m » = 0 champ d'étoiles qui avance, 1 constellation, 2 point déjà placé en pixels. */
const POINT_VS = `attribute vec4 a; attribute vec2 b;
uniform vec2 res; uniform float t, dpr, m, scale, trip, lag, unit; uniform vec2 look, at; uniform mat3 rot;
varying float alpha; varying float tint; varying float spike;
void main(){
  spike = 0.; tint = b.x; vec2 px; float size;
  if (m < .5) {
    float z = fract(a.z - trip) + lag; float depth = .12 + z*1.6;
    vec2 q = a.xy / depth; q += look * .16 / depth;
    px = vec2(res.x*.5, res.y - unit*.5) + q * unit * .5; size = a.w * dpr * (.55 / depth + .5);
    alpha = smoothstep(1., .75, z) * smoothstep(0., .07, z) * (1. - lag*7.) * (.72 + .28*sin(t*(1.+b.y*2.) + b.y*40.));
  } else if (m < 1.5) {
    vec3 q = rot * a.xyz; float k = 3.2 / (3.2 - q.z);
    px = at + q.xy * k * scale; size = a.w * dpr * k * k * (scale / dpr / 105.) * 2.4;
    alpha = .62 + .38*k*(.9 + .1*sin(t*1.7 + b.y*9.)); spike = b.y > .5 ? 1. : 0.;
    if (spike > .5) size *= 2.3;
  } else { px = a.xy; size = a.w * dpr; alpha = a.z; }
  gl_Position = vec4(px / res * 2. - 1., 0., 1.); gl_PointSize = max(size, 1.5);
}`;
const POINT_FS = `precision mediump float; varying float alpha, tint, spike;
void main(){
  vec2 p = gl_PointCoord*2.-1.; float r = length(p); if (r > 1.) discard;
  float core = smoothstep(.34, .0, r), halo = pow(1.-r, 2.6)*.55; float v = core + halo;
  if (spike > .5) { core = smoothstep(.17, .05, r); halo = pow(1.-r, 3.)*.75;
    float s = max(exp(-abs(p.x)*46.), exp(-abs(p.y)*46.)) * pow(1.-r, 1.7); v = core + halo + s*.8; }
  vec3 c = mix(vec3(.66,.81,1.), vec3(1.,.93,.83), tint);
  gl_FragColor = vec4(mix(c, vec3(1.), clamp(core,0.,1.)) * v * alpha, 0.);
}`;
const LINE_VS = `attribute vec3 a; uniform vec2 res, at; uniform float scale; uniform mat3 rot; varying float v;
void main(){ vec3 q = rot*a; float k = 3.2/(3.2-q.z); vec2 px = at + q.xy*k*scale; v = .2 + .3*clamp(q.z+.5,0.,1.);
  gl_Position = vec4(px/res*2.-1., 0., 1.); }`;
const LINE_FS = `precision mediump float; varying float v; uniform float show; void main(){ gl_FragColor = vec4(vec3(.7,.84,1.)*v*show, 0.); }`;

/** Compile et relie sans attendre : la carte graphique travaille pendant que la page répond (v0.907). */
function build(gl: WebGLRenderingContext, vs: string, fs: string) {
  const p = gl.createProgram()!;
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  const known = new Map<string, WebGLUniformLocation | null>();
  return {
    p,
    u: (name: string) => {
      if (!known.has(name)) known.set(name, gl.getUniformLocation(p, name));
      return known.get(name)!;
    },
  };
}

/** Dessin 3D fait par le processeur (aucune carte graphique utilisable) : chaque image bloquerait la page. */
function sansCarte(gl: WebGLRenderingContext): boolean {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const nom = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
  return /swiftshader|llvmpipe|software|basic render/i.test(nom);
}

const CLE_FIXE = "altair-ciel-fixe";
const cielFixe = () => {
  try {
    return localStorage.getItem(CLE_FIXE) === "1";
  } catch {
    return false; // stockage refusé par le navigateur
  }
};
const retenirFixe = () => {
  try {
    localStorage.setItem(CLE_FIXE, "1");
  } catch {
    // stockage refusé par le navigateur
  }
};

/** Rend la main au navigateur : un toucher ou un défilement passe avant la suite du décor. */
const souffle = () => new Promise<void>((r) => setTimeout(r));

/** Suite pseudo-aléatoire fixe : le même ciel à chaque visite. */
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

const node = (i: number): [number, number, number] => [
  (EAGLE[i]![0] - 106) / 100,
  (110 - EAGLE[i]![1]) / 100,
  EAGLE[i]![2] / 60,
];

/**
 * Prépare le ciel par petits morceaux (v0.907). Avant, contexte, quatre programmes, 2 400 étoiles et première image
 * partaient d'un seul bloc à l'ouverture : l'écran ne répondait plus pendant environ une seconde sur un téléphone lent.
 * Rend `null` si l'appareil ne sait dessiner qu'avec son processeur : le dessin fixe de `sky.tsx` reste affiché.
 */
async function start(
  canvas: HTMLCanvasElement,
  box: HTMLElement,
  grand: boolean,
  arrive: boolean,
  annule: () => boolean,
  trop: () => void,
): Promise<(() => void) | null> {
  const gl = canvas.getContext("webgl", {
    alpha: false,
    antialias: true,
    powerPreference: "low-power",
    failIfMajorPerformanceCaveat: true,
  });
  if (!gl || sansCarte(gl)) return null;
  const pret = gl.getExtension("KHR_parallel_shader_compile");
  await souffle();
  const programmes: ReturnType<typeof build>[] = [];
  for (const [vs, fs] of [
    [QUAD_VS, NEBULA_FS],
    [QUAD_VS, SHOW_FS],
    [POINT_VS, POINT_FS],
    [LINE_VS, LINE_FS],
  ] as const) {
    if (annule() || gl.isContextLost()) return null;
    programmes.push(build(gl, vs, fs));
    await souffle();
  }
  // Lire le résultat trop tôt ferait attendre la page : on demande d'abord si c'est fini (5 secondes au plus).
  for (let i = 0; pret && i < 100; i++) {
    if (annule() || gl.isContextLost()) return null;
    if (programmes.every((x) => gl.getProgramParameter(x.p, pret.COMPLETION_STATUS_KHR))) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  for (const x of programmes) {
    if (annule() || gl.isContextLost()) return null;
    if (!gl.getProgramParameter(x.p, gl.LINK_STATUS))
      throw new Error("ciel 3D : programme refusé par la carte graphique");
    await souffle();
  }
  const [nebula, show, points, lines] = programmes as [
    ReturnType<typeof build>,
    ReturnType<typeof build>,
    ReturnType<typeof build>,
    ReturnType<typeof build>,
  ];
  const buffer = (data: Float32Array | null, size = 0) => {
    const b = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    if (data) gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    else gl.bufferData(gl.ARRAY_BUFFER, size, gl.DYNAMIC_DRAW);
    return b;
  };
  const rnd = seeded(1609);
  const field: number[] = [];
  for (let i = 0; i < FIELD; i++) {
    const big = rnd() > 0.94;
    field.push(rnd() * 6 - 3, rnd() * 3 - 1.5, rnd(), big ? 3.4 + rnd() * 2 : 1.1 + rnd() * 1.5, rnd(), rnd());
  }
  const quad = buffer(new Float32Array([-1, -1, 3, -1, -1, 3])),
    fieldBuf = buffer(new Float32Array(field)),
    eagleBuf = buffer(new Float32Array(EAGLE.flatMap((s, i) => [...node(i), s[3], i ? 0.15 : 0.35, i ? 0.4 : 1]))),
    lineBuf = buffer(new Float32Array(LINKS.flatMap(([a, b]) => [...node(a), ...node(b)]))),
    moving = new Float32Array((LINKS.length + TRAIL) * 6),
    movingBuf = buffer(null, moving.byteLength);

  // La nébuleuse, floue par nature et lente, est calculée en petit (un tiers) une image sur deux, puis agrandie : c'est
  // de loin le calcul le plus lourd du ciel.
  const small = gl.createTexture(),
    frameBuf = gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D, small);
  for (const [k, v] of [
    [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
    [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
  ] as const)
    gl.texParameteri(gl.TEXTURE_2D, k, v);
  gl.bindFramebuffer(gl.FRAMEBUFFER, frameBuf);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, small, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  const title = box.querySelector<HTMLElement>(".sky-title"),
    glass = box.querySelector<HTMLElement>(".glass");
  /** Écrit seulement ce qui a changé, sur le seul élément concerné : sinon tout le formulaire est recalculé à chaque image. */
  const put = (el: HTMLElement | null, name: string, value: string) => {
    if (el && el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value);
  };

  const aim = { x: 0, y: 0 },
    look = { x: 0, y: 0 };
  let w = 0,
    h = 0,
    nw = 0,
    nh = 0,
    tall = 1,
    wide = 1,
    stale = true,
    dpr = 1,
    detail = 1;
  const resize = () => {
    tall = box.clientHeight;
    wide = box.clientWidth;
    dpr =
      Math.min(devicePixelRatio || 1, 2, Math.sqrt(1.5e6 / Math.max(1, canvas.clientWidth * canvas.clientHeight))) *
      detail;
    w = canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
    h = canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
    nw = Math.max(1, Math.round(w / 3));
    nh = Math.max(1, Math.round(h / 3));
    gl.bindTexture(gl.TEXTURE_2D, small);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, nw, nh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    stale = true;
  };
  const bindPoints = (b: WebGLBuffer) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    const a = gl.getAttribLocation(points.p, "a"),
      c = gl.getAttribLocation(points.p, "b");
    gl.enableVertexAttribArray(a);
    gl.enableVertexAttribArray(c);
    gl.vertexAttribPointer(a, 4, gl.FLOAT, false, 24, 0);
    gl.vertexAttribPointer(c, 2, gl.FLOAT, false, 24, 16);
  };

  // Voyage dans les étoiles : lent d'habitude, en vitesse lumière pendant un envoi, puis il ralentit.
  let trip = 0,
    warp = arrive ? 1 : 0,
    before = 0;
  const draw = (t: number) => {
    const dt = t - before;
    before = t;
    warp +=
      ((box.hasAttribute("data-warp") ? 1 : 0) - warp) * Math.min(1, dt * (box.hasAttribute("data-warp") ? 5 : 1.6));
    trip += dt * (0.018 + warp * 0.55);
    look.x += (aim.x - look.x) * 0.06;
    look.y += (aim.y - look.y) * 0.06;
    const phone = wide < 560;
    const showEagle = grand || !phone;
    // Place de la constellation, en pixels : à droite, au-dessus du formulaire sur la page d'accueil.
    const scale = (grand ? (phone ? 46 : 88) : Math.min(100, tall * 0.36)) * dpr;
    const at: [number, number] = [
      (wide - (phone ? 66 : 165)) * dpr,
      (grand ? tall - (phone ? 72 : 122) : tall / 2) * dpr,
    ];
    const ry = Math.sin(t * 0.32) * 0.85 + look.x * 0.7,
      rx = Math.sin(t * 0.23) * 0.22 + look.y * 0.35;
    const [cy, sy, cx, sx] = [Math.cos(ry), Math.sin(ry), Math.cos(rx), Math.sin(rx)];
    const rot = [cy, sx * sy, -cx * sy, 0, cx, sx, sy, -sx * cy, cx * cy];

    gl.disable(gl.BLEND);
    const fill = (program: ReturnType<typeof build>) => {
      gl.useProgram(program.p);
      gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      const q = gl.getAttribLocation(program.p, "p");
      gl.enableVertexAttribArray(q);
      gl.vertexAttribPointer(q, 2, gl.FLOAT, false, 0, 0);
    };
    // Hauteur de référence : le ciel garde ses proportions quand le bandeau s'allonge avec le formulaire.
    const unit = Math.min(h, 330 * dpr) + Math.max(0, h - 330 * dpr) * 0.45;
    if (stale) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, frameBuf);
      gl.viewport(0, 0, nw, nh);
      fill(nebula);
      gl.uniform2f(nebula.u("res"), nw, nh);
      gl.uniform1f(nebula.u("t"), t);
      gl.uniform1f(nebula.u("unit"), (unit * nh) / h);
      gl.uniform2f(nebula.u("look"), look.x, look.y);
      gl.uniform1f(nebula.u("calm"), grand ? -1 : phone ? 1 : 0.6);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    stale = !stale;
    gl.viewport(0, 0, w, h);
    fill(show);
    gl.uniform2f(show.u("res"), w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    if (showEagle) {
      gl.useProgram(lines.p);
      gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf);
      const l = gl.getAttribLocation(lines.p, "a");
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, 3, gl.FLOAT, false, 0, 0);
      gl.uniform2f(lines.u("res"), w, h);
      gl.uniform2f(lines.u("at"), at[0], at[1]);
      gl.uniform1f(lines.u("scale"), scale);
      gl.uniform1f(lines.u("show"), 1);
      gl.uniformMatrix3fv(lines.u("rot"), false, rot);
      gl.drawArrays(gl.LINES, 0, LINKS.length * 2);
    }

    gl.useProgram(points.p);
    gl.uniform2f(points.u("res"), w, h);
    gl.uniform1f(points.u("t"), t);
    gl.uniform1f(points.u("dpr"), dpr);
    gl.uniform1f(points.u("scale"), scale);
    gl.uniform2f(points.u("look"), look.x, -look.y);
    gl.uniform2f(points.u("at"), at[0], at[1]);
    gl.uniformMatrix3fv(points.u("rot"), false, rot);
    bindPoints(fieldBuf);
    gl.uniform1f(points.u("m"), 0);
    gl.uniform1f(points.u("trip"), trip);
    gl.uniform1f(points.u("unit"), h);
    // En vitesse lumière, chaque étoile est redessinée derrière elle : une traînée.
    const streak = warp > 0.03 ? 40 : 1;
    for (let i = 0; i < streak; i++) {
      gl.uniform1f(points.u("lag"), i * 0.0028 * warp);
      gl.drawArrays(gl.POINTS, 0, grand ? FIELD : warp > 0.03 ? FIELD / 2 : FIELD / 8);
    }
    if (showEagle) {
      bindPoints(eagleBuf);
      gl.uniform1f(points.u("m"), 1);
      gl.drawArrays(gl.POINTS, 0, EAGLE.length);
      // Lumière qui court le long des traits.
      LINKS.forEach(([a, b], i) => {
        const k = (t * 0.28 + i * 0.37) % 1,
          A = node(a),
          B = node(b);
        moving.set([...A.map((v, j) => v + (B[j]! - v) * k), 2.6 * Math.sin(Math.PI * k), 0, 0], i * 6);
      });
    }
    // Étoile filante : toutes les 9 secondes, dans le haut du ciel.
    const life = ((t + 6.5) % 9) / 1.1;
    for (let i = 0; i < TRAIL; i++) {
      const s = life - i * 0.0034,
        on = grand && life < 1.35 && s > 0 && s < 1;
      moving.set(
        [
          (0.3 + 0.42 * s) * w,
          h - (0.04 + 0.26 * s) * Math.min(h, 300 * dpr),
          on ? Math.sin(Math.PI * s) * (1 - i / TRAIL) ** 1.6 : 0,
          i ? 3.2 * (1 - i / TRAIL) + 0.8 : 9,
          0,
          0,
        ],
        (LINKS.length + i) * 6,
      );
    }
    bindPoints(movingBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, moving);
    if (showEagle) gl.drawArrays(gl.POINTS, 0, LINKS.length);
    gl.uniform1f(points.u("m"), 2);
    if (life < 1.35) gl.drawArrays(gl.POINTS, LINKS.length, TRAIL);

    // La vitre du formulaire ne suit que le pointeur : immobile dès qu'il s'arrête, pour viser et lire sans gêne.
    put(glass, "--tilt-x", (look.x * 2.6).toFixed(1));
    put(glass, "--tilt-y", (-look.y * 2.2).toFixed(1));
    put(title, "--sky-x", (look.x * 11 + Math.sin(t * 0.5) * 4).toFixed(1));
    put(title, "--sky-y", (-look.y * 9 + Math.sin(t * 0.37) * 3).toFixed(1));
  };

  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let frame = 0,
    seen = true,
    clock = 0,
    last = 0,
    slow = 0,
    fige = 0;
  const loop = (now: number) => {
    frame = requestAnimationFrame(loop);
    // Écran à 90 ou 120 images par seconde : une sur deux suffit, la batterie dure plus longtemps.
    if (last && now - last < 13) return;
    const gap = last ? now - last : 0;
    clock += last ? Math.min(now - last, 60) / 1000 : 0;
    last = now;
    draw(clock);
    // Appareil lent : l'image est calculée moins finement plutôt que saccadée. Au-delà de 40 ms seulement : un iPhone en
    // économie d'énergie est bridé à 30 images par seconde (33 ms) sans être lent.
    slow = gap > 40 ? slow + 1 : Math.max(0, slow - 1);
    // Plus de 55 ms par image, huit fois de suite : l'appareil n'y arrive pas. Le dessin fixe reprend la place, et il est
    // montré d'emblée aux prochaines visites sur cet appareil.
    fige = gap > 55 ? fige + 1 : 0;
    if (fige >= 8) {
      retenirFixe();
      return trop();
    }
    if (slow > 24 && detail > 0.5) {
      slow = 0;
      detail *= 0.75;
      resize();
      draw(clock);
    }
  };
  /** Marche seulement quand le bandeau est à l'écran, l'onglet visible et les animations permises. */
  const sync = () => {
    cancelAnimationFrame(frame);
    last = 0;
    if (still.matches) draw(clock);
    else if (seen && !document.hidden) frame = requestAnimationFrame(loop);
  };
  const clamp = (v: number) => Math.max(-1, Math.min(1, v));
  const onPointer = (e: PointerEvent) => {
    const r = box.getBoundingClientRect();
    aim.x = clamp(((e.clientX - r.left) / r.width) * 2 - 1);
    aim.y = clamp(((e.clientY - r.top) / r.height) * 2 - 1);
  };
  const onTilt = (e: DeviceOrientationEvent) => {
    if (e.gamma === null || e.beta === null) return;
    aim.x = clamp(e.gamma / 28);
    aim.y = clamp((e.beta - 45) / 32);
  };
  const onScroll = () => {
    if (matchMedia("(pointer: coarse)").matches) aim.y = clamp(-box.getBoundingClientRect().top / 220);
  };
  const io = new IntersectionObserver(([e]) => {
    seen = e!.isIntersecting;
    sync();
  });
  const ro = new ResizeObserver(() => {
    resize();
    draw(clock); // agrandir un canevas l'efface
  });
  resize();
  draw(0);
  io.observe(box);
  ro.observe(canvas);
  addEventListener("pointermove", onPointer, { passive: true });
  addEventListener("scroll", onScroll, { passive: true, capture: true });
  addEventListener("deviceorientation", onTilt);
  document.addEventListener("visibilitychange", sync);
  still.addEventListener("change", sync);
  return () => {
    cancelAnimationFrame(frame);
    io.disconnect();
    ro.disconnect();
    removeEventListener("pointermove", onPointer);
    removeEventListener("scroll", onScroll, { capture: true });
    removeEventListener("deviceorientation", onTilt);
    document.removeEventListener("visibilitychange", sync);
    still.removeEventListener("change", sync);
    // Page quittée : la mémoire de la carte graphique est rendue tout de suite (les navigateurs limitent les ciels ouverts).
    setTimeout(() => !canvas.isConnected && gl.getExtension("WEBGL_lose_context")?.loseContext());
  };
}

export function Sky3D({ grand = false, arrive = false }: { grand?: boolean; arrive?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  // Lu une seule fois : le ciel ne repart pas de zéro quand la page se met à jour.
  const arriving = useRef(arrive);
  useEffect(() => {
    const canvas = ref.current,
      box = canvas?.closest<HTMLElement>("[data-sky]");
    if (!canvas || !box || cielFixe()) return;
    let stop: (() => void) | null = null,
      parti = false,
      essai = 0;
    const fallback = () => {
      essai++;
      stop?.();
      stop = null;
      delete box.dataset.sky3d;
    };
    const lost = (e: Event) => {
      e.preventDefault();
      fallback();
    };
    const run = async () => {
      const moi = ++essai;
      const annule = () => parti || moi !== essai;
      try {
        const fin = await start(canvas, box, grand, arriving.current, annule, fallback);
        if (annule()) return fin?.();
        stop = fin;
        if (stop) box.dataset.sky3d = "";
      } catch {
        if (!annule()) fallback();
      }
    };
    // Le décor attend que la page soit prête et que le navigateur n'ait plus rien d'urgent à faire.
    const repos = "requestIdleCallback" in window;
    const attente = repos ? requestIdleCallback(() => void run(), { timeout: 2000 }) : window.setTimeout(run, 300);
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", run);
    return () => {
      parti = true;
      if (repos) cancelIdleCallback(attente);
      else clearTimeout(attente);
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", run);
      fallback();
    };
  }, [grand]);
  return <canvas ref={ref} className="sky-canvas absolute inset-0 h-full w-full" />;
}
