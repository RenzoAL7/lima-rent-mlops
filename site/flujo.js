// Diagrama animado de "Cómo funciona": el recorrido de los avisos en dos lunes seguidos. En el
// primero el modelo aprueba el examen y sigue; en el segundo el mercado cambió y se entrena otro.
//
// Es un SVG animado con SMIL y no un GIF: se ve nítido, pesa pocos KB, sigue el tema y se traduce.
// La CSP no permite estilos en línea, así que los colores van por clase en styles.css. Todas las
// animaciones duran un ciclo completo (CYCLE), así que siempre van sincronizadas y se pausan juntas.

import { LOGOS } from "./logos.js";
import { t } from "./textos.js";

const text = t.flujo;
const NS = "http://www.w3.org/2000/svg";

// Segundos dentro del ciclo en que empieza cada lunes.
const CALM = 0;
const SHIFT = 8;
const CYCLE = 19.4;

const ICONS = {
  avisos: "M5 21.5V5.5l9-3v19M14 8.5h5v13M3 21.5h18M8 9h3M8 13h3M8 17h3",
  examen: "M8 4H5.5v17.5h13V4H16M8 2.5h8V6H8zM8.5 13.5l2.5 2.5 4.5-5",
};

// Horizontal en pantallas anchas y vertical en el celular. Los números de los nodos son los de
// los pasos que la página explica debajo.
const WIDE = {
  w: 1000, h: 442, nh: 88,
  nodes: { 1: [85, 222, 170], 2: [628, 64, 170], 3: [360, 222, 170], 4: [628, 222, 170], 5: [762, 370, 170], 6: [895, 222, 170] },
  cluster: [255, 8, 744, 426], place: [275, 34],
  control: ["M628 108V143H360V178", "M628 108V178", "M628 108V143H895V178"],
  rail: "M170 222H275M445 222H543M713 222H810M628 266V370H677M847 370H895V266M360 266V302",
  raw: "M160 222H285", clean: "M435 222H553", report: "M703 222H820",
  branch: "M628 256V370H687", model: "M837 370H895V256",
  discard: { path: "M360 256V304", at: [360, 324] },
  ifShift: { at: [614, 306], anchor: "end" }, ifBetter: { at: [909, 306], anchor: "start" },
  note: { at: [275, 372], anchor: "start" },
};
const TALL = {
  w: 360, h: 738, nh: 88,
  nodes: { 1: [89, 48, 150], 2: [270, 208, 152], 3: [89, 208, 150], 4: [89, 352, 150], 5: [270, 480, 152], 6: [89, 600, 150] },
  cluster: [4, 122, 352, 542], place: [194, 146],
  control: ["M194 208H164", "M194 208H179V340H164", "M194 208H179V588H164"],
  rail: "M89 92V164M89 252V308M89 396V556M164 364H270V436M270 524V612H164",
  raw: "M89 82V174", clean: "M89 242V318", report: "M89 386V566",
  branch: "M154 364H270V446", model: "M270 514V612H154",
  ifShift: { at: [194, 324], anchor: "start" }, ifBetter: { at: [194, 632], anchor: "start" },
  note: { at: [180, 692], anchor: "middle" },
};

function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  el.append(...children.flat());
  return el;
}

// Tiempos en segundos → keyTimes entre 0 y 1, con el primer y el último valor hasta los bordes.
function timeline(points) {
  const all = [[0, points[0][1]], ...points, [CYCLE, points.at(-1)[1]]];
  return {
    dur: `${CYCLE}s`, repeatCount: "indefinite", calcMode: "linear",
    keyTimes: all.map(([second]) => (second / CYCLE).toFixed(4)).join(";"),
    values: all.map(([, value]) => value).join(";"),
  };
}

// Visible solo en esos intervalos [desde, hasta]; con el diagrama detenido en 0 no se ve.
function showDuring(intervals, fade = 0.3) {
  const points = intervals.flatMap(([from, to]) => [[from, 0], [from + fade, 1], [to - fade, 1], [to, 0]]);
  return s("animate", { attributeName: "opacity", ...timeline(points) });
}

// Una fila de puntos que recorre el trazo, uno detrás de otro.
function dots(path, start, seconds, count, cls, r = 5) {
  return Array.from({ length: count }, (_, i) => {
    const from = start + i * 0.16;
    const { values: keyPoints, ...timing } = timeline([[from, 0], [from + seconds, 1]]);
    return s("circle", { class: cls, r, opacity: 0 },
      s("animateMotion", { path, keyPoints, ...timing }),
      showDuring([[from, from + seconds]], 0.1));
  });
}

function lines(rows, { at: [x, y], anchor }, cls, step = 16) {
  return s("text", { class: cls, "text-anchor": anchor }, rows.map((row, i) => s("tspan", { x, y: y + i * step }, row)));
}

function logo(name, x, y, size) {
  if (name === "sitio") return s("image", { href: "/favicon.svg", x, y, width: size, height: size });
  const path = ICONS[name]
    ? s("path", { class: "flujo-icono", d: ICONS[name] })
    : s("path", { fill: LOGOS[name].color, d: LOGOS[name].d });
  return s("svg", { x, y, width: size, height: size, viewBox: "0 0 24 24" }, path);
}

function node(layout, n, logos, cls = "") {
  const [cx, cy, w] = layout.nodes[n];
  const [x, y] = [cx - w / 2, cy - layout.nh / 2];
  const [title, detail] = text.nodos[n];
  const left = cx - (logos.length * 32 - 8) / 2;
  return s("g", { class: `flujo-nodo ${cls}` },
    s("rect", { class: "caja", x, y, width: w, height: layout.nh, rx: 3 }),
    s("rect", { class: "tope", x, y, width: w, height: 3 }),
    logos.map((name, i) => logo(name, left + i * 32, y + 13, 24)),
    s("text", { x: cx, y: y + 58, "text-anchor": "middle" }, s("tspan", { class: "num" }, `${n}. `), title),
    s("text", { class: "detalle", x: cx, y: y + 76, "text-anchor": "middle" }, detail));
}

// Borde que se enciende mientras el paso está trabajando.
function halo(layout, n, intervals, cls = "") {
  const [cx, cy, w] = layout.nodes[n];
  return s("rect", {
    class: `flujo-halo ${cls}`, opacity: 0, rx: 6,
    x: cx - w / 2 - 4, y: cy - layout.nh / 2 - 4, width: w + 8, height: layout.nh + 8,
  }, showDuring(intervals));
}

function draw(layout) {
  const weeks = [CALM, SHIFT];
  const both = (from, to) => weeks.map((week) => [week + from, week + to]);
  const [x, y, width, height] = layout.cluster;
  const [px, py] = layout.place;
  const tall = layout === TALL;
  const note = (rows, interval) => s("g", { opacity: 0 }, showDuring([interval]),
    lines(rows.slice(0, 1), layout.note, "flujo-nota"),
    lines(rows.slice(1), { ...layout.note, at: [layout.note.at[0], layout.note.at[1] + 20] }, "flujo-nota-detalle", 17));

  return s("svg", { viewBox: `0 0 ${layout.w} ${layout.h}`, role: "img", "aria-label": text.alt, class: tall ? "vertical" : "horizontal" },
    s("rect", { class: "flujo-cluster", x, y, width, height, rx: 8 }),
    logo("k3s", px, py - 13, 16),
    s("text", { class: "flujo-etiqueta", x: px + 22, y: py }, "K3s · Oracle Cloud"),
    layout.control.map((d) => s("path", { class: "flujo-orden", d })),
    layout.control.map((d) => s("path", { class: "flujo-orden activa", d, opacity: 0 },
      showDuring(both(0.1, 1.9)),
      s("animate", { attributeName: "stroke-dashoffset", from: 0, to: -18, dur: "0.8s", repeatCount: "indefinite" }))),
    s("path", { class: "flujo-riel", d: layout.rail }),
    lines(text.siCambia, layout.ifShift, "flujo-etiqueta"),
    lines(tall ? [text.siMejora.join(" ")] : text.siMejora, layout.ifBetter, "flujo-etiqueta"),

    // Cada lunes: los avisos se leen, se limpian y pasan al examen.
    weeks.map((week) => [
      dots(layout.raw, week + 0.7, 1.1, 5, "punto crudo"),
      dots(layout.clean, week + 2.7, 1.1, 4, "punto"),
    ]).flat(2),
    layout.discard ? [
      weeks.map((week) => dots(layout.discard.path, week + 2.3, 1, 1, "punto crudo")).flat(),
      lines([text.descartados], { ...layout.discard, anchor: "middle" }, "flujo-etiqueta"),
    ].flat() : [],
    // Primer lunes: el modelo sigue y solo se publica el resumen de la semana.
    dots(layout.report, CALM + 5.1, 1.1, 3, "punto"),
    // Segundo lunes: se entrena otro modelo y, si es mejor, pasa al sitio.
    dots(layout.branch, SHIFT + 5.1, 1.5, 3, "punto cambio"),
    dots(layout.model, SHIFT + 8.3, 1.4, 1, "punto cambio", 8),

    node(layout, 1, ["avisos"]),
    node(layout, 2, ["kubernetes"], "orquesta"),
    node(layout, 3, ["parquet"]),
    node(layout, 4, ["examen"]),
    node(layout, 5, ["mlflow"], "cambio"),
    node(layout, 6, ["fastapi", "sitio"]),

    halo(layout, 2, both(0.1, 1.9)),
    halo(layout, 3, both(1.7, 3.3)),
    halo(layout, 4, [[CALM + 3.7, CALM + 5.5]]),
    halo(layout, 4, [[SHIFT + 3.7, SHIFT + 5.5]], "cambio"),
    halo(layout, 5, [[SHIFT + 6.5, SHIFT + 8.7]], "cambio"),
    halo(layout, 6, [[CALM + 6.1, CALM + 7.6], [SHIFT + 9.5, SHIFT + 11]]),
    note(text.semanaIgual, [CALM + 4.3, CALM + 7.8]),
    note(text.semanaCambio, [SHIFT + 4.3, SHIFT + 11.2]));
}

export function setupFlow() {
  const figure = document.getElementById("flujo");
  const canvas = document.getElementById("flujo-lienzo");
  const button = document.getElementById("flujo-pausa");
  // Con "reducir movimiento" el diagrama empieza detenido, y el botón permite animarlo.
  let playing = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  let onScreen = false;
  let layout = null;
  let svg = null;

  const sync = () => {
    button.textContent = playing ? text.pausar : text.animar;
    if (playing && onScreen) svg.unpauseAnimations();
    else svg.pauseAnimations();
  };
  const render = () => {
    // Por debajo de este ancho los textos del diagrama horizontal quedarían ilegibles.
    const next = figure.clientWidth < 760 ? TALL : WIDE;
    if (next === layout) return;
    const second = svg?.getCurrentTime() ?? 0;
    layout = next;
    svg = draw(layout);
    canvas.replaceChildren(svg);
    svg.setCurrentTime(second);
    sync();
  };

  figure.hidden = false;
  render();
  new ResizeObserver(render).observe(figure);
  // Solo se mueve mientras se ve: empieza desde el principio cuando el lector llega a la sección.
  new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting;
    sync();
  }, { threshold: 0.25 }).observe(canvas);
  button.addEventListener("click", () => {
    playing = !playing;
    sync();
  });
}
