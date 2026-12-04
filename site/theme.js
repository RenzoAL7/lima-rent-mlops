// Aplica el tema antes de pintar la página, para que no destelle el tema equivocado.
(function () {
  var saved = null;
  try {
    saved = localStorage.getItem("lr-tema");
  } catch (error) {
    // Sin almacenamiento local se usa la preferencia del sistema.
  }
  if (saved !== "claro" && saved !== "oscuro") {
    saved = matchMedia("(prefers-color-scheme: dark)").matches ? "oscuro" : "claro";
  }
  document.documentElement.dataset.theme = saved;
})();
