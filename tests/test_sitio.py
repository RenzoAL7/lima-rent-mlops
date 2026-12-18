"""Sitio público: las dos páginas (es y en) van a la par y tienen su vista previa para redes."""

import re
import struct
from pathlib import Path

import pytest

SITE = Path(__file__).resolve().parent.parent / "site"
BASE = "https://lima-rent.renzoaguilar.dev/"
PAGES = {"es": ("index.html", BASE), "en": ("en/index.html", f"{BASE}en/")}


def read(lang: str) -> str:
    return (SITE / PAGES[lang][0]).read_text(encoding="utf-8")


def og(html: str, name: str) -> str:
    return re.search(rf'<meta property="og:{name}" content="([^"]+)">', html)[1]


@pytest.mark.parametrize("lang", PAGES)
def test_vista_previa(lang):
    html, url = read(lang), PAGES[lang][1]
    assert f'<html lang="{lang}' in html
    assert og(html, "url") == url and f'<link rel="canonical" href="{url}">' in html
    for other, (_, href) in PAGES.items():
        assert f'<link rel="alternate" hreflang="{other}" href="{href}">' in html
    # Las redes exigen una URL completa, y la imagen debe medir lo que dicen las etiquetas.
    image = og(html, "image")
    assert image.startswith(BASE)
    png = (SITE / image.removeprefix(BASE)).read_bytes()
    assert png[:8] == b"\x89PNG\r\n\x1a\n"
    size = (int(og(html, "image:width")), int(og(html, "image:height")))
    assert struct.unpack(">II", png[16:24]) == size == (1200, 630)
    assert '<meta name="twitter:card" content="summary_large_image">' in html


def test_cada_idioma_tiene_su_imagen():
    assert og(read("es"), "image") != og(read("en"), "image")


def test_las_dos_paginas_tienen_la_misma_estructura():
    # app.js busca los elementos por id y el formulario por name: si falta uno, la página se rompe.
    def structure(lang):
        return re.findall(r'\b(?:id|name)="([^":]+)"', read(lang).split("<body>")[1])
    assert structure("es") == structure("en")


def test_los_textos_tienen_las_mismas_claves():
    source = (SITE / "textos.js").read_text(encoding="utf-8")

    def keys(lang):
        body = re.search(rf"^const {lang} = \{{\n(.*?)^\}};", source, re.S | re.M)[1]
        return re.findall(r"^  (\w+):", body, re.M)
    assert keys("es") == keys("en") and len(keys("es")) > 30
