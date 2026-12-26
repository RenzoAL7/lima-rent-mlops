// Lima Rent: arma la página con /api/sitio (agregados semanales que publica el pipeline) y
// responde el predictor con /api/predict. Los textos se insertan con textContent: un dato
// nunca se interpreta como HTML. Los hallazgos se escriben a partir de los números, así que
// siguen siendo ciertos cuando los datos cambian. Las frases, en español e inglés, están en textos.js.

import { setupFlow } from "./flujo.js";
import { bcrpM2, cifraM2, moneda, pct, precio, precioM2, t, tipoCambio } from "./textos.js";

const FIELDS = ["distrito", "area_m2", "dormitorios", "banos", "cocheras", "piso", "precio_publicado"];

const $ = (id) => document.getElementById(id);

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === "class") el.className = value;
    else el.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) {
    if (child != null && child !== false) el.append(child instanceof Node ? child : String(child));
  }
  return el;
}

// Posición horizontal (left / width) con CSSOM: la CSP no permite atributos style en línea.
function place(el, left, width) {
  el.style.left = `${left}%`;
  if (width != null) el.style.width = `${width}%`;
  return el;
}

async function getJSON(url, options) {
  const response = await fetch(url, { headers: { accept: "application/json" }, ...options });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = typeof body?.detail === "string" ? body.detail : `${url}: ${response.status}`;
    throw Object.assign(new Error(detail), { status: response.status });
  }
  return body;
}

// ----- Tema -----
function setupTheme() {
  const button = $("tema");
  const sync = () => {
    const dark = document.documentElement.dataset.theme === "oscuro";
    button.setAttribute("aria-label", dark ? t.temaClaro : t.temaOscuro);
  };
  sync();
  button.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "oscuro" ? "claro" : "oscuro";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("lr-tema", next);
    } catch {
      // Sin almacenamiento local el cambio dura hasta recargar.
    }
    sync();
  });
}

// ----- Idioma -----
// Cambiar de idioma conserva la sección y la consulta del predictor, que van en la URL.
function setupLanguage() {
  $("idioma").addEventListener("click", (event) => {
    event.currentTarget.search = location.search;
    event.currentTarget.hash = location.hash;
  });
}

// ----- Moneda -----
// La elección se recuerda en el navegador. En un enlace compartido manda la URL: sin `moneda`, el
// precio del aviso está en soles.
function wantedCurrency() {
  const params = new URLSearchParams(location.search);
  if (params.has("moneda")) return params.get("moneda") === "USD" ? "USD" : "PEN";
  if (params.has("precio_publicado")) return "PEN";
  try {
    return localStorage.getItem("lr-moneda") === "USD" ? "USD" : "PEN";
  } catch {
    return "PEN";
  }
}

// Avisa con el evento "moneda" para que la portada y el predictor vuelvan a escribir sus precios.
function showCurrency() {
  for (const button of document.querySelectorAll("[data-moneda]")) {
    button.setAttribute("aria-pressed", String(button.dataset.moneda === moneda.codigo));
  }
  $("precio-unidad").textContent = t.precioUnidad();
  document.dispatchEvent(new Event("moneda"));
}

// Sin tipo de cambio no hay cómo convertir: los botones siguen ocultos y todo queda en soles.
function setupCurrency(data) {
  if (!data.tipo_cambio) return;
  moneda.tipoCambio = data.tipo_cambio;
  moneda.nota = tipoCambio(data);
  moneda.codigo = wantedCurrency();
  showCurrency();
  for (const group of document.querySelectorAll(".moneda")) group.hidden = false;
  for (const button of document.querySelectorAll("[data-moneda]")) {
    button.addEventListener("click", () => {
      if (button.dataset.moneda === moneda.codigo) return;
      moneda.codigo = button.dataset.moneda;
      try {
        localStorage.setItem("lr-moneda", moneda.codigo);
      } catch {
        // Sin almacenamiento local el cambio dura hasta recargar.
      }
      showCurrency();
    });
  }
}

// ----- Portada -----
// Con menos avisos nuevos que estos, la mediana de la semana depende de unos pocos departamentos.
// Es el mismo mínimo que exige el pipeline para reentrenar (MIN_NEW_LISTINGS).
const MIN_NEW_LISTINGS = 30;

function weeklyChange(weeks) {
  // La primera semana es la carga inicial: trae todo el portal, no solo avisos nuevos.
  const [prev, last] = weeks.slice(1).slice(-2);
  if (!last || Math.min(prev.avisos_nuevos, last.avisos_nuevos) < MIN_NEW_LISTINGS) return "";
  const change = last.mediana_m2_pen / prev.mediana_m2_pen - 1;
  return Math.abs(change) < 0.01 ? t.semanaIgual : t.semanaCambio(change);
}

function renderHero(data) {
  const market = data.mercado;
  $("meta").textContent = t.meta(data) + (moneda.codigo === "USD" ? ` · ${moneda.nota}` : "");
  const two = market.por_dormitorios.find((row) => row.dormitorios === 2);
  const title = $("titular");
  const range = t.rango(market);
  const [before, after] = two ? t.titular2 : t.titular;
  title.replaceChildren(before, h("em", {}, precio(two ? two.mediana_pen : market.mediana_pen)), after);
  $("bajada").textContent = (two ? t.bajada2(two.n, range) : t.bajada(range)) + weeklyChange(data.semanas);
  $("por-dormitorios").replaceChildren(...market.por_dormitorios.map((row) =>
    h("li", { class: "kpi" }, h("span", {}, t.dormitorios[row.dormitorios]), h("b", {}, precio(row.mediana_pen)),
      h("small", {}, t.avisos(row.n)))));
  $("datos-extra").textContent = t.extra(market);
}

function renderFindings(data) {
  const districts = data.distritos;
  if (districts.length < 3) return;
  const top = districts[0];
  const bottom = districts[districts.length - 1];
  const cards = [];

  const famous = ["San Isidro", "Miraflores"].filter((name) => name !== top.distrito)
    .map((name) => districts.find((d) => d.distrito === name)).filter(Boolean);
  cards.push([t.masCaro(top), t.masCaroDetalle(top, famous)]);
  cards.push([t.veces(top, bottom), t.vecesDetalle(top, bottom, districts.length, data.min_avisos_distrito)]);

  const withRef = districts.filter((d) => d.bcrp_m2_pen);
  const gap = (d) => d.mediana_m2_pen / d.bcrp_m2_pen - 1;
  if (withRef.length >= 3) {
    // Siempre el promedio: contar cuántos distritos se parecen al BCRP cambiaba de mensaje de un
    // trimestre a otro. Se compara en soles, así que no depende del botón de moneda.
    const best = [...withRef].sort((a, b) => Math.abs(gap(a)) - Math.abs(gap(b)))[0];
    const quarter = withRef.map((d) => d.bcrp_trimestre).sort().at(-1);
    const mean = withRef.reduce((sum, d) => sum + gap(d), 0) / withRef.length;
    cards.push([Math.abs(mean) < 0.01 ? t.bcrpIgual : t.bcrpDistinto(mean),
      t.bcrpDetalle(withRef.length, quarter, t.bcrpEjemplo(best))]);
  } else {
    cards.push([t.enDolares(data.mercado.en_dolares), t.enDolaresDetalle]);
  }
  $("cards").replaceChildren(...cards.map(([text, small]) => h("li", { class: "card" }, h("p", {}, text), h("small", {}, small))));
  $("hallazgos").hidden = false;
}

function renderRanking(data) {
  const districts = data.distritos;
  if (!districts.length) return;
  const max = Math.max(...districts.map((d) => Math.max(d.p75_m2_pen ?? 0, bcrpM2(d) ?? 0))) * 1.04;
  const x = (value) => (value / max) * 100;
  $("distritos-nota").textContent = t.distritosNota(data.min_avisos_distrito, data.mercado.concentracion);
  $("ranking").replaceChildren(...districts.map((d) => {
    const lane = h("div", { class: "lane", "aria-hidden": "true" },
      place(h("span", { class: "lane-range" }), x(d.p25_m2_pen), x(d.p75_m2_pen - d.p25_m2_pen)),
      place(h("span", { class: "lane-median" }), x(d.mediana_m2_pen)));
    if (d.bcrp_m2_pen) {
      lane.append(place(h("span", { class: "lane-bcrp", title: `BCRP ${d.bcrp_trimestre}: ${precioM2(bcrpM2(d))}` }), x(bcrpM2(d))));
    }
    const notes = [t.avisos(d.n), t.mediana(d.mediana_pen)];
    if (d.bcrp_m2_pen) notes.push(`BCRP ${precioM2(bcrpM2(d))}`);
    return h("li", { class: "rank" },
      h("div", { class: "rank-name" }, d.distrito, h("small", {}, notes.join(" · "))),
      lane,
      h("div", { class: "rank-value" }, precioM2(d.mediana_m2_pen), h("small", {}, `${precioM2(d.p25_m2_pen)}–${cifraM2(d.p75_m2_pen)}`)));
  }));
  $("distritos").hidden = false;
}

function renderModel(data) {
  const model = data.modelo;
  if (!model) return;
  const live = model.produccion;
  const m = live ?? model.holdout;
  const source = live ? t.modeloNuevos(live) : t.modeloHoldout(model.holdout.n);
  $("modelo-bajada").textContent = t.modeloBajada(model, source);
  const coverageOff = Math.abs(m.cobertura - 0.8) > 0.05;
  $("modelo-kpis").replaceChildren(
    h("li", { class: "kpi" }, h("span", {}, t.errorTipico[0]), h("b", {}, pct.format(m.mdape)), h("small", {}, t.errorTipico[1])),
    h("li", { class: "kpi" }, h("span", {}, t.errorPromedio[0]), h("b", {}, precio(m.mae)), h("small", {}, t.errorPromedio[1])),
    h("li", { class: `kpi${coverageOff ? " warn" : ""}` }, h("span", {}, t.cobertura), h("b", {}, pct.format(m.cobertura)),
      h("small", {}, coverageOff ? t.coberturaMal(m.cobertura) : t.coberturaBien)),
  );
  $("modelo").hidden = false;
}

// ----- Predictor -----
function readForm(form) {
  const body = {};
  for (const field of FIELDS) {
    const value = form.elements[field].value.trim();
    if (value !== "") body[field] = field === "distrito" ? value : Number(value);
  }
  return body;
}

function renderResult(result, body) {
  const box = $("resultado");
  const [low, high] = result.intervalo_80;
  const price = body.precio_publicado;
  const lo = Math.min(low, price ?? low);
  const hi = Math.max(high, price ?? high);
  const pad = (hi - lo) * 0.18 || 100;
  const x = (value) => ((value - (lo - pad)) / (hi - lo + 2 * pad)) * 100;

  const bar = h("div", { class: "interval", "aria-hidden": "true" },
    h("span", { class: "interval-track" }),
    place(h("span", { class: "interval-range" }), x(low), x(high) - x(low)),
    place(h("span", { class: "interval-median" }), x(result.estimado)),
    place(h("span", { class: "interval-label" }, precio(low)), x(low)),
    place(h("span", { class: "interval-label" }, precio(high)), x(high)));
  if (price) bar.append(place(h("span", { class: "interval-price", title: t.precioAviso(price) }), x(price)));

  const children = [
    h("p", { class: "big" }, precio(result.estimado), h("small", {}, t.alMes)),
    h("p", { class: "sub" }, t.resultado(low, high, result.estimado / body.area_m2)),
    bar,
  ];
  if (result.veredicto) {
    const diff = pct.format(Math.abs(result.diferencia_pct));
    const text = t.veredicto(price, diff)[result.veredicto];
    children.push(h("p", { class: `verdict ${result.veredicto === "en rango" ? "" : result.veredicto}` }, text[0], h("b", {}, text[1]), text[2]));
  }
  if (moneda.codigo === "USD") children.push(h("p", { class: "sub" }, t.convertido()));
  children.push(h("p", { class: "share" }, h("a", { href: location.href }, t.enlace), t.version(result.version_modelo)));
  box.replaceChildren(...children);
  box.hidden = false;
}

// La URL guarda la consulta tal como se ve: se puede compartir o volver a ella.
function saveQuery(body) {
  const query = new URLSearchParams(Object.entries(body).map(([key, value]) => [key, String(value)]));
  if (moneda.codigo === "USD") {
    if (body.precio_publicado) query.set("precio_publicado", String(Math.round(body.precio_publicado / moneda.tipoCambio)));
    query.set("moneda", "USD");
  }
  history.replaceState(null, "", `?${query}#predictor`);
}

async function setupPredictor(sitio) {
  const form = $("form");
  const select = $("distrito");
  const button = $("estimar");
  const box = $("resultado");
  const priceInput = form.elements.precio_publicado;
  // El precio se recuerda como se escribió: ir y volver entre monedas no lo va redondeando.
  let typed = { value: null, currency: "PEN" };
  let last = null;

  const typedInSoles = () => (typed.currency === "USD" ? Math.round(typed.value * moneda.tipoCambio * 100) / 100 : typed.value);
  function showPrice() {
    if (!typed.value) return;
    const value = typed.currency === moneda.codigo ? typed.value
      : moneda.codigo === "USD" ? typed.value / moneda.tipoCambio : typedInSoles();
    priceInput.value = String(Math.round(value));
  }
  priceInput.addEventListener("input", () => {
    typed = { value: Number(priceInput.value) || null, currency: moneda.codigo };
  });
  document.addEventListener("moneda", () => {
    showPrice();
    if (!last) return;
    saveQuery(last.body);
    renderResult(last.result, last.body);
  });

  let districts;
  try {
    districts = await getJSON("/api/districts");
  } catch {
    select.replaceChildren(h("option", { value: "" }, t.noDisponible));
    button.disabled = true;
    box.replaceChildren(h("p", { class: "error" }, t.predictorCaido));
    box.hidden = false;
    return;
  }
  select.replaceChildren(...districts.map((name) => h("option", { value: name }, name)));
  const params = new URLSearchParams(location.search);
  const wanted = params.get("distrito");
  select.value = districts.includes(wanted) ? wanted : districts.includes("Miraflores") ? "Miraflores" : districts[0];
  for (const field of FIELDS.slice(1)) {
    if (params.has(field) && field !== "precio_publicado") form.elements[field].value = params.get(field);
  }
  // Un enlace en dólares necesita el tipo de cambio; si no llega, se ignora su precio.
  if (wantedCurrency() === "USD") await sitio;
  const linkCurrency = params.get("moneda") === "USD" ? "USD" : "PEN";
  if (params.has("precio_publicado") && (linkCurrency === "PEN" || moneda.tipoCambio)) {
    typed = { value: Number(params.get("precio_publicado")) || null, currency: linkCurrency };
    showPrice();
  }

  async function estimate() {
    if (!form.reportValidity()) return;
    const body = readForm(form);
    if (body.precio_publicado) body.precio_publicado = typedInSoles();
    button.disabled = true;
    try {
      const result = await getJSON("/api/predict", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body),
      });
      last = { result, body };
      saveQuery(body);
      renderResult(result, body);
    } catch (error) {
      last = null;
      const text = error.status === 429 ? t.demasiadasConsultas : t.errorEstimar(error.message);
      box.replaceChildren(h("p", { class: "error" }, text));
      box.hidden = false;
    } finally {
      button.disabled = false;
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    estimate();
  });
  if (wanted) estimate();
}

// ----- Inicio -----
async function main() {
  setupTheme();
  setupLanguage();
  setupFlow();
  const sitio = getJSON("/api/sitio").then((data) => {
    setupCurrency(data);
    return data;
  });
  setupPredictor(sitio.catch(() => null));
  try {
    const data = await sitio;
    const render = () => {
      for (const part of [renderHero, renderFindings, renderRanking, renderModel]) part(data);
    };
    render();
    document.addEventListener("moneda", render);
    // Las secciones aparecen después de cargar: un enlace a #predictor quedaría corrido. Se va sin
    // animación, porque el navegador la corta mientras la página termina de cargar o si cambia la URL.
    if (location.hash) {
      document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView({ behavior: "instant" });
    }
  } catch {
    $("meta").textContent = t.sinDatos;
  }
}

main();
