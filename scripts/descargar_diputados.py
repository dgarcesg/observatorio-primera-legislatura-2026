"""Descarga la lista oficial de diputados y la Mesa Directiva desde la página de la Cámara de Diputados.

La página https://diputados.congreso.gob.pe/diputado/ trae la lista completa en un
bloque JSON (data-congresista-dataset). Este script lo extrae y guarda solo los
campos que usa el dashboard: nombre, grupo parlamentario (bancada), partido,
circunscripción, condición, enlace al perfil y, si integra la Mesa Directiva
(https://diputados.congreso.gob.pe/mesa-directiva/), su cargo.

Escribe: data/diputados_oficial.json

Uso:  python scripts/descargar_diputados.py

Solo usa la biblioteca estándar de Python.
"""
import json
import re
import sys
import unicodedata
import urllib.request
from datetime import datetime
from pathlib import Path

URL = "https://diputados.congreso.gob.pe/diputado/"
URL_MESA = "https://diputados.congreso.gob.pe/mesa-directiva/"
SALIDA = Path(__file__).resolve().parent.parent / "data" / "diputados_oficial.json"


def leer_lista(url):
    """Lista de integrantes que la página trae en su bloque JSON (data-congresista-dataset)."""
    pedido = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(pedido, timeout=60) as r:
        html = r.read().decode("utf-8")
    bloque = re.search(r'<script type="application/json" data-congresista-dataset>(.*?)</script>', html, re.S)
    if not bloque:
        sys.exit(f"No se encontró la lista de integrantes en {url}: puede que haya cambiado su estructura.")
    return json.loads(bloque.group(1))


def normalizar(nombre):
    s = unicodedata.normalize("NFD", nombre or "")
    return re.sub(r"\s+", " ", "".join(c for c in s if unicodedata.category(c) != "Mn").lower()).strip()


def main():
    lista = leer_lista(URL)
    mesa = {normalizar(d["name"]): (d.get("campo_adicional") or "").strip() for d in leer_lista(URL_MESA)}
    diputados = [{
        "nombre": d["name"].strip(),
        "bancada": (d.get("group") or "").strip() or None,
        "partido": (d.get("partido") or "").strip() or None,
        "circunscripcion": (d.get("district") or "").strip() or None,
        "condicion": (d.get("condition") or "").strip() or None,
        "perfil": d.get("url") or None,
        "cargo_mesa": mesa.get(normalizar(d["name"])) or None,
    } for d in lista]
    sin_par = set(mesa) - {normalizar(d["name"]) for d in lista}
    if sin_par:
        print("AVISO: integrantes de la Mesa Directiva que no están en la lista de diputados:", sorted(sin_par))
    diputados.sort(key=lambda d: d["nombre"])
    SALIDA.parent.mkdir(parents=True, exist_ok=True)
    hoy = datetime.now().date().isoformat()
    SALIDA.write_text(json.dumps({"fuente": URL, "consultado": hoy,
                                  "mesa_directiva": {"fuente": URL_MESA, "consultado": hoy},
                                  "diputados": diputados}, ensure_ascii=False, indent=1), encoding="utf-8")
    cargos = [f"{d['cargo_mesa']}: {d['nombre']}" for d in diputados if d["cargo_mesa"]]
    print(f"{len(diputados)} diputados ({len(cargos)} en la Mesa Directiva) -> {SALIDA}")


if __name__ == "__main__":
    main()
