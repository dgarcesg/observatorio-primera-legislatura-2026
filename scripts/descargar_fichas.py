"""Descarga fichas de proposiciones (Cámara de Diputados o Senado) desde el
portal SPLEY, abriendo cada página en Chrome (Selenium) y guardando el JSON
que la propia página carga.

- Se puede retomar: salta los números que ya tienen archivo en la carpeta.
- Verifica que la ficha guardada corresponda al número pedido.
- Pausa entre fichas para no cargar el servidor.

Uso (entorno conda "webscraping"):
    python descargar_fichas.py <carpeta_salida> <desde> <hasta> [pausa_seg] [camara]
    python descargar_fichas.py <carpeta_salida> --numeros 13,18,23 [pausa_seg] [camara]
    camara: diputados (por defecto) o senado
Ejemplos:
    python descargar_fichas.py ../data/fichas 1 1194 3
    python descargar_fichas.py ../data/fichas_senado --numeros 13,18 3 senado
"""
import json
import re
import sys
import time
from datetime import datetime
from pathlib import Path

from selenium import webdriver
from selenium.common.exceptions import WebDriverException
from selenium.webdriver.chrome.options import Options

INICIO = "https://wb2server.congreso.gob.pe/spley-portal/"
RE_TOTALES = re.compile(r"/opinion-ciudadana/proyecto/(\d+)/opiniones/totales")
REINICIAR_CADA = 150   # reinicia Chrome cada N fichas para evitar fugas de memoria
INTENTOS = 3

salida = Path(sys.argv[1]).resolve()
if sys.argv[2] == "--numeros":
    lista = [int(x) for x in sys.argv[3].split(",") if x.strip()]
    resto = sys.argv[4:]
else:
    lista = list(range(int(sys.argv[2]), int(sys.argv[3]) + 1))
    resto = sys.argv[4:]
pausa = float(resto[0]) if len(resto) > 0 else 3.0
camara = resto[1] if len(resto) > 1 else "diputados"
PAGINA = INICIO + "#/" + camara + "/expediente/2026/{n}"
desde, hasta = min(lista), max(lista)
salida.mkdir(parents=True, exist_ok=True)
log_path = salida.parent / f"descarga_fichas_{camara}_log.txt"


def log(msg):
    linea = f"{datetime.now():%Y-%m-%d %H:%M:%S} {msg}"
    print(linea, flush=True)
    with open(log_path, "a", encoding="utf-8") as f:
        f.write(linea + "\n")


def nuevo_driver():
    opts = Options()
    opts.add_argument("--headless=new")
    opts.add_argument("--window-size=1400,1000")
    opts.set_capability("goog:loggingPrefs", {"performance": "ALL"})
    d = webdriver.Chrome(options=opts)
    d.set_page_load_timeout(60)
    d.execute_cdp_cmd("Network.enable", {})
    d.get(INICIO)
    time.sleep(4)
    d.get_log("performance")
    return d


def capturar(driver, n, timeout=45):
    """Lee los eventos de red hasta tener la ficha del número n."""
    pendientes, totales = {}, {}
    exp, t_exp, t0 = None, None, time.time()
    while time.time() - t0 < timeout:
        for entry in driver.get_log("performance"):
            msg = json.loads(entry["message"])["message"]
            m, p = msg.get("method"), msg.get("params", {})
            if m == "Network.responseReceived":
                url = p["response"]["url"]
                if "/spley-portal-service/expediente/" in url or RE_TOTALES.search(url):
                    pendientes[p["requestId"]] = url
            elif m == "Network.loadingFinished" and p["requestId"] in pendientes:
                url = pendientes.pop(p["requestId"])
                try:
                    body = json.loads(driver.execute_cdp_cmd(
                        "Network.getResponseBody", {"requestId": p["requestId"]})["body"])
                except Exception:  # noqa: BLE001
                    continue
                mt = RE_TOTALES.search(url)
                if mt:
                    totales[int(mt.group(1))] = body
                else:
                    gen = ((body or {}).get("data") or {}).get("general") or {}
                    if str(gen.get("proyectoLey", "")).startswith(f"{n:05d}-"):
                        exp, t_exp = body, time.time()
        if exp:
            pley = exp["data"]["general"].get("pleyId")
            if pley in totales or time.time() - t_exp > 4:
                return exp, totales.get(pley)
        time.sleep(0.3)
    return exp, None


numeros = [n for n in lista if not (salida / f"{n:05d}.json").exists()]
log(f"INICIO {camara}: {len(numeros)} fichas por descargar ({desde}-{hasta}), pausa {pausa}s, salida {salida}")

driver = nuevo_driver()
ok, fallas, t_inicio = 0, [], time.time()
for i, n in enumerate(numeros, 1):
    if i > 1 and (i - 1) % REINICIAR_CADA == 0:
        driver.quit()
        driver = nuevo_driver()
    exp = tot = None
    for intento in range(1, INTENTOS + 1):
        try:
            if intento > 1:
                driver.get("about:blank")   # fuerza carga completa en el reintento
                time.sleep(pausa * intento)
            driver.get(PAGINA.format(n=n))
            exp, tot = capturar(driver, n)
            if exp:
                break
            log(f"  {n}: intento {intento} sin ficha")
        except WebDriverException as e:
            log(f"  {n}: intento {intento} error de navegador: {str(e).splitlines()[0][:150]}")
            try:
                driver.quit()
            except Exception:  # noqa: BLE001
                pass
            driver = nuevo_driver()
    if exp:
        registro = {"numero": n, "descargado": datetime.now().isoformat(timespec="seconds"),
                    "expediente": exp, "opiniones_totales": tot}
        (salida / f"{n:05d}.json").write_text(
            json.dumps(registro, ensure_ascii=False), encoding="utf-8")
        ok += 1
    else:
        fallas.append(n)
        log(f"  {n}: FALLA tras {INTENTOS} intentos")
    if i % 25 == 0 or i == len(numeros):
        rate = (time.time() - t_inicio) / i
        log(f"avance {i}/{len(numeros)} | ok {ok} | fallas {len(fallas)} | "
            f"{rate:.1f}s/ficha | faltan ~{(len(numeros) - i) * rate / 60:.0f} min")
    time.sleep(pausa)

driver.quit()
log(f"FIN: ok {ok}, fallas {len(fallas)}: {fallas}")
