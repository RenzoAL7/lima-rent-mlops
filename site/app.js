// Lima Rent: arma la página con /api/sitio (agregados semanales que publica el pipeline) y
// responde el predictor con /api/predict. Los textos se insertan con textContent: un dato
// nunca se interpreta como HTML. Los hallazgos se escriben a partir de los números, así que
// siguen siendo ciertos cuando los datos cambian.

const num = new Intl.NumberFormat("es-PE", { maximumFractionDigits: 0 });
const num1 = new Intl.NumberFormat("es-PE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const pct = new Intl.NumberFormat("es-PE", { style: "percent", maximumFractionDigits: 0 });
const fecha = new Intl.DateTimeFormat("es-PE", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const lista = new Intl.ListFormat("es", { style: "long", type: "conjunction" });
const soles = (v) => `S/\u00a0${num.format(v)}`;
const solesM2 = (v) => `S/\u00a0${num1.format(v)}`;
const ROOMS = { 1: "1 dormitorio", 2: "2 dormitorios", 3: "3 dormitorios", 4: "4 o más" };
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
    throw new Error(detail);
  }
  return body;
}

// ----- Tema -----
function setupTheme() {
  const button = $("tema");
  const sync = () => {
    const dark = document.documentElement.dataset.theme === "oscuro";
    button.setAttribute("aria-label", dark ? "Cambiar a tema claro" : "Cambiar a tema oscuro");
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

// ----- Portada -----
// Con menos avisos nuevos que estos, la mediana de la semana depende de unos pocos departamentos.
// Es el mismo mínimo que exige el pipeline para reentrenar (MIN_NEW_LISTINGS).
const MIN_NEW_LISTINGS = 30;

function weeklyChange(weeks) {
  // La primera semana es la carga inicial: trae todo el portal, no solo avisos nuevos.
  const [prev, last] = weeks.slice(1).slice(-2);
  if (!last || Math.min(prev.avisos_nuevos, last.avisos_nuevos) < MIN_NEW_LISTINGS) return "";
  const change = last.mediana_m2_pen / prev.mediana_m2_pen - 1;
  if (Math.abs(change) < 0.01) return " El m² de los avisos nuevos se mantuvo frente a la semana anterior.";
  const verb = change > 0 ? "subió" : "bajó";
  return ` El m² de los avisos nuevos ${verb} ${pct.format(Math.abs(change))} frente a la semana anterior.`;
}

function renderHero(data) {
  const market = data.mercado;
  $("meta").textContent = `Datos al ${fecha.format(new Date(data.fecha_datos))} · ` +
    `${num.format(market.avisos)} avisos activos · semana ${data.semana}`;
  const two = market.por_dormitorios.find((row) => row.dormitorios === 2);
  const title = $("titular");
  const range = `la mitad de los departamentos se ofrece entre ${soles(market.p25_pen)} y ${soles(market.p75_pen)}.`;
  if (two) {
    title.replaceChildren("Alquilar un depa de 2 dormitorios en Lima cuesta ", h("em", {}, soles(two.mediana_pen)), " al mes.");
    $("bajada").textContent = `Es la mediana de ${num.format(two.n)} avisos activos esta semana. Contando todos los tamaños, ${range}` +
      weeklyChange(data.semanas);
  } else {
    title.replaceChildren("Alquilar un depa en Lima cuesta ", h("em", {}, soles(market.mediana_pen)), " al mes.");
    $("bajada").textContent = `Es la mediana de los avisos activos esta semana: ${range}` + weeklyChange(data.semanas);
  }
  $("por-dormitorios").replaceChildren(...market.por_dormitorios.map((row) =>
    h("li", { class: "kpi" }, h("span", {}, ROOMS[row.dormitorios]), h("b", {}, soles(row.mediana_pen)),
      h("small", {}, `${num.format(row.n)} avisos`))));
  $("datos-extra").textContent = `Mediana por m²: ${solesM2(market.mediana_m2_pen)} al mes. ` +
    `${pct.format(market.en_dolares)} de los avisos está en dólares (se pasan a soles con el tipo de cambio del día), ` +
    `${pct.format(market.con_cochera)} incluye cochera y ${pct.format(market.amoblados)} se alquila amoblado.`;
}

function renderFindings(data) {
  const districts = data.distritos;
  if (districts.length < 3) return;
  const top = districts[0];
  const bottom = districts[districts.length - 1];
  const cards = [];

  const famous = ["San Isidro", "Miraflores"].filter((name) => name !== top.distrito)
    .map((name) => districts.find((d) => d.distrito === name)).filter(Boolean);
  let detail = `${solesM2(top.mediana_m2_pen)} por m² al mes, mediana de ${num.format(top.n)} avisos.`;
  if (famous.length) {
    detail += ` En ${lista.format(famous.map((d) => `${d.distrito}, ${solesM2(d.mediana_m2_pen)}`))}.`;
  }
  cards.push([`El m² más caro para alquilar está en ${top.distrito}.`, detail]);

  cards.push([
    `En ${top.distrito} el m² cuesta ${num1.format(top.mediana_m2_pen / bottom.mediana_m2_pen)} veces lo que en ${bottom.distrito}.`,
    `${solesM2(top.mediana_m2_pen)} frente a ${solesM2(bottom.mediana_m2_pen)} por m², entre los ${districts.length} distritos con al menos ${data.min_avisos_distrito} avisos.`,
  ]);

  const withRef = districts.filter((d) => d.bcrp_m2_pen);
  const gap = (d) => d.mediana_m2_pen / d.bcrp_m2_pen - 1;
  if (withRef.length >= 3) {
    const close = withRef.filter((d) => Math.abs(gap(d)) <= 0.1);
    const best = [...withRef].sort((a, b) => Math.abs(gap(a)) - Math.abs(gap(b)))[0];
    const example = `En ${best.distrito}: ${solesM2(best.mediana_m2_pen)} en los avisos y ${solesM2(best.bcrp_m2_pen)} según el BCRP (${best.bcrp_trimestre}).`;
    if (close.length * 2 >= withRef.length) {
      cards.push([`En ${close.length} de ${withRef.length} distritos, los avisos piden casi lo mismo por m² que estima el BCRP.`,
        `Diferencia de 10% o menos. ${example}`]);
    } else {
      const mean = withRef.reduce((sum, d) => sum + gap(d), 0) / withRef.length;
      const direction = mean > 0 ? "más" : "menos";
      cards.push([`Los avisos piden en promedio ${pct.format(Math.abs(mean))} ${direction} por m² que la referencia del BCRP.`,
        `En ${withRef.length} distritos con dato del BCRP. El más parecido: ${example}`]);
    }
  } else {
    cards.push([`${pct.format(data.mercado.en_dolares)} de los avisos pide el alquiler en dólares.`,
      "Se pasan a soles con el tipo de cambio del día de la lectura."]);
  }
  $("cards").replaceChildren(...cards.map(([text, small]) => h("li", { class: "card" }, h("p", {}, text), h("small", {}, small))));
  $("hallazgos").hidden = false;
}

function renderRanking(data) {
  const districts = data.distritos;
  if (!districts.length) return;
  const max = Math.max(...districts.map((d) => Math.max(d.p75_m2_pen ?? 0, d.bcrp_m2_pen ?? 0))) * 1.04;
  const x = (value) => (value / max) * 100;
  const concentration = data.mercado.concentracion;
  $("distritos-nota").textContent = `Alquiler mensual por m² de los avisos activos. Solo distritos con al menos ${data.min_avisos_distrito} avisos: ` +
    `${pct.format(concentration.parte)} de los avisos está en ${lista.format(concentration.distritos)}, y en el resto hay pocos datos.`;
  $("ranking").replaceChildren(...districts.map((d) => {
    const lane = h("div", { class: "lane", "aria-hidden": "true" },
      place(h("span", { class: "lane-range" }), x(d.p25_m2_pen), x(d.p75_m2_pen - d.p25_m2_pen)),
      place(h("span", { class: "lane-median" }), x(d.mediana_m2_pen)));
    if (d.bcrp_m2_pen) {
      lane.append(place(h("span", { class: "lane-bcrp", title: `BCRP ${d.bcrp_trimestre}: ${solesM2(d.bcrp_m2_pen)}` }), x(d.bcrp_m2_pen)));
    }
    const notes = [`${num.format(d.n)} avisos`, `mediana ${soles(d.mediana_pen)}`];
    if (d.bcrp_m2_pen) notes.push(`BCRP ${solesM2(d.bcrp_m2_pen)}`);
    return h("li", { class: "rank" },
      h("div", { class: "rank-name" }, d.distrito, h("small", {}, notes.join(" · "))),
      lane,
      h("div", { class: "rank-value" }, solesM2(d.mediana_m2_pen), h("small", {}, `${solesM2(d.p25_m2_pen)}–${num1.format(d.p75_m2_pen)}`)));
  }));
  $("distritos").hidden = false;
}

function renderModel(data) {
  const model = data.modelo;
  if (!model) return;
  const live = model.produccion;
  const m = live ?? model.holdout;
  const source = live
    ? `los ${num.format(live.n)} avisos nuevos de la semana ${live.semana}, que el modelo no había visto`
    : `${num.format(model.holdout.n)} avisos que el modelo no vio al entrenar`;
  $("modelo-bajada").textContent = `Modelo vigente: versión ${model.version}, entrenada con ${num.format(model.n_entrenamiento)} avisos ` +
    `(motivo: ${model.razon}). Estas cifras salen de comparar sus estimaciones con el precio real de ${source}.`;
  const coverageOff = Math.abs(m.cobertura - 0.8) > 0.05;
  $("modelo-kpis").replaceChildren(
    h("li", { class: "kpi" }, h("span", {}, "Error típico"), h("b", {}, pct.format(m.mdape)),
      h("small", {}, "la mitad de las estimaciones se equivoca menos que esto")),
    h("li", { class: "kpi" }, h("span", {}, "Error promedio"), h("b", {}, soles(m.mae)), h("small", {}, "al mes, en valor absoluto")),
    h("li", { class: `kpi${coverageOff ? " warn" : ""}` }, h("span", {}, "Precios dentro del rango del 80%"), h("b", {}, pct.format(m.cobertura)),
      h("small", {}, coverageOff ? `lo esperado es 80%: el rango sale más ${m.cobertura < 0.8 ? "angosto" : "ancho"} de la cuenta` : "cerca del 80% esperado")),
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
    place(h("span", { class: "interval-label" }, soles(low)), x(low)),
    place(h("span", { class: "interval-label" }, soles(high)), x(high)));
  if (price) bar.append(place(h("span", { class: "interval-price", title: `Precio del aviso: ${soles(price)}` }), x(price)));

  const children = [
    h("p", { class: "big" }, soles(result.estimado), h("small", {}, " al mes")),
    h("p", { class: "sub" }, `El 80% de los avisos parecidos pide entre ${soles(low)} y ${soles(high)}. ` +
      `Equivale a ${solesM2(result.estimado / body.area_m2)} por m².`),
    bar,
  ];
  if (result.veredicto) {
    const diff = pct.format(Math.abs(result.diferencia_pct));
    const text = {
      caro: [`El aviso (${soles(price)}) está `, "caro", `: pide ${diff} más que la estimación y queda por encima del rango.`],
      barato: [`El aviso (${soles(price)}) está `, "barato", `: pide ${diff} menos que la estimación y queda por debajo del rango.`],
      "en rango": [`El aviso (${soles(price)}) está `, "en rango", ": dentro de lo que piden los avisos parecidos."],
    }[result.veredicto];
    children.push(h("p", { class: `verdict ${result.veredicto === "en rango" ? "" : result.veredicto}` }, text[0], h("b", {}, text[1]), text[2]));
  }
  children.push(h("p", { class: "share" }, h("a", { href: location.href }, "Enlace a esta estimación"),
    ` · modelo versión ${result.version_modelo}`));
  box.replaceChildren(...children);
  box.hidden = false;
}

async function setupPredictor() {
  const form = $("form");
  const select = $("distrito");
  const button = $("estimar");
  const box = $("resultado");
  let districts;
  try {
    districts = await getJSON("/api/districts");
  } catch {
    select.replaceChildren(h("option", { value: "" }, "No disponible"));
    button.disabled = true;
    box.replaceChildren(h("p", { class: "error" }, "El predictor no está disponible ahora mismo. Vuelve a intentarlo en unos minutos."));
    box.hidden = false;
    return;
  }
  select.replaceChildren(...districts.map((name) => h("option", { value: name }, name)));
  const params = new URLSearchParams(location.search);
  const wanted = params.get("distrito");
  select.value = districts.includes(wanted) ? wanted : districts.includes("Miraflores") ? "Miraflores" : districts[0];
  for (const field of FIELDS.slice(1)) {
    if (params.has(field)) form.elements[field].value = params.get(field);
  }

  async function estimate() {
    if (!form.reportValidity()) return;
    const body = readForm(form);
    button.disabled = true;
    try {
      const result = await getJSON("/api/predict", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body),
      });
      // La URL guarda la consulta: se puede compartir o volver a ella.
      const query = new URLSearchParams(Object.entries(body).map(([key, value]) => [key, String(value)]));
      history.replaceState(null, "", `?${query}#predictor`);
      renderResult(result, body);
    } catch (error) {
      box.replaceChildren(h("p", { class: "error" }, `No se pudo estimar: ${error.message}`));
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
  setupPredictor();
  try {
    const data = await getJSON("/api/sitio");
    renderHero(data);
    renderFindings(data);
    renderRanking(data);
    renderModel(data);
    // Las secciones aparecen después de cargar: un enlace a #predictor quedaría corrido.
    if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
  } catch {
    $("meta").textContent = "No se pudieron cargar los datos de esta semana. El predictor sigue disponible.";
  }
}

main();
