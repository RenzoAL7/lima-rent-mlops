// Textos que arma app.js, en español (/) y en inglés (/en/). El idioma sale de <html lang>: cada
// uno tiene su propia página porque las redes y los buscadores leen las etiquetas og: sin
// ejecutar JavaScript. es y en deben tener las mismas claves.

const EN = document.documentElement.lang.startsWith("en");
const LOCALE = EN ? "en-US" : "es-PE";

export const num = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });
export const num1 = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const pct = new Intl.NumberFormat(LOCALE, { style: "percent", maximumFractionDigits: 0 });
const fecha = new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const lista = new Intl.ListFormat(EN ? "en" : "es", { style: "long", type: "conjunction" });

// Todos los precios llegan en soles, porque así se entrena el modelo, y se quedan en soles dentro
// de la página: el botón S/ | US$ solo cambia cómo se escriben.
export const moneda = { codigo: "PEN", tipoCambio: null, nota: "" };
const enDolares = () => moneda.codigo === "USD";
export const simbolo = () => (enDolares() ? "US$" : "S/");
const convertir = (v) => (enDolares() ? v / moneda.tipoCambio : v);
export const cifraM2 = (v) => num1.format(convertir(v));
export const precio = (v) => `${simbolo()}\u00a0${num.format(convertir(v))}`;
export const precioM2 = (v) => `${simbolo()}\u00a0${cifraM2(v)}`;
// El BCRP publica en dólares: al ver la página en dólares se muestra su cifra original. Los
// resúmenes anteriores a este cambio no la traen, pero ahí los soles salían del dólar de hoy.
export const bcrpM2 = (d) => (enDolares() && d.bcrp_m2_usd ? d.bcrp_m2_usd * moneda.tipoCambio : d.bcrp_m2_pen);

const dia = (iso) => fecha.format(new Date(iso));
export const tipoCambio = (data) => `US$ 1 = S/ ${data.tipo_cambio.toFixed(3)} (${dia(data.tipo_cambio_fecha ?? data.fecha_datos)})`;
const famosos = (districts) => lista.format(districts.map((d) => `${d.distrito}, ${precioM2(d.mediana_m2_pen)}`));

const es = {
  temaClaro: "Cambiar a tema claro",
  temaOscuro: "Cambiar a tema oscuro",
  dormitorios: { 1: "1 dormitorio", 2: "2 dormitorios", 3: "3 dormitorios", 4: "4 o más" },
  avisos: (n) => `${num.format(n)} avisos`,
  sinDatos: "No se pudieron cargar los datos de esta semana. El predictor sigue disponible.",

  meta: (data) => `Datos al ${dia(data.fecha_datos)} · ${num.format(data.mercado.avisos)} avisos activos · semana ${data.semana}`,
  titular2: ["Alquilar un depa de 2 dormitorios en Lima cuesta ", " al mes."],
  titular: ["Alquilar un depa en Lima cuesta ", " al mes."],
  rango: (m) => `la mitad de los departamentos se ofrece entre ${precio(m.p25_pen)} y ${precio(m.p75_pen)}.`,
  bajada2: (n, range) => `Es la mediana de ${num.format(n)} avisos activos esta semana. Contando todos los tamaños, ${range}`,
  bajada: (range) => `Es la mediana de los avisos activos esta semana: ${range}`,
  semanaIgual: " El m² de los avisos nuevos se mantuvo frente a la semana anterior.",
  semanaCambio: (change) => ` El m² de los avisos nuevos ${change > 0 ? "subió" : "bajó"} ${pct.format(Math.abs(change))} frente a la semana anterior.`,
  extra: (m) => `Mediana por m²: ${precioM2(m.mediana_m2_pen)} al mes. ` +
    `${pct.format(m.en_dolares)} de los avisos está en dólares (se pasan a soles con el tipo de cambio del día), ` +
    `${pct.format(m.con_cochera)} incluye cochera y ${pct.format(m.amoblados)} se alquila amoblado.`,

  masCaro: (top) => `El m² más caro para alquilar está en ${top.distrito}.`,
  masCaroDetalle: (top, famous) => `${precioM2(top.mediana_m2_pen)} por m² al mes, mediana de ${num.format(top.n)} avisos.` +
    (famous.length ? ` En ${famosos(famous)}.` : ""),
  veces: (top, bottom) => `En ${top.distrito} el m² cuesta ${num1.format(top.mediana_m2_pen / bottom.mediana_m2_pen)} veces lo que en ${bottom.distrito}.`,
  vecesDetalle: (top, bottom, n, min) => `${precioM2(top.mediana_m2_pen)} frente a ${precioM2(bottom.mediana_m2_pen)} por m², entre los ${n} distritos con al menos ${min} avisos.`,
  bcrpEjemplo: (d) => `${d.distrito}, con ${precioM2(d.mediana_m2_pen)} en los avisos y ${precioM2(bcrpM2(d))} según el BCRP.`,
  bcrpIgual: "Los avisos piden en promedio casi lo mismo por m² que la referencia del BCRP.",
  bcrpDistinto: (mean) => `Los avisos piden en promedio ${pct.format(Math.abs(mean))} ${mean > 0 ? "más" : "menos"} por m² que la referencia del BCRP.`,
  bcrpDetalle: (total, trimestre, example) => `Promedio simple de ${total} distritos, en soles y con el dólar promedio de ${trimestre}. El más parecido es ${example}`,
  enDolares: (part) => `${pct.format(part)} de los avisos pide el alquiler en dólares.`,
  enDolaresDetalle: "Se pasan a soles con el tipo de cambio del día de la lectura.",

  distritosNota: (min, c) => `Alquiler mensual por m² de los avisos activos. Solo distritos con al menos ${min} avisos: ` +
    `${pct.format(c.parte)} de los avisos está en ${lista.format(c.distritos)}, y en el resto hay pocos datos.`,
  mediana: (v) => `mediana ${precio(v)}`,

  modeloNuevos: (live) => `los ${num.format(live.n)} avisos nuevos de la semana ${live.semana}, que el modelo no había visto`,
  modeloHoldout: (n) => `${num.format(n)} avisos que el modelo no vio al entrenar`,
  modeloBajada: (model, source) => `Modelo vigente: versión ${model.version}, entrenada con ${num.format(model.n_entrenamiento)} avisos ` +
    `(motivo: ${model.razon}). Estas cifras salen de comparar sus estimaciones con el precio real de ${source}.`,
  errorTipico: ["Error típico", "la mitad de las estimaciones se equivoca menos que esto"],
  errorPromedio: ["Error promedio", "al mes, en valor absoluto"],
  cobertura: "Precios dentro del rango del 80%",
  coberturaMal: (c) => `lo esperado es 80%: el rango sale más ${c < 0.8 ? "angosto" : "ancho"} de la cuenta`,
  coberturaBien: "cerca del 80% esperado",

  precioUnidad: () => `(opcional, ${simbolo()} al mes)`,
  convertido: () => `Estimado en soles y convertido a dólares: ${moneda.nota}.`,
  precioAviso: (price) => `Precio del aviso: ${precio(price)}`,
  alMes: " al mes",
  resultado: (low, high, m2) => `El 80% de los avisos parecidos pide entre ${precio(low)} y ${precio(high)}. Equivale a ${precioM2(m2)} por m².`,
  veredicto: (price, diff) => ({
    caro: [`El aviso (${precio(price)}) está `, "caro", `: pide ${diff} más que la estimación y queda por encima del rango.`],
    barato: [`El aviso (${precio(price)}) está `, "barato", `: pide ${diff} menos que la estimación y queda por debajo del rango.`],
    "en rango": [`El aviso (${precio(price)}) está `, "en rango", ": dentro de lo que piden los avisos parecidos."],
  }),
  enlace: "Enlace a esta estimación",
  version: (v) => ` · modelo versión ${v}`,
  noDisponible: "No disponible",
  demasiadasConsultas: "El predictor recibió muchas consultas seguidas. Espera un minuto y vuelve a intentarlo.",
  predictorCaido: "El predictor no está disponible ahora mismo. Vuelve a intentarlo en unos minutos.",
  errorEstimar: (message) => `No se pudo estimar: ${message}`,

  flujo: {
    alt: "Diagrama animado: cada lunes un CronJob lee los avisos de Infocasas, los limpia y examina con ellos al modelo vigente. " +
      "Si el mercado cambió o el error sube, se entrena un modelo nuevo, que reemplaza al vigente solo si es mejor. El resultado llega a este sitio.",
    nodos: {
      1: ["Infocasas", "avisos de alquiler"],
      2: ["CronJob", "lunes 6:00"],
      3: ["Limpieza", "Pandera + Parquet"],
      4: ["Examen", "error real + drift"],
      5: ["Modelo nuevo", "LightGBM + MLflow"],
      6: ["Este sitio", "FastAPI + Nginx"],
    },
    descartados: "avisos descartados",
    siCambia: ["si el mercado cambió", "o el error sube"],
    siMejora: ["solo si", "es mejor"],
    semanaIgual: ["Un lunes sin cambios", "El modelo acierta con los avisos nuevos:", "sigue el mismo."],
    semanaCambio: ["Un lunes con cambios", "El mercado ya no es el mismo: se entrena", "otro modelo y queda el que acierte más."],
    pausar: "Pausar",
    animar: "Animar",
  },
};

// El pipeline escribe en español por qué reentrenó (pipeline.py); aquí se traducen sus motivos fijos.
const VARIABLES = {
  distrito: "district", area_m2: "area", dormitorios: "bedrooms", banos: "bathrooms", cocheras: "parking", piso: "floor",
};
const reason = (razon) => String(razon).split("; ").map((part) => {
  if (part === "modelo inicial") return "initial model";
  if (part.startsWith("drift en ")) return `drift in ${part.slice(9).split(", ").map((v) => VARIABLES[v] ?? v).join(", ")}`;
  return part.replace("MAPE semanal", "weekly MAPE");
}).join("; ");

const en = {
  temaClaro: "Switch to light theme",
  temaOscuro: "Switch to dark theme",
  dormitorios: { 1: "1 bedroom", 2: "2 bedrooms", 3: "3 bedrooms", 4: "4 or more" },
  avisos: (n) => `${num.format(n)} listings`,
  sinDatos: "This week's data could not be loaded. The predictor is still available.",

  meta: (data) => `Data as of ${dia(data.fecha_datos)} · ${num.format(data.mercado.avisos)} active listings · week ${data.semana}`,
  titular2: ["Renting a 2-bedroom apartment in Lima costs ", " a month."],
  titular: ["Renting an apartment in Lima costs ", " a month."],
  rango: (m) => `half of the apartments are listed between ${precio(m.p25_pen)} and ${precio(m.p75_pen)}.`,
  bajada2: (n, range) => `That is the median of ${num.format(n)} active listings this week. Across all sizes, ${range}`,
  bajada: (range) => `That is the median of this week's active listings: ${range}`,
  semanaIgual: " The price per m² of new listings held steady from the previous week.",
  semanaCambio: (change) => ` The price per m² of new listings ${change > 0 ? "rose" : "fell"} ${pct.format(Math.abs(change))} from the previous week.`,
  extra: (m) => `Median per m²: ${precioM2(m.mediana_m2_pen)} a month. ` +
    `${pct.format(m.en_dolares)} of listings are priced in US dollars (converted to soles at that day's exchange rate), ` +
    `${pct.format(m.con_cochera)} include parking and ${pct.format(m.amoblados)} come furnished.`,

  masCaro: (top) => `The most expensive m² to rent is in ${top.distrito}.`,
  masCaroDetalle: (top, famous) => `${precioM2(top.mediana_m2_pen)} per m² a month, the median of ${num.format(top.n)} listings.` +
    (famous.length ? ` For comparison: ${famosos(famous)}.` : ""),
  veces: (top, bottom) => `A m² in ${top.distrito} costs ${num1.format(top.mediana_m2_pen / bottom.mediana_m2_pen)} times as much as in ${bottom.distrito}.`,
  vecesDetalle: (top, bottom, n, min) => `${precioM2(top.mediana_m2_pen)} versus ${precioM2(bottom.mediana_m2_pen)} per m², among the ${n} districts with at least ${min} listings.`,
  bcrpEjemplo: (d) => `${d.distrito}, ${precioM2(d.mediana_m2_pen)} in listings and ${precioM2(bcrpM2(d))} according to the BCRP.`,
  bcrpIgual: "On average, listings ask almost the same per m² as the reference from Peru's central bank (BCRP).",
  bcrpDistinto: (mean) => `Listings ask on average ${pct.format(Math.abs(mean))} ${mean > 0 ? "more" : "less"} per m² than the reference from Peru's central bank (BCRP).`,
  bcrpDetalle: (total, trimestre, example) => `Simple average of ${total} districts, in soles at the average exchange rate of ${trimestre}. The closest match: ${example}`,
  enDolares: (part) => `${pct.format(part)} of listings ask for rent in US dollars.`,
  enDolaresDetalle: "They are converted to soles at the exchange rate of the day they were read.",

  distritosNota: (min, c) => `Monthly rent per m² of active listings. Only districts with at least ${min} listings: ` +
    `${pct.format(c.parte)} of listings are in ${lista.format(c.distritos)}, and the rest have little data.`,
  mediana: (v) => `median ${precio(v)}`,

  modeloNuevos: (live) => `the ${num.format(live.n)} new listings of week ${live.semana}, which the model had never seen`,
  modeloHoldout: (n) => `${num.format(n)} listings the model did not see during training`,
  modeloBajada: (model, source) => `Current model: version ${model.version}, trained on ${num.format(model.n_entrenamiento)} listings ` +
    `(reason: ${reason(model.razon)}). These figures compare its estimates with the actual price of ${source}.`,
  errorTipico: ["Typical error", "half of the estimates are off by less than this"],
  errorPromedio: ["Average error", "a month, in absolute value"],
  cobertura: "Prices inside the 80% range",
  coberturaMal: (c) => `80% is expected: the range is too ${c < 0.8 ? "narrow" : "wide"}`,
  coberturaBien: "close to the expected 80%",

  precioUnidad: () => `(optional, ${simbolo()} a month)`,
  convertido: () => `Estimated in soles and converted to US dollars: ${moneda.nota}.`,
  precioAviso: (price) => `Listing price: ${precio(price)}`,
  alMes: " a month",
  resultado: (low, high, m2) => `80% of similar listings ask between ${precio(low)} and ${precio(high)}. That is ${precioM2(m2)} per m².`,
  veredicto: (price, diff) => ({
    caro: [`The listing (${precio(price)}) is `, "expensive", `: it asks ${diff} more than the estimate and sits above the range.`],
    barato: [`The listing (${precio(price)}) is `, "cheap", `: it asks ${diff} less than the estimate and sits below the range.`],
    "en rango": [`The listing (${precio(price)}) is `, "in range", ": in line with what similar listings ask."],
  }),
  enlace: "Link to this estimate",
  version: (v) => ` · model version ${v}`,
  noDisponible: "Not available",
  demasiadasConsultas: "The predictor got too many requests in a row. Wait a minute and try again.",
  predictorCaido: "The predictor is not available right now. Please try again in a few minutes.",
  // La API explica sus errores en español: aquí no se muestran.
  errorEstimar: () => "The rent could not be estimated. Check the values or try again in a few minutes.",

  flujo: {
    alt: "Animated diagram: every Monday a CronJob reads the Infocasas listings, cleans them and uses them to test the current model. " +
      "If the market changed or the error goes up, a new model is trained, and it replaces the current one only if it is better. The result reaches this site.",
    nodos: {
      1: ["Infocasas", "rental listings"],
      2: ["CronJob", "Mondays 6 am"],
      3: ["Cleaning", "Pandera + Parquet"],
      4: ["Exam", "real error + drift"],
      5: ["New model", "LightGBM + MLflow"],
      6: ["This site", "FastAPI + Nginx"],
    },
    descartados: "dropped listings",
    siCambia: ["if the market changed", "or the error goes up"],
    siMejora: ["only if", "better"],
    semanaIgual: ["A Monday with no changes", "The model gets the new listings right:", "it stays."],
    semanaCambio: ["A Monday with changes", "The market has moved: another model is", "trained and the more accurate one stays."],
    pausar: "Pause",
    animar: "Play",
  },
};

export const t = EN ? en : es;
