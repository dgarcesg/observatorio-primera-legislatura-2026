"""Convierte las fichas descargadas del portal SPLEY en los datos del dashboard.

Lee:
  data/fichas/NNNNN.json          fichas de la Cámara de Diputados (descargar_fichas.py)
  data/fichas_senado/NNNNN.json   fichas del Senado de las propuestas remitidas
  data/diputados_oficial.json     lista oficial de diputados (descargar_diputados.py): nombre y bancada

Escribe en docs/data/:
  datos.js        los datos que usa la página (window.DATOS = {...})
  proposiciones.csv   una fila por proposición legislativa
  firmantes.csv   una fila por proyecto y firmante
  senado.csv      una fila por propuesta legislativa remitida al Senado

Uso:  python scripts/construir_datos.py [--corte AAAA-MM-DD]

Solo usa la biblioteca estándar de Python.
"""
import argparse
import csv
import json
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from difflib import get_close_matches
from datetime import date, datetime, timedelta
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
FICHAS = RAIZ / "data" / "fichas"
FICHAS_SENADO = RAIZ / "data" / "fichas_senado"
DIPUTADOS_OFICIAL = RAIZ / "data" / "diputados_oficial.json"
SALIDA = RAIZ / "docs" / "data"

PERIODO = {"nombre": "Primera Legislatura Ordinaria 2026", "inicio": "2026-07-27", "fin": "2026-12-21"}

# Feriados nacionales y días no laborables para el sector público de 2026 (lista entregada por el usuario).
# Se excluyen al contar días hábiles (lunes a viernes).
FERIADOS = [
    "2026-01-01",  # Año Nuevo
    "2026-01-02",  # día no laborable para el sector público
    "2026-04-02", "2026-04-03",  # Semana Santa
    "2026-05-01",  # Día del Trabajo
    "2026-06-07",  # Batalla de Arica y Día de la Bandera
    "2026-06-29",  # San Pedro y San Pablo
    "2026-07-23",  # Día de la Fuerza Aérea del Perú
    "2026-07-27",  # día no laborable
    "2026-07-28", "2026-07-29",  # Fiestas Patrias
    "2026-08-06",  # Batalla de Junín
    "2026-08-30",  # Santa Rosa de Lima
    "2026-10-08",  # Combate de Angamos
    "2026-11-01",  # Día de Todos los Santos
    "2026-12-08",  # Inmaculada Concepción
    "2026-12-09",  # Batalla de Ayacucho
    "2026-12-25",  # Navidad
]

# Plazos del Reglamento de la Cámara de Diputados, en días hábiles.
PLAZO_DICTAMEN = 60          # art. 114
PLAZO_DICTAMEN_URGENTE = 15  # art. 116
PLAZO_REMISION = 15          # art. 148
PLAZO_REMISION_URGENTE = 5   # art. 116 y 148
MIN_FIRMAS = 5               # art. 107
MAX_COMISIONES = 2           # art. 113
# Reglamento del Senado.
PLAZO_SENADO_DICTAMEN = 90          # art. 114
PLAZO_SENADO_DICTAMEN_URGENTE = 7   # art. 116

PORTAL = "https://wb2server.congreso.gob.pe/spley-portal/#/{camara}/expediente/2026/{n}"

TIPO_PROPONENTE = {
    "Cámara de Diputados": "Diputados",
    "CÁMARA DE DIPUTADOS - ACTUALIZACIÓN": "Diputados",
    "PODER EJECUTIVO": "Poder Ejecutivo",
    "Poder Judicial": "Poder Judicial",
    "Colegios Profesionales": "Colegios profesionales",
    "Instituciones Públicas Autónomas": "Instituciones autónomas",
    "Gobiernos Locales": "Gobiernos locales",
    "Iniciativas Ciudadanas": "Iniciativas ciudadanas",
    "Senado de la República": "Senado",
}

SITUACION = {
    "PRESENTADO": "Presentada, sin derivar",
    "EN COMISIÓN": "En comisión",
    "CON DICTAMEN": "Con dictamen",
    "EN AGENDA DEL PLENO": "En el Pleno",
    "EN DEBATE - PLENO": "En el Pleno",
    "EN RECONSIDERACIÓN": "En el Pleno",
    "APROBADO": "Aprobada, por enviar o publicar",
    "AUTÓGRAFA": "Aprobada, por enviar o publicar",
    "Expediente de propuesta legislativa remitida al senado de la república": "Enviada al Senado",
    "Publicada en el Diario Oficial El Peruano": "Publicada (norma de la Cámara)",
    "Archivado de Plano": "Archivada de plano",
    "ARCHIVADO": "Archivada",
    "Retirado por su Autor": "Retirada por su autor",
    "RETIRADO": "Retirada por su autor",
}

ROL = {1: "Autor", 2: "Coautor", 3: "Adherente"}

BANCADA_TITULO = re.compile(r"SOLICITUD\W+(?:DEL\s+)?(?:GP|GRUPO PARLAMENTARIO)\s+([A-ZÁÉÍÓÚÑ ]+)")
NOMBRES_BANCADA = {"FUERZA POPULAR": "Fuerza Popular", "PARTIDO DEL BUEN GOBIERNO": "Partido del Buen Gobierno",
                   "JUNTOS POR EL PERÚ": "Juntos por el Perú", "RENOVACIÓN POPULAR": "Renovación Popular",
                   "PARTIDO CÍVICO OBRAS": "Partido Cívico Obras", "AHORA NACIÓN": "Ahora Nación"}


def dias_habiles(desde, hasta, feriados):
    """Días hábiles entre dos fechas ISO, contando desde el día siguiente a `desde` hasta `hasta` inclusive."""
    if not desde or not hasta:
        return None
    a, b = date.fromisoformat(desde), date.fromisoformat(hasta)
    n, d = 0, a
    while d < b:
        d += timedelta(days=1)
        if d.weekday() < 5 and d.isoformat() not in feriados:
            n += 1
    return n


def dias(desde, hasta):
    if not desde or not hasta:
        return None
    return (date.fromisoformat(hasta) - date.fromisoformat(desde)).days


def limpio(texto):
    return re.sub(r"\s+", " ", texto or "").strip()


def leer(carpeta):
    fichas = {}
    for f in sorted(carpeta.glob("*.json")):
        x = json.loads(f.read_text(encoding="utf-8"))
        fichas[f.stem] = x
    return fichas


def eventos(data, corte):
    """Seguimientos ordenados por fecha, sin los posteriores a la fecha de corte."""
    ev = [s for s in data["seguimientos"] if s["fecha"][:10] <= corte]
    return sorted(ev, key=lambda s: s["fecha"])


def primera(ev, *estados):
    for s in ev:
        if s["desEstado"] in estados:
            return s["fecha"][:10]
    return None


def construir_proyectos(fichas, corte, feriados):
    proyectos, congresistas = [], {}
    for num, x in fichas.items():
        data = x["expediente"]["data"]
        g = data["general"]
        ev = eventos(data, corte)
        tipo = TIPO_PROPONENTE.get(g["desProponente"], g["desProponente"])

        comisiones = []
        for s in ev:
            if s["desEstado"] == "EN COMISIÓN" and s["desComisiones"]:
                for c in s["desComisiones"].split(";"):
                    c = c.strip()
                    if c and c not in comisiones:
                        comisiones.append(c)
        comision_dictamen = next((s["desComisiones"] for s in ev if s["desEstado"] == "CON DICTAMEN" and s["desComisiones"]), None)

        f = {
            "comision": primera(ev, "EN COMISIÓN"),
            "dictamen": primera(ev, "CON DICTAMEN"),
            "pleno": primera(ev, "EN AGENDA DEL PLENO", "EN DEBATE - PLENO"),
            "aprobado": primera(ev, "APROBADO"),
            "remitido": primera(ev, "PROPUESTA LEGISLATIVA APROBADA",
                                "Expediente de propuesta legislativa remitida al senado de la república"),
            "publicado": primera(ev, "Publicada en el Diario Oficial El Peruano"),
            "archivado": primera(ev, "Archivado de Plano", "ARCHIVADO"),
            "retirado": primera(ev, "Retirado por su Autor", "RETIRADO"),
        }
        estado = ev[-1]["desEstado"] if ev else "PRESENTADO"
        # El último evento "PROPUESTA LEGISLATIVA APROBADA" (oficio) va junto con la remisión del expediente.
        if estado == "PROPUESTA LEGISLATIVA APROBADA":
            estado = "Expediente de propuesta legislativa remitida al senado de la república"

        etapa = 0
        if f["comision"]: etapa = 1
        if f["dictamen"]: etapa = 2
        if f["pleno"]: etapa = 3
        if f["aprobado"]: etapa = 4
        if f["remitido"] or f["publicado"]: etapa = 5

        bancada = None
        if tipo == "Diputados":
            bancada = g["desGpar"] or None
            if not bancada:
                m = BANCADA_TITULO.search(g["titulo"] or "")
                if m:
                    bancada = NOMBRES_BANCADA.get(m.group(1).strip(), m.group(1).strip().title())

        firmas = []
        for s in data["firmantes"] or []:
            cid = s["congresistaId"]
            firmas.append([cid, s["tipoFirmanteId"]])
            c = congresistas.setdefault(cid, {"id": cid, "nombre": s["nombre"], "bancadas": Counter(), "camara": set()})
            c["bancadas"][s["desGpar"]] += 1
            c["camara"].add("Senado" if tipo == "Senado" else "Diputados")
        autores = [s["nombre"] for s in data["firmantes"] or [] if s["tipoFirmanteId"] == 1]

        urgente = bool(g["urgente"])
        plazo_dict = PLAZO_DICTAMEN_URGENTE if urgente else PLAZO_DICTAMEN
        dh_dictamen = dias_habiles(f["comision"], f["dictamen"], feriados) if f["dictamen"] else None
        pendiente = estado == "EN COMISIÓN"
        dh_pendiente = dias_habiles(f["comision"], corte, feriados) if pendiente and f["comision"] else None
        plazo_rem = PLAZO_REMISION_URGENTE if urgente else PLAZO_REMISION
        dh_remision = dias_habiles(f["aprobado"], f["remitido"], feriados) if f["aprobado"] and f["remitido"] else None

        op = (x.get("opiniones_totales") or {}).get("data") or {}
        titulo = limpio(g["titulo"])
        proyectos.append({
            "num": num,
            "codigo": g["proyectoLey"],
            "url": PORTAL.format(camara="diputados", n=int(num)),
            "fecha": g["fecPresentacion"][:10],
            "titulo": titulo,
            "tipo": tipo,
            "proponente": g["desProponente"],
            "entidad": limpio(g["desEntidad"]) or None,
            "bancada": bancada,
            "actualizacion": bool(g["periodoAnterior"]),
            "urgente": urgente,
            "declarativo": bool(re.search(r"DECLARA\w*\s+DE\s+(INTER[EÉ]S|NECESIDAD)", titulo)),
            "situacion": SITUACION.get(estado, estado),
            "etapa": etapa,
            "comisiones": comisiones,
            "comision_dictamen": comision_dictamen,
            "f_comision": f["comision"], "f_dictamen": f["dictamen"], "f_pleno": f["pleno"],
            "f_aprobado": f["aprobado"], "f_remitido": f["remitido"], "f_publicado": f["publicado"],
            "f_archivado": f["archivado"], "f_retirado": f["retirado"],
            "exonerado_dictamen": bool(f["aprobado"] and not f["dictamen"]),
            "propuesta_senado": g["remitidaProyectoLey"] if f["remitido"] else None,
            "acumulados": [a["proyectoLey"][:5] for a in data.get("acumulados") or []],
            "autores": autores,
            "firmas": firmas,
            "n_firmantes": len(firmas),
            "opiniones": op.get("total") or 0,
            "dh_dictamen": dh_dictamen,
            "dictamen_en_plazo": (dh_dictamen <= plazo_dict) if dh_dictamen is not None else None,
            "dh_en_comision": dh_pendiente,
            "comision_vencida": (dh_pendiente > plazo_dict) if dh_pendiente is not None else None,
            "dh_remision": dh_remision,
            "remision_en_plazo": (dh_remision <= plazo_rem) if dh_remision is not None else None,
        })
    lista = []
    for c in congresistas.values():
        lista.append({"id": c["id"], "nombre": c["nombre"],
                      "bancada": c["bancadas"].most_common(1)[0][0] or None,
                      "camara": "Senado" if c["camara"] == {"Senado"} else "Diputados"})
    lista.sort(key=lambda c: c["nombre"])
    return proyectos, lista


def construir_senado(fichas, proyectos, corte, feriados):
    origen = defaultdict(list)
    for p in proyectos:
        if p["propuesta_senado"]:
            origen[p["propuesta_senado"]].append(p["num"])
    senado = []
    for num, x in fichas.items():
        data = x["expediente"]["data"]
        g = data["general"]
        ev = eventos(data, corte)
        f_recibido = primera(ev, "PRESENTADO") or g["fecPresentacion"][:10]
        f_comision = primera(ev, "EN COMISIÓN")
        f_dictamen = primera(ev, "CON DICTAMEN")
        f_agenda = primera(ev, "EN AGENDA DEL PLENO DEL SENADO", "EN AGENDA DEL PLENO", "Orden del Día", "EN DEBATE - PLENO")
        f_aprobado = primera(ev, "APROBADO")
        f_autografa = primera(ev, "AUTÓGRAFA")
        ley, f_ley = None, None
        for s in ev:
            if s["desEstado"] == "Publicada en el Diario Oficial El Peruano" and "ERRATA" not in (s["detalle"] or "").upper():
                m = re.search(r"LEY\s+N[°º]?\s*(\d{5})", s["detalle"] or "")
                ley, f_ley = (m.group(1) if m else None), s["fecha"][:10]
                break
        comision = next((s["desComisiones"] for s in ev if s["desEstado"] == "EN COMISIÓN" and s["desComisiones"]), None)
        exonerado = any("EXONERACIÓN DE ENVÍO A COMISIÓN" in (s["detalle"] or "").upper() for s in ev)
        estado = ev[-1]["desEstado"] if ev else g["desEstado"]
        if f_ley:
            situacion = "Ley publicada"
        elif f_autografa:
            situacion = "Autógrafa, enviada al Poder Ejecutivo"
        elif f_aprobado:
            situacion = "Aprobada por el Senado"
        elif f_agenda:
            situacion = "En agenda del Pleno del Senado"
        elif f_dictamen:
            situacion = "Con dictamen en el Senado"
        elif f_comision:
            situacion = "En comisión del Senado"
        else:
            situacion = "Recibida, sin derivar"
        urgente = bool(g["urgente"])
        plazo = PLAZO_SENADO_DICTAMEN_URGENTE if urgente else PLAZO_SENADO_DICTAMEN
        dh_dictamen = dias_habiles(f_comision, f_dictamen, feriados) if f_comision and f_dictamen else None
        dh_pendiente = dias_habiles(f_comision, corte, feriados) if f_comision and not f_dictamen and not f_agenda else None
        titulo = limpio(g["titulo"])
        titulo = re.sub(r"^PROPUESTA LEGISLATIVA REMITIDA POR LA CÁMARA DE DIPUTADOS\s*[-–—]\s*", "", titulo)
        titulo = re.sub(r"^PROYECTO DE LEY\s*[-–—]?\s*", "LEY ", titulo)
        codigo = g["proyectoLey"]
        senado.append({
            "num": num,
            "codigo": codigo,
            "url": PORTAL.format(camara="senado", n=int(num)),
            "titulo": titulo,
            "urgente": urgente,
            "origen": sorted(origen.get(codigo, [])),
            "f_recibido": f_recibido, "f_comision": f_comision, "f_dictamen": f_dictamen,
            "f_agenda": f_agenda, "f_aprobado": f_aprobado, "f_autografa": f_autografa,
            "f_ley": f_ley, "ley": ley,
            "comision": comision,
            "exonerado_comision": exonerado,
            "estado_portal": estado,
            "situacion": situacion,
            "dias_en_senado": dias(f_recibido, f_aprobado or corte),
            "dh_dictamen": dh_dictamen,
            "dh_en_comision": dh_pendiente,
            "plazo_dictamen": plazo,
            "dictamen_en_plazo": (dh_dictamen <= plazo) if dh_dictamen is not None else None,
            "comision_vencida": (dh_pendiente > plazo) if dh_pendiente is not None else None,
        })
    faltan = set(origen) - {s["codigo"] for s in senado}
    if faltan:
        print("AVISO: propuestas remitidas sin ficha del Senado:", sorted(faltan), file=sys.stderr)
    senado.sort(key=lambda s: s["num"])
    return senado


def escribir_csv(ruta, filas, columnas):
    with open(ruta, "w", encoding="utf-8-sig", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(columnas)
        for f in filas:
            w.writerow(["; ".join(map(str, f[c])) if isinstance(f.get(c), list) else ("" if f.get(c) is None else f[c]) for c in columnas])


def normalizar(nombre):
    """Nombre sin tildes, en minúsculas y con espacios simples, para comparar."""
    s = unicodedata.normalize("NFD", nombre or "")
    s = "".join(c for c in s if unicodedata.category(c) != "Mn").lower()
    return re.sub(r"\s+", " ", s.replace(",", " , ")).strip()


def aplicar_lista_oficial(congresistas):
    """Toma el nombre y la bancada de cada diputado de la lista oficial de la Cámara.

    Empareja por nombre (sin tildes ni mayúsculas) y, si no hay coincidencia exacta,
    por el nombre más parecido. Informa las diferencias con lo que dicen las fichas.
    """
    if not DIPUTADOS_OFICIAL.exists():
        print("AVISO: no existe data/diputados_oficial.json; la bancada de cada diputado sale de las fichas.")
        return None
    oficial = json.loads(DIPUTADOS_OFICIAL.read_text(encoding="utf-8"))
    por_nombre = {normalizar(d["nombre"]): d for d in oficial["diputados"]}
    usados, aproximados, cambios, sin_par = set(), [], [], []
    diputados = [c for c in congresistas if c["camara"] == "Diputados"]
    pendientes = []
    for c in diputados:
        clave = normalizar(c["nombre"])
        if clave in por_nombre and clave not in usados:
            usados.add(clave); c["_oficial"] = por_nombre[clave]
        else:
            pendientes.append(c)
    for c in pendientes:
        libres = [k for k in por_nombre if k not in usados]
        par = get_close_matches(normalizar(c["nombre"]), libres, n=1, cutoff=0.9)
        if par:
            usados.add(par[0]); c["_oficial"] = por_nombre[par[0]]
            aproximados.append(f"{c['nombre']} = {por_nombre[par[0]]['nombre']}")
        else:
            sin_par.append(c["nombre"])
    for c in diputados:
        d = c.pop("_oficial", None)
        if not d:
            continue
        if d["bancada"] and d["bancada"] != c["bancada"]:
            cambios.append(f"{d['nombre']}: fichas {c['bancada']} / lista oficial {d['bancada']}")
        c.update({"nombre": d["nombre"], "bancada": d["bancada"] or c["bancada"],
                  "circunscripcion": d.get("circunscripcion"), "perfil": d.get("perfil"),
                  "cargo_mesa": d.get("cargo_mesa")})
    faltan = [por_nombre[k]["nombre"] for k in por_nombre if k not in usados]
    print(f"Lista oficial: {len(usados)} de {len(diputados)} diputados de las fichas emparejados "
          f"({len(oficial['diputados'])} en la lista oficial).")
    for titulo, items in (("emparejados por parecido", aproximados), ("bancada distinta a la de las fichas", cambios),
                          ("en las fichas pero no en la lista oficial", sin_par),
                          ("en la lista oficial sin proposiciones firmadas", faltan)):
        if items:
            print(f"  {titulo}: " + "; ".join(items))
    congresistas.sort(key=lambda c: normalizar(c["nombre"]))
    mesa = [f"{d['cargo_mesa']}: {d['nombre']}" for d in oficial["diputados"] if d.get("cargo_mesa")]
    print(f"  Mesa Directiva: {'; '.join(mesa) or 'sin datos'}")
    return {"fuente": oficial["fuente"], "consultado": oficial["consultado"], "total": len(oficial["diputados"]),
            "mesa_directiva": oficial.get("mesa_directiva")}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--corte", default=PERIODO["fin"], help="fecha de corte (AAAA-MM-DD); por defecto, el cierre de la legislatura")
    args = ap.parse_args()
    corte = args.corte
    feriados = set(FERIADOS)

    fichas = leer(FICHAS)
    proyectos, congresistas = construir_proyectos(fichas, corte, feriados)
    lista_oficial = aplicar_lista_oficial(congresistas)
    proyectos = [p for p in proyectos if p["fecha"] <= corte]
    senado = construir_senado(leer(FICHAS_SENADO), proyectos, corte, feriados)

    descargas = [datetime.fromisoformat(x["descargado"]) for x in fichas.values() if x.get("descargado")]
    meta = {
        "periodo": PERIODO,
        "corte": corte,
        "descargado": max(descargas).date().isoformat() if descargas else None,
        "generado": datetime.now().isoformat(timespec="seconds"),
        # Los que caen dentro de la legislatura, para mostrarlos en la metodología.
        "feriados": [f for f in FERIADOS if PERIODO["inicio"] <= f <= PERIODO["fin"]],
        "plazos": {"dictamen": PLAZO_DICTAMEN, "dictamen_urgente": PLAZO_DICTAMEN_URGENTE,
                   "remision": PLAZO_REMISION, "remision_urgente": PLAZO_REMISION_URGENTE,
                   "min_firmas": MIN_FIRMAS, "max_comisiones": MAX_COMISIONES,
                   "senado_dictamen": PLAZO_SENADO_DICTAMEN, "senado_dictamen_urgente": PLAZO_SENADO_DICTAMEN_URGENTE},
        "fuente": "https://wb2server.congreso.gob.pe/spley-portal/",
        "diputados_oficial": lista_oficial,
    }
    datos = {"meta": meta, "proyectos": proyectos, "congresistas": congresistas, "senado": senado}

    SALIDA.mkdir(parents=True, exist_ok=True)
    texto = json.dumps(datos, ensure_ascii=False, separators=(",", ":"))
    (SALIDA / "datos.js").write_text("window.DATOS = " + texto + ";\n", encoding="utf-8")

    escribir_csv(SALIDA / "proposiciones.csv", proyectos,
                 ["codigo", "fecha", "titulo", "tipo", "proponente", "entidad", "bancada", "actualizacion", "urgente",
                  "situacion", "comisiones", "comision_dictamen", "f_comision", "f_dictamen", "f_pleno", "f_aprobado",
                  "f_remitido", "f_publicado", "f_archivado", "f_retirado", "propuesta_senado", "autores", "n_firmantes",
                  "opiniones", "dh_dictamen", "dh_en_comision", "dh_remision", "url"])
    por_id = {c["id"]: c for c in congresistas}
    filas = [{"codigo": p["codigo"], "congresista": por_id[cid]["nombre"], "bancada": por_id[cid]["bancada"],
              "camara": por_id[cid]["camara"], "rol": ROL.get(rol, rol)}
             for p in proyectos for cid, rol in p["firmas"]]
    escribir_csv(SALIDA / "firmantes.csv", filas, ["codigo", "congresista", "bancada", "camara", "rol"])
    escribir_csv(SALIDA / "senado.csv", senado,
                 ["codigo", "titulo", "urgente", "origen", "situacion", "comision", "exonerado_comision", "f_recibido",
                  "f_comision", "f_dictamen", "f_agenda", "f_aprobado", "f_autografa", "f_ley", "ley", "dias_en_senado", "url"])

    kb = (SALIDA / "datos.js").stat().st_size / 1024
    print(f"{len(proyectos)} proyectos, {len(congresistas)} congresistas, {len(senado)} propuestas en el Senado "
          f"-> {SALIDA} (datos.js {kb:.0f} KB)")


if __name__ == "__main__":
    main()
