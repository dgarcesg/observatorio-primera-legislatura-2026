/* Dashboard de la función legislativa de la Cámara de Diputados del Perú.
   Lee window.DATOS (generado por scripts/construir_datos.py), aplica los filtros
   y redibuja cada sección. */
(function () {
  "use strict";
  const D = window.DATOS, M = D.meta;
  const fmt = G.fmt, pct = G.pct;

  /* ---------- Utilidades de fechas y texto ---------- */
  const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "set", "oct", "nov", "dic"];
  const MESES_L = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "setiembre", "octubre", "noviembre", "diciembre"];
  const parse = d3.timeParse("%Y-%m-%d");
  const iso = d3.timeFormat("%Y-%m-%d");
  const corta = (d) => `${d.getDate()} ${MESES[d.getMonth()]}`;
  const diaSemana = (d) => ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"][d.getDay()];
  const larga = (s) => { const d = parse(s); return `${d.getDate()} de ${MESES_L[d.getMonth()]} de ${d.getFullYear()}`; };
  const tablaFecha = (s) => (s ? corta(parse(s)) : "—");
  const dias = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
  const med = (arr) => (arr.length ? d3.median(arr) : null);
  const entero = (v) => (v == null ? "—" : fmt(Math.round(v)));
  const sinTildes = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const plural = (n, uno, varios) => (n === 1 ? uno : varios);
  const lista = (xs) => (xs.length <= 1 ? xs.join("") : xs.slice(0, -1).join(", ") + " y " + xs[xs.length - 1]);
  const nombreNatural = (n) => { const [a, b] = n.split(", "); return b ? `${b} ${a}` : n; };
  const sigla = (n) => n === "Multipartidario" ? "Multi" :
    n.split(/\s+/).filter((w) => !["del", "de", "por", "el", "la", "y"].includes(w.toLowerCase())).map((w) => w[0].toUpperCase()).join("");

  /* ---------- Preparación de datos ---------- */
  const congresistas = new Map(D.congresistas.map((c) => [c.id, c]));
  const diputados = D.congresistas.filter((c) => c.camara === "Diputados");
  const senadoPorCodigo = new Map(D.senado.map((s) => [s.codigo, s]));
  for (const p of D.proyectos) {
    p.comisionPrincipal = p.comisiones[0] || null;
    p.prop = p.propuesta_senado ? senadoPorCodigo.get(p.propuesta_senado) || null : null;
    p.grupo = p.actualizacion ? "act" : p.tipo === "Diputados" ? "dip" : p.tipo === "Poder Ejecutivo" ? "eje" : "otros";
    p.buscar = sinTildes([p.num, p.codigo, p.titulo, p.autores.join(" "), p.bancada || "", p.entidad || "", p.tipo].join(" "));
  }
  const TIPOS = ["Diputados", "Poder Ejecutivo", "Poder Judicial", "Instituciones autónomas", "Colegios profesionales",
    "Gobiernos locales", "Iniciativas ciudadanas", "Senado"].filter((t) => D.proyectos.some((p) => p.tipo === t));
  const BANCADAS = d3.groups(diputados, (c) => c.bancada).map(([nombre, cs]) => ({ nombre, diputados: cs.length }))
    .sort((a, b) => b.diputados - a.diputados);
  if (D.proyectos.some((p) => p.bancada === "Multipartidario")) BANCADAS.push({ nombre: "Multipartidario", diputados: 0 });
  const conteoComision = d3.rollup(D.proyectos.flatMap((p) => p.comisiones), (v) => v.length, (c) => c);
  const COMISIONES = [...conteoComision.keys()].sort((a, b) => conteoComision.get(b) - conteoComision.get(a));
  const SITUACIONES = ["Presentada, sin derivar", "En comisión", "Con dictamen", "En el Pleno", "Aprobada, por enviar o publicar", "Enviada al Senado",
    "Publicada (norma de la Cámara)", "Archivada de plano", "Archivada", "Retirada por su autor"];
  const LEYES_TOTAL = D.senado.filter((s) => s.ley);

  /* ---------- Estado de los filtros (se guarda en la URL) ---------- */
  const VACIO = { origen: "todos", tipo: "", bancada: "", comision: "", desde: "", hasta: "" };
  const estado = { ...VACIO };
  const validos = { origen: ["todos", "nuevos", "actualizaciones"], tipo: TIPOS, bancada: BANCADAS.map((b) => b.nombre), comision: COMISIONES };
  function leerURL() {
    const q = new URLSearchParams(location.search);
    for (const k of Object.keys(estado)) {
      const v = q.get(k);
      if (v == null) continue;
      if (validos[k] ? validos[k].includes(v) : /^2026-\d\d-\d\d$/.test(v)) estado[k] = v;
    }
  }
  function escribirURL() {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(estado)) if (v && v !== VACIO[k]) q.set(k, v);
    const s = q.toString();
    try { history.replaceState(null, "", (s ? "?" + s : location.pathname) + location.hash); } catch (e) { /* file:// */ }
  }
  const hayFiltros = () => Object.keys(VACIO).some((k) => estado[k] !== VACIO[k]);
  function pasa(p, e) {
    if (e.origen === "nuevos" && p.actualizacion) return false;
    if (e.origen === "actualizaciones" && !p.actualizacion) return false;
    if (e.tipo && p.tipo !== e.tipo) return false;
    if (e.bancada && p.bancada !== e.bancada) return false;
    if (e.comision && !p.comisiones.includes(e.comision)) return false;
    if (e.desde && p.fecha < e.desde) return false;
    if (e.hasta && p.fecha > e.hasta) return false;
    return true;
  }
  const filtrar = (sin) => D.proyectos.filter((p) => pasa(p, sin ? { ...estado, [sin]: "" } : estado));
  function alternar(k, v) { estado[k] = estado[k] === v ? "" : v; sincronizar(); actualizar(); }

  /* ---------- Controles ---------- */
  const $ = (s) => document.querySelector(s);
  const opciones = (sel, valores, nombre = (v) => v) => valores.forEach((v) => sel.appendChild(new Option(nombre(v), v)));
  opciones($("#f-tipo"), TIPOS);
  opciones($("#f-bancada"), BANCADAS.map((b) => b.nombre));
  opciones($("#f-comision"), [...COMISIONES].sort((a, b) => a.localeCompare(b, "es")));
  opciones($("#buscar-situacion"), SITUACIONES);
  $("#f-desde").min = $("#f-hasta").min = M.periodo.inicio;
  $("#f-desde").max = $("#f-hasta").max = M.corte;

  function sincronizar() {
    document.querySelectorAll('input[name="origen"]').forEach((r) => { r.checked = r.value === estado.origen; });
    $("#f-tipo").value = estado.tipo;
    $("#f-bancada").value = estado.bancada;
    $("#f-comision").value = estado.comision;
    if (document.activeElement !== $("#f-desde")) $("#f-desde").value = estado.desde;
    if (document.activeElement !== $("#f-hasta")) $("#f-hasta").value = estado.hasta;
    $("#f-limpiar").disabled = !hayFiltros();
  }
  document.querySelectorAll('input[name="origen"]').forEach((r) => r.addEventListener("change", () => { estado.origen = r.value; sincronizar(); actualizar(); }));
  [["#f-tipo", "tipo"], ["#f-bancada", "bancada"], ["#f-comision", "comision"]].forEach(([s, k]) =>
    $(s).addEventListener("change", (e) => { estado[k] = e.target.value; sincronizar(); actualizar(); }));
  [["#f-desde", "desde"], ["#f-hasta", "hasta"]].forEach(([s, k]) => {
    const el = $(s);
    el.addEventListener("change", () => {
      if (el.value === "" || (el.validity.valid && /^2026-/.test(el.value))) { estado[k] = el.value; sincronizar(); actualizar(); }
    });
    el.addEventListener("blur", () => { el.value = estado[k]; });
  });
  $("#f-limpiar").addEventListener("click", () => { Object.assign(estado, VACIO); sincronizar(); actualizar(); });

  /* ---------- Escribir cifras en la página ---------- */
  function pon(K) {
    document.querySelectorAll("[data-k]").forEach((el) => { if (el.dataset.k in K) el.textContent = K[el.dataset.k]; });
  }
  function estadoFiltros(F) {
    const el = $("#filtros-estado");
    el.replaceChildren();
    const b = document.createElement("strong");
    b.textContent = fmt(F.length);
    el.append("Mostrando ", b, ` de ${fmt(D.proyectos.length)} proposiciones`);
    const partes = [];
    if (estado.origen !== "todos") partes.push(estado.origen === "nuevos" ? "solo nuevas" : "solo actualizaciones");
    if (estado.tipo) partes.push(`proponente: ${estado.tipo}`);
    if (estado.bancada) partes.push(`bancada: ${estado.bancada}`);
    if (estado.comision) partes.push(`comisión: ${estado.comision}`);
    if (estado.desde || estado.hasta) partes.push(`presentadas ${estado.desde ? "desde el " + tablaFecha(estado.desde) : ""}${estado.desde && estado.hasta ? " " : ""}${estado.hasta ? "hasta el " + tablaFecha(estado.hasta) : ""}`);
    if (partes.length) el.append(" · " + partes.join(" · "));
  }

  /* ---------- Cálculos comunes ---------- */
  function resumenDe(F) {
    const remitidos = F.filter((p) => p.f_remitido);
    const props = [...new Set(remitidos.map((p) => p.propuesta_senado))].map((c) => senadoPorCodigo.get(c)).filter(Boolean);
    return {
      remitidos,
      props,
      leyes: props.filter((s) => s.ley),
      autografas: props.filter((s) => !s.ley && s.f_autografa),
      aprobados: F.filter((p) => p.f_aprobado),
      normas: F.filter((p) => p.f_publicado),
      pendientes: F.filter((p) => p.f_aprobado && !p.f_remitido && !p.f_publicado),
      dictamen: F.filter((p) => p.f_dictamen),
      derivados: F.filter((p) => p.f_comision),
    };
  }

  /* ---------- 1. Resumen ---------- */
  function seccionResumen(F, K) {
    const R = resumenDe(F);
    const nuevos = F.filter((p) => !p.actualizacion).length;
    K.presentados = fmt(F.length);
    K.nuevos = fmt(nuevos);
    K.actualizaciones = fmt(F.length - nuevos);
    K.dictamen = fmt(R.dictamen.length);
    K.pctDictamen = pct(R.dictamen.length / R.derivados.length);
    K.aprobados = fmt(R.aprobados.length);
    const partesAprob = [`${fmt(R.remitidos.length)} enviadas al Senado`];
    if (R.normas.length) partesAprob.push(`${R.normas.length} ${plural(R.normas.length, "norma interna de la Cámara", "normas internas de la Cámara")}`);
    if (R.pendientes.length) partesAprob.push(`${R.pendientes.length} por enviar o publicar`);
    K.aprobadosDetalle = "de ellas, " + (partesAprob.length > 1 ? partesAprob.slice(0, -1).join(", ") + " y " + partesAprob.at(-1) : partesAprob[0]);
    K.propuestas = fmt(R.props.length);
    K.remitidos = fmt(R.remitidos.length);
    K.leyes = fmt(R.leyes.length);
    K.leyesDetalle = R.autografas.length
      ? `y ${R.autografas.length} más ${plural(R.autografas.length, "aprobada", "aprobadas")} por el Senado, por promulgar`
      : "aprobadas por el Senado y publicadas";
    K.medianaSenado = K.medianaSenado2 = entero(med(R.remitidos.map((p) => dias(p.fecha, p.f_remitido))));

    const sinAnio = (f) => larga(f).replace(/ de \d{4}$/, "");
    const completa = M.corte >= M.periodo.fin;
    const intro = hayFiltros()
      ? "Con los filtros elegidos, se presentaron"
      : `Entre el ${sinAnio(M.periodo.inicio)} y el ${larga(M.corte)}, ${completa ? "periodo que comprende la Primera Legislatura Ordinaria 2026" : "dentro de la Primera Legislatura Ordinaria 2026"}, se presentaron`;
    const n = F.length, nd = R.dictamen.length, na = R.aprobados.length, ns = R.props.length, nr = R.remitidos.length, nl = R.leyes.length;
    let t = `${intro} ${fmt(n)} ${plural(n, "proposición legislativa", "proposiciones legislativas")} ante la Cámara de Diputados.`;
    if (n) {
      t += ` De ${plural(n, "esta", "estas")}, ${fmt(nd)} ${plural(nd, "obtuvo", "obtuvieron")} dictamen en comisión, ` +
        `${fmt(na)} ${plural(na, "fue aprobada", "fueron aprobadas")} por el Pleno de la Cámara de Diputados, y ` +
        (ns
          ? `${fmt(ns)} ${plural(ns, "propuesta", "propuestas")} (que ${plural(nr, "reúne", "reúnen")} ${fmt(nr)} ${plural(nr, "proposición", "proposiciones")}) ${plural(ns, "fue enviada", "fueron enviadas")} a la Cámara de Senadores.`
          : "ninguna fue enviada a la Cámara de Senadores.");
      if (ns) t += nl
        ? ` De este total, ${fmt(nl)} se ${plural(nl, "convirtió en ley publicada", "convirtieron en leyes publicadas")} en el Diario Oficial El Peruano.`
        : " De este total, ninguna se había convertido en ley a la fecha de corte.";
    }
    $("#resumen-texto").textContent = t;
  }

  /* ---------- 2. Recorrido ---------- */
  function seccionRecorrido(F, K) {
    const R = resumenDe(F);
    const n = (k) => F.filter((p) => p.etapa >= k).length;
    const aprobSen = R.props.filter((s) => s.f_aprobado);
    const pAprobSen = F.filter((p) => p.prop && p.prop.f_aprobado).length;
    const pLey = F.filter((p) => p.prop && p.prop.ley).length;
    const total = F.length || 1;
    const etapa = (etiqueta, valor, extra = {}) => ({
      etiqueta, valor, clave: etiqueta,
      nota: extra.nota ?? (valor && etiqueta !== "Presentadas" ? pct(valor / total) : null),
      tip: [["Proposiciones", fmt(valor)], ["De las presentadas", pct(valor / total)]].concat(extra.tip || []),
      ...extra.mas,
    });
    const datos = [
      etapa("Presentadas", F.length, { mas: { tramo: "En la Cámara de Diputados" } }),
      etapa("Derivadas a comisión", n(1)),
      etapa("Con dictamen o exoneradas", n(2)),
      etapa("Llegaron al Pleno", n(3)),
      etapa("Aprobadas por el Pleno", n(4)),
      etapa("Enviadas al Senado", R.remitidos.length, { nota: `${fmt(R.props.length)} ${plural(R.props.length, "propuesta", "propuestas")}`, tip: [["Propuestas", fmt(R.props.length)]] }),
      etapa("Aprobadas por el Senado", pAprobSen, { nota: `${fmt(aprobSen.length)} ${plural(aprobSen.length, "propuesta", "propuestas")}`, tip: [["Propuestas", fmt(aprobSen.length)]], mas: { tramo: "En el Senado", color: "var(--marca-2)" } }),
      etapa("Publicadas como ley", pLey, { nota: `${fmt(R.leyes.length)} ${plural(R.leyes.length, "ley", "leyes")}`, tip: [["Leyes", fmt(R.leyes.length)]], mas: { color: "var(--marca-2)" } }),
    ];
    G.barrasH($("#g-embudo"), datos, { aria: "Proposiciones que llegaron a cada etapa del proceso legislativo", anchoEtiqueta: 220 });
    const exo = F.filter((p) => p.exonerado_dictamen).length;
    const partes = [];
    if (exo) partes.push(`${fmt(exo)} ${plural(exo, "proposición llegó", "proposiciones llegaron")} al Pleno exonerada${exo === 1 ? "" : "s"} de dictamen.`);
    if (R.normas.length) partes.push(`${R.normas.length} de las aprobadas ${plural(R.normas.length, "es una norma interna", "son normas internas")} de la Cámara, que se ${plural(R.normas.length, "publicó", "publicaron")} en El Peruano sin pasar por el Senado.`);
    if (R.pendientes.length) {
      const internas = R.pendientes.filter((p) => /RESOLUCIÓN LEGISLATIVA DE LA CÁMARA/.test(p.titulo)).length;
      const fechas = [...new Set(R.pendientes.map((p) => p.f_aprobado))].sort();
      const cuando = fechas.length === 1 ? `el ${larga(fechas[0]).replace(/ de \d{4}$/, "")}` : `entre el ${corta(parse(fechas[0]))} y el ${corta(parse(fechas.at(-1)))}`;
      partes.push(R.pendientes.length === 1
        ? `Otra${internas ? ", también norma interna de la Cámara," : ""} se aprobó ${cuando} y a la fecha de corte aún no se había ${internas ? "publicado" : "enviado al Senado"}.`
        : `Otras ${R.pendientes.length} se aprobaron ${cuando} y a la fecha de corte aún no se habían enviado al Senado ni publicado.`);
    }
    K.notaEmbudo = partes.join(" ") || "";

    const porSit = d3.rollup(F, (v) => v.length, (p) => p.situacion);
    const tramoDe = { "Presentada, sin derivar": "En trámite en la Cámara", "Enviada al Senado": "Concluido en la Cámara", "Archivada de plano": "Archivadas o retiradas" };
    G.barrasH($("#g-situacion"), SITUACIONES.filter((s) => porSit.get(s)).map((s) => ({
      etiqueta: s, valor: porSit.get(s), clave: s, tramo: tramoDe[s],
      tip: [["Proposiciones", fmt(porSit.get(s))], ["Del total", pct(porSit.get(s) / total)], ["Clic", "ver en el buscador"]],
    })), {
      aria: "Situación actual de las proposiciones", anchoEtiqueta: 220,
      onClick: (d) => { $("#buscar-situacion").value = d.clave; buscador.pagina = 0; dibujarBuscador(); $("#buscador").scrollIntoView(); },
    });

    K.tComision = entero(med(F.filter((p) => p.f_comision).map((p) => dias(p.fecha, p.f_comision))));
    K.tDictamen = entero(med(F.filter((p) => p.f_comision && p.f_dictamen).map((p) => dias(p.f_comision, p.f_dictamen))));
    K.tAprobado = entero(med(F.filter((p) => p.f_dictamen && p.f_aprobado).map((p) => dias(p.f_dictamen, p.f_aprobado))));
    K.tRemitido = entero(med(F.filter((p) => p.f_aprobado && p.f_remitido).map((p) => dias(p.f_aprobado, p.f_remitido))));
  }

  /* ---------- 3. Ritmo ---------- */
  const SEMANAS = d3.timeMonday.range(parse(M.periodo.inicio), d3.timeDay.offset(parse(M.corte), 1));
  const semanaDe = (s) => iso(d3.timeMonday.floor(parse(s)));
  const columnasSemana = () => SEMANAS.map((l) => ({
    clave: iso(l), etiqueta: corta(l), valores: {},
    titulo: `Semana del ${corta(l)} al ${corta(d3.min([d3.timeDay.offset(l, 4), parse(M.corte)]))}`,
  }));
  const SERIES_PRES = [
    { clave: "dip", nombre: "Nuevas de diputados", color: G.serie(0) },
    { clave: "eje", nombre: "Nuevas del Poder Ejecutivo", color: G.serie(1) },
    { clave: "otros", nombre: "Nuevas de otras entidades", color: G.serie(2) },
    { clave: "act", nombre: "Actualizaciones", color: G.serie(3) },
  ];
  const SERIES_HITOS = [
    { clave: "dictamen", nombre: "Con dictamen", campo: "f_dictamen", color: G.serie(0) },
    { clave: "aprobado", nombre: "Aprobadas por el Pleno", campo: "f_aprobado", color: G.serie(1) },
    { clave: "remitido", nombre: "Enviadas al Senado", campo: "f_remitido", color: G.serie(2) },
  ];
  function seccionRitmo(F, K) {
    const cols = columnasSemana();
    const porClave = new Map(cols.map((c) => [c.clave, c]));
    for (const p of F) {
      const c = porClave.get(semanaDe(p.fecha));
      if (c) c.valores[p.grupo] = (c.valores[p.grupo] || 0) + 1;
    }
    G.leyenda($("#ley-presentados"), SERIES_PRES);
    G.barrasV($("#g-presentados"), cols, SERIES_PRES, { alto: 280, aria: "Proposiciones presentadas por semana, por origen" });
    const tot = (c) => d3.sum(Object.values(c.valores));
    const pico = d3.greatest(cols, tot);
    K.notaRitmo = pico && tot(pico)
      ? `La semana con más proposiciones fue la del ${pico.titulo.replace("Semana del ", "")}: ${fmt(tot(pico))} proposiciones` +
        (pico.valores.act ? `, ${fmt(pico.valores.act)} de ellas actualizaciones.` : ".")
      : "";
    const ultimo = parse(M.corte);
    if (ultimo.getDay() >= 1 && ultimo.getDay() <= 4)
      K.notaRitmo += ` La última semana solo llega hasta el ${diaSemana(ultimo)} ${corta(ultimo)}, ${M.corte >= M.periodo.fin ? "día de cierre de la legislatura" : "fecha de corte"}.`;

    const cols2 = columnasSemana();
    const porClave2 = new Map(cols2.map((c) => [c.clave, c]));
    for (const p of F) for (const s of SERIES_HITOS) {
      if (!p[s.campo]) continue;
      const c = porClave2.get(semanaDe(p[s.campo]));
      if (c) c.valores[s.clave] = (c.valores[s.clave] || 0) + 1;
    }
    G.leyenda($("#ley-hitos"), SERIES_HITOS, "linea");
    G.lineas($("#g-hitos"), cols2, SERIES_HITOS, { alto: 240, aria: "Dictámenes, aprobaciones en el Pleno y envíos al Senado por semana" });
  }

  /* ---------- 4. Proponentes ---------- */
  function avance(ps) {
    const props = new Set(ps.filter((p) => p.prop && p.prop.ley).map((p) => p.prop.codigo));
    const env = ps.filter((p) => p.f_remitido).length;
    return {
      presentados: ps.length,
      nuevos: ps.filter((p) => !p.actualizacion).length,
      actualizaciones: ps.filter((p) => p.actualizacion).length,
      dictamen: ps.filter((p) => p.f_dictamen).length,
      aprobados: ps.filter((p) => p.f_aprobado).length,
      enviados: env,
      pctEnviados: ps.length ? env / ps.length : null,
      leyes: props.size,
    };
  }
  function celdaBarra(valor, max) {
    const s = document.createElement("span");
    const b = document.createElement("span");
    b.className = "barra-celda";
    b.style.width = `${Math.max(2, (valor / max) * 70)}px`;
    s.append(b, fmt(valor));
    return s;
  }
  function seccionProponentes(F, K) {
    const base = filtrar("tipo");
    const filas = TIPOS.map((t) => ({ tipo: t, ...avance(base.filter((p) => p.tipo === t)) })).filter((r) => r.presentados);
    const max = d3.max(filas, (r) => r.presentados) || 1;
    G.tabla($("#t-proponentes"), [
      { clave: "tipo", titulo: "Proponente" },
      { clave: "presentados", titulo: "Presentadas", num: true, celda: (r) => celdaBarra(r.presentados, max) },
      { clave: "nuevos", titulo: "Nuevas", num: true },
      { clave: "actualizaciones", titulo: "Actualizaciones", num: true },
      { clave: "dictamen", titulo: "Con dictamen", num: true },
      { clave: "aprobados", titulo: "Aprobadas por el Pleno", num: true },
      { clave: "enviados", titulo: "Enviadas al Senado", num: true },
      { clave: "pctEnviados", titulo: "% enviadas", num: true, celda: (r) => pct(r.pctEnviados) },
      { clave: "leyes", titulo: "Leyes", num: true },
    ], filas, {
      orden: { clave: "presentados", dir: "desc" }, titulo: "Proposiciones por proponente",
      onFila: (r) => alternar("tipo", r.tipo), activa: (r) => r.tipo === estado.tipo,
    });

    const E = D.proyectos.filter((p) => p.tipo === "Poder Ejecutivo");
    const act = E.filter((p) => p.actualizacion), nue = E.filter((p) => !p.actualizacion);
    const archAct = act.filter((p) => p.situacion === "Archivada de plano").length;
    const leyesE = new Set(E.filter((p) => p.prop && p.prop.ley).map((p) => p.prop.codigo));
    const urg = LEYES_TOTAL.filter((s) => leyesE.has(s.codigo) && s.urgente).length;
    K.notaEjecutivo = `En todo el periodo, el Poder Ejecutivo presentó ${fmt(E.length)} proposiciones, pero ${fmt(act.length)} son actualizaciones ` +
      `de proposiciones del periodo 2021-2026 que volvió a presentar${archAct ? `, y ${fmt(archAct)} de ellas se archivaron de plano` : ""}. ` +
      `De sus ${fmt(nue.length)} proposiciones nuevas, ${fmt(nue.filter((p) => p.f_remitido).length)} llegaron al Senado. ` +
      `Aun así, participa en ${leyesE.size} de las ${LEYES_TOTAL.length} leyes publicadas` +
      (urg ? `, ${urg} de ellas tramitadas como urgentes.` : ".");
  }

  /* ---------- 5. Bancadas ---------- */
  function seccionBancadas(F, K) {
    const base = filtrar("bancada");
    const filas = BANCADAS.map((b) => {
      const a = avance(base.filter((p) => p.bancada === b.nombre));
      return { bancada: b.nombre, diputados: b.diputados || null, ...a, porDiputado: b.diputados ? a.presentados / b.diputados : null };
    }).filter((r) => r.presentados || r.diputados);
    const sel = estado.bancada || null;
    G.barrasH($("#g-bancada-por-dip"), filas.filter((r) => r.diputados).sort((a, b) => b.porDiputado - a.porDiputado).map((r) => ({
      etiqueta: r.bancada, valor: r.porDiputado, clave: r.bancada, texto: d3.format(".1f")(r.porDiputado),
      nota: `${fmt(r.presentados)} entre ${r.diputados}`,
      tip: [["Proposiciones", fmt(r.presentados)], ["Diputados", fmt(r.diputados)], ["Por diputado", d3.format(".1f")(r.porDiputado)]],
    })), { aria: "Proposiciones presentadas por diputado, por bancada", onClick: (d) => alternar("bancada", d.clave), seleccion: sel, anchoEtiqueta: 190 });
    G.barrasH($("#g-bancada-senado"), filas.slice().sort((a, b) => b.enviados - a.enviados).map((r) => ({
      etiqueta: r.bancada, valor: r.enviados, clave: r.bancada, nota: r.presentados ? `${pct(r.pctEnviados)} de sus proposiciones` : null,
      tip: [["Enviadas al Senado", fmt(r.enviados)], ["Proposiciones presentadas", fmt(r.presentados)], ["% enviadas", pct(r.pctEnviados)]],
    })), { aria: "Proposiciones enviadas al Senado por bancada", onClick: (d) => alternar("bancada", d.clave), seleccion: sel, anchoEtiqueta: 190 });

    G.tabla($("#t-bancadas"), [
      { clave: "bancada", titulo: "Bancada" },
      { clave: "diputados", titulo: "Diputados", num: true },
      { clave: "presentados", titulo: "Proposiciones", num: true },
      { clave: "porDiputado", titulo: "Por diputado", num: true, celda: (r) => (r.porDiputado == null ? "—" : d3.format(".1f")(r.porDiputado)) },
      { clave: "actualizaciones", titulo: "De ellas, actualizaciones", num: true },
      { clave: "dictamen", titulo: "Con dictamen", num: true },
      { clave: "aprobados", titulo: "Aprobadas por el Pleno", num: true },
      { clave: "enviados", titulo: "Enviadas al Senado", num: true },
      { clave: "pctEnviados", titulo: "% enviadas", num: true, celda: (r) => pct(r.pctEnviados) },
      { clave: "leyes", titulo: "Leyes", num: true },
    ], filas, {
      orden: { clave: "diputados", dir: "desc" }, titulo: "Proposiciones por bancada",
      onFila: (r) => alternar("bancada", r.bancada), activa: (r) => r.bancada === estado.bancada,
    });

    // Firmas entre bancadas
    const cols = BANCADAS.filter((b) => b.diputados);
    const matriz = new Map();
    let multi = 0, cruzados = 0, multipart = 0, soloCo = 0, soloAd = 0, ambos = 0, autorOtra = 0;
    for (const p of base) {
      if (!p.bancada || p.firmas.length === 0) continue;
      const fs = p.firmas.map(([id, rol]) => ({ c: congresistas.get(id), rol })).filter((f) => f.c && f.c.camara === "Diputados");
      const bs = new Set(fs.map((f) => f.c.bancada));
      for (const b of bs) matriz.set(p.bancada + "|" + b, (matriz.get(p.bancada + "|" + b) || 0) + 1);
      if (p.bancada === "Multipartidario") { multipart++; continue; }
      if (p.firmas.length > 1) {
        multi++;
        const roles = new Set(fs.filter((f) => f.c.bancada !== p.bancada).map((f) => f.rol));
        if (roles.size) {
          cruzados++;
          if (roles.has(1)) autorOtra++;
          if (roles.has(2) && roles.has(3)) ambos++;
          else if (roles.has(2)) soloCo++;
          else if (roles.has(3)) soloAd++;
        }
      }
    }
    const filasMapa = BANCADAS.filter((b) => b.diputados && base.some((p) => p.bancada === b.nombre && p.firmas.length));
    G.calor($("#g-cofirmas"),
      filasMapa.map((b) => ({ clave: b.nombre, etiqueta: b.nombre, nombre: b.nombre })),
      cols.map((b) => ({ clave: b.nombre, etiqueta: sigla(b.nombre), nombre: b.nombre })),
      (f, c) => matriz.get(f.clave + "|" + c.clave) || 0,
      { diagonal: (f, c) => f.clave === c.clave, aria: "Proposiciones de cada bancada con firmas de diputados de otras bancadas", nombreValor: "Proposiciones con esa firma" });
    const tipos = [];
    if (soloCo) tipos.push(`en ${fmt(soloCo)} firma como coautor`);
    if (soloAd) tipos.push(soloCo ? `en ${fmt(soloAd)} como adherente` : `en ${fmt(soloAd)} firma como adherente`);
    if (ambos) tipos.push(`en ${fmt(ambos)} hay firmas de ambos tipos`);
    K.notaCofirmas = multi
      ? `${fmt(cruzados)} de ${fmt(multi)} proposiciones de bancada con más de un firmante (${pct(cruzados / multi)}) ` +
        `${plural(cruzados, "lleva", "llevan")} al menos una firma de un diputado de otra bancada` + (tipos.length ? `: ${lista(tipos)}.` : ".") +
        (autorOtra
          ? ` En ${fmt(autorOtra)}, el autor principal pertenece a una bancada distinta de la que presenta la proposición.`
          : " Ningún autor principal pertenece a una bancada distinta de la que presenta la proposición.") +
        " La bancada de cada diputado es la que figura en la lista oficial de la Cámara de Diputados." +
        (multipart ? ` Además, ${fmt(multipart)} ${plural(multipart, "proposición se presentó como multipartidaria y no se incluye", "proposiciones se presentaron como multipartidarias y no se incluyen")} en el gráfico.` : "") +
        ` Siglas: ${cols.map((b) => `${sigla(b.nombre)} = ${b.nombre}`).join(", ")}.`
      : "";
  }

  /* ---------- 6. Diputados ---------- */
  function seccionDiputados(F, K) {
    const filas = new Map(diputados.map((c) => [c.id, {
      id: c.id, nombre: c.nombre, bancada: c.bancada, perfil: c.perfil, cargo: c.cargo_mesa, autor: 0, coautor: 0, adherente: 0, dictamen: 0, aprobados: 0, enviados: 0,
    }]));
    for (const p of F) for (const [id, rol] of p.firmas) {
      const r = filas.get(id);
      if (!r) continue;
      if (rol === 1) {
        r.autor++;
        if (p.f_dictamen) r.dictamen++;
        if (p.f_aprobado) r.aprobados++;
        if (p.f_remitido) r.enviados++;
      } else if (rol === 2) r.coautor++;
      else if (rol === 3) r.adherente++;
    }
    let todos = [...filas.values()];
    if (estado.bancada) todos = todos.filter((r) => r.bancada === estado.bancada);

    const q = sinTildes($("#buscar-diputado").value.trim());
    const visibles = q ? todos.filter((r) => sinTildes(r.nombre + " " + r.bancada).includes(q)) : todos;
    G.tabla($("#t-diputados"), [
      { clave: "nombre", titulo: "Diputado", celda: (d) => {
        const caja = document.createElement("span");
        caja.append(d.perfil ? G.enlace(d.nombre, d.perfil) : d.nombre);
        if (d.cargo) {
          const et = document.createElement("span");
          et.className = "etiqueta-cargo";
          et.textContent = `Mesa Directiva: ${d.cargo}`;
          caja.append(" ", et);
        }
        return caja;
      } },
      { clave: "bancada", titulo: "Bancada" },
      { clave: "autor", titulo: "Autor principal", num: true },
      { clave: "coautor", titulo: "Coautor", num: true },
      { clave: "adherente", titulo: "Adherente", num: true },
      { clave: "dictamen", titulo: "Con dictamen", num: true },
      { clave: "aprobados", titulo: "Aprobadas por el Pleno", num: true },
      { clave: "enviados", titulo: "Enviadas al Senado", num: true },
    ], visibles, { orden: { clave: "autor", dir: "desc" }, titulo: "Proposiciones por diputado" });
  }
  $("#buscar-diputado").addEventListener("input", () => { const K = {}; seccionDiputados(filtrar(), K); pon(K); });

  /* ---------- 7. Comisiones ---------- */
  function seccionComisiones(F, K) {
    const base = filtrar("comision");
    const porPrincipal = d3.rollups(base.filter((p) => p.comisionPrincipal), (v) => v.length, (p) => p.comisionPrincipal)
      .sort((a, b) => b[1] - a[1]);
    const MAX = 8;
    let datos = porPrincipal.map(([c, n], i) => ({ clave: c, etiqueta: c, valor: n, color: G.serie(i), oscuro: i === 3 }));
    if (porPrincipal.length > MAX + 1) {
      const resto = porPrincipal.slice(MAX);
      const sumaResto = d3.sum(resto, (d) => d[1]), totalPastel = d3.sum(porPrincipal, (d) => d[1]);
      datos = datos.slice(0, MAX).concat([{
        clave: "__otras", etiqueta: `Otras ${resto.length} comisiones`, valor: sumaResto, color: "var(--otro)",
        tip: [["Proposiciones", fmt(sumaResto)], ["Del total", pct(sumaResto / totalPastel)], "Comisiones que agrupa", ...resto.map(([c, k]) => [c, fmt(k)])],
      }]);
    }
    G.pastel($("#g-pastel"), datos, {
      aria: "Distribución de las proposiciones por comisión principal",
      seleccion: estado.comision || null,
      onClick: (d) => { if (d.clave !== "__otras") alternar("comision", d.clave); },
    });

    const filas = COMISIONES.map((c) => {
      const dict = base.filter((p) => p.comision_dictamen && p.comision_dictamen.split(";").map((s) => s.trim()).includes(c));
      return {
        comision: c,
        principal: base.filter((p) => p.comisiones[0] === c).length,
        segunda: base.filter((p) => p.comisiones[1] === c).length,
        dictaminados: dict.length,
        medianaDH: med(dict.filter((p) => p.dh_dictamen != null).map((p) => p.dh_dictamen)),
        vencidos: base.filter((p) => p.comision_vencida && p.comisiones[0] === c).length,
      };
    }).filter((r) => r.principal || r.segunda);
    G.tabla($("#t-comisiones"), [
      { clave: "comision", titulo: "Comisión" },
      { clave: "principal", titulo: "Proposiciones (principal)", num: true },
      { clave: "segunda", titulo: "Como segunda comisión", num: true },
      { clave: "dictaminados", titulo: "Proposiciones dictaminadas", num: true },
      { clave: "medianaDH", titulo: "Días hábiles al dictamen (mediana)", num: true, celda: (r) => entero(r.medianaDH) },
      { clave: "vencidos", titulo: "En espera con plazo vencido", num: true },
    ], filas, {
      orden: { clave: "principal", dir: "desc" }, titulo: "Proposiciones por comisión",
      onFila: (r) => alternar("comision", r.comision), activa: (r) => r.comision === estado.comision,
    });
  }

  /* ---------- 8. Reglamento ---------- */
  function regla(cont, r) {
    const art = document.createElement("article");
    art.className = "regla";
    const a = document.createElement("p");
    a.className = "articulo";
    a.textContent = r.articulo;
    const h = document.createElement("h3");
    h.textContent = r.titulo;
    const c = document.createElement("p");
    c.className = "cifra";
    c.textContent = r.cifra;
    art.append(a, h, c);
    if (r.ok != null) {
      const e = document.createElement("span");
      e.className = "estado " + (r.ok ? "ok" : "fuera");
      const i = document.createElement("i");
      i.setAttribute("aria-hidden", "true");
      i.textContent = r.ok ? "✓" : "!";
      e.append(i, r.ok ? "Se cumple en todos los casos" : r.estadoTexto);
      art.appendChild(e);
    }
    const p = document.createElement("p");
    p.textContent = r.texto;
    art.appendChild(p);
    if (r.casos && r.casos.length) {
      const det = document.createElement("details");
      const s = document.createElement("summary");
      s.textContent = r.casosTitulo || `Ver ${r.casos.length} ${plural(r.casos.length, "proposición", "proposiciones")}`;
      const ul = document.createElement("ul");
      for (const p2 of r.casos.slice(0, 40)) {
        const li = document.createElement("li");
        li.append(G.enlace(p2.num, p2.url), ` · ${r.detalleCaso(p2)}`);
        ul.appendChild(li);
      }
      if (r.casos.length > 40) {
        const li = document.createElement("li");
        li.textContent = `y ${r.casos.length - 40} más (búscalas en el buscador)`;
        ul.appendChild(li);
      }
      det.append(s, ul);
      art.appendChild(det);
    }
    cont.appendChild(art);
  }
  function seccionReglamento(F) {
    const P = M.plazos;
    const cont = $("#reglas");
    cont.replaceChildren();
    const enCom = F.filter((p) => p.situacion === "En comisión");
    const venc = enCom.filter((p) => p.comision_vencida);
    regla(cont, {
      articulo: "Artículos 114 y 116", titulo: "Proposiciones en comisión con el plazo vencido",
      cifra: `${fmt(venc.length)} de ${fmt(enCom.length)}`, ok: enCom.length ? venc.length === 0 : null,
      estadoTexto: `${fmt(venc.length)} ${plural(venc.length, "proposición espera", "proposiciones esperan")} dictamen pasado el plazo`,
      texto: `Proposiciones que siguen en comisión al ${corta(parse(M.corte))} y superan el plazo para dictaminar.`,
      casos: venc.sort((a, b) => b.dh_en_comision - a.dh_en_comision), detalleCaso: (p) => `${p.dh_en_comision} días hábiles · ${p.comisionPrincipal}`,
    });
    const conDict = F.filter((p) => p.dh_dictamen != null);
    const fueraDict = conDict.filter((p) => !p.dictamen_en_plazo);
    regla(cont, {
      articulo: "Artículos 114 y 116", titulo: "Dictámenes emitidos dentro del plazo",
      cifra: `${fmt(conDict.length - fueraDict.length)} de ${fmt(conDict.length)}`, ok: conDict.length ? fueraDict.length === 0 : null,
      estadoTexto: `${fmt(fueraDict.length)} ${plural(fueraDict.length, "dictamen", "dictámenes")} fuera del plazo`,
      texto: `La comisión tiene ${P.dictamen} días hábiles para dictaminar, o ${P.dictamen_urgente} si la proposición es urgente. Mediana: ${entero(med(conDict.map((p) => p.dh_dictamen)))} días hábiles.`,
      casos: fueraDict.sort((a, b) => b.dh_dictamen - a.dh_dictamen), detalleCaso: (p) => `${p.dh_dictamen} días hábiles${p.urgente ? " (urgente)" : ""}`,
    });
    const urg = F.filter((p) => p.urgente && p.dh_dictamen != null);
    const urgOk = urg.filter((p) => p.dictamen_en_plazo);
    regla(cont, {
      articulo: "Artículo 116", titulo: "Proposiciones urgentes dictaminadas en 15 días hábiles",
      cifra: `${fmt(urgOk.length)} de ${fmt(urg.length)}`, ok: urg.length ? urgOk.length === urg.length : null,
      estadoTexto: `${fmt(urg.length - urgOk.length)} fuera del plazo de urgencia`,
      texto: `${fmt(F.filter((p) => p.urgente).length)} proposiciones se tramitaron como urgentes. El portal no registra la fecha en que se declaró la urgencia; el plazo se cuenta desde la llegada a la comisión.`,
      casos: urg.filter((p) => !p.dictamen_en_plazo).sort((a, b) => b.dh_dictamen - a.dh_dictamen), detalleCaso: (p) => `${p.dh_dictamen} días hábiles`,
    });
    const rem = F.filter((p) => p.dh_remision != null);
    const remFuera = rem.filter((p) => !p.remision_en_plazo);
    regla(cont, {
      articulo: "Artículo 148", titulo: "Envío al Senado dentro del plazo",
      cifra: `${fmt(rem.length - remFuera.length)} de ${fmt(rem.length)}`, ok: rem.length ? remFuera.length === 0 : null,
      estadoTexto: `${fmt(remFuera.length)} enviadas fuera del plazo`,
      texto: `Lo aprobado se envía al Senado en ${P.remision} días hábiles, o ${P.remision_urgente} si es urgente. Mediana: ${entero(med(rem.map((p) => p.dh_remision)))} días hábiles; máximo: ${rem.length ? d3.max(rem, (p) => p.dh_remision) : "—"}.`,
      casos: remFuera, detalleCaso: (p) => `${p.dh_remision} días hábiles`,
    });
    const muchas = F.filter((p) => p.comisiones.length > P.max_comisiones);
    regla(cont, {
      articulo: "Artículo 113", titulo: "Una proposición va a dos comisiones como máximo",
      cifra: `${fmt(muchas.length)} ${plural(muchas.length, "excepción", "excepciones")}`, ok: F.some((p) => p.f_comision) ? muchas.length === 0 : null,
      estadoTexto: `${fmt(muchas.length)} con más de dos comisiones`,
      texto: `${fmt(F.filter((p) => p.comisiones.length === 1).length)} proposiciones fueron a una comisión y ${fmt(F.filter((p) => p.comisiones.length === 2).length)} a dos.`,
      casos: muchas, detalleCaso: (p) => p.comisiones.join("; "),
    });
    const deDip = F.filter((p) => p.tipo === "Diputados" && !p.actualizacion);
    const pocas = deDip.filter((p) => p.n_firmantes < P.min_firmas);
    regla(cont, {
      articulo: "Artículo 107", titulo: "Proposiciones de diputados con al menos cinco firmas",
      cifra: `${fmt(deDip.length - pocas.length)} de ${fmt(deDip.length)}`, ok: deDip.length ? pocas.length === 0 : null,
      estadoTexto: `${fmt(pocas.length)} con menos de ${P.min_firmas} firmas`,
      texto: "Los diputados presentan sus proposiciones a través de su grupo parlamentario, con la firma de al menos cinco de sus miembros.",
      casos: pocas, detalleCaso: (p) => `${p.n_firmantes} ${plural(p.n_firmantes, "firma", "firmas")} · ${p.situacion}`,
    });
    const decl = F.filter((p) => p.declarativo);
    const declArch = decl.filter((p) => p.situacion === "Archivada de plano");
    regla(cont, {
      articulo: "Artículo 99, literal h", titulo: "Declaraciones de interés nacional presentadas como proposición",
      cifra: `${fmt(decl.length)} ${plural(decl.length, "proposición", "proposiciones")}`, ok: null,
      texto: `Las declaraciones de necesidad pública o interés nacional se tramitan como mociones, no como proposiciones de ley. De las proposiciones de este tipo (identificadas por su título), ${fmt(declArch.length)} se archivaron de plano.`,
      casos: decl.filter((p) => p.situacion !== "Archivada de plano"), casosTitulo: `Ver los ${decl.length - declArch.length} que no se archivaron de plano`,
      detalleCaso: (p) => p.situacion,
    });

    const espera = F.filter((p) => p.dh_en_comision != null);
    const maxDH = d3.max(espera, (p) => p.dh_en_comision) || 0;
    const nBins = Math.max(7, Math.ceil(maxDH / 10));
    const cols = d3.range(nBins).map((k) => ({
      clave: String(k), indice: k, etiqueta: k === 0 ? "0–10" : `${k * 10 + 1}–${(k + 1) * 10}`,
      valores: { n: espera.filter((p) => (p.dh_en_comision <= 10 ? 0 : Math.ceil(p.dh_en_comision / 10) - 1) === k).length },
    }));
    cols.forEach((c) => { c.titulo = `${c.etiqueta} días hábiles en comisión`; });
    const limite = P.dictamen / 10;
    G.leyenda($("#ley-espera"), [{ nombre: "Dentro del plazo general", color: "var(--marca-2)" }, { nombre: "Pasado el plazo general", color: "var(--critico)" }]);
    G.barrasV($("#g-espera"), cols, [{ clave: "n", nombre: "Proposiciones", color: "var(--marca-2)" }], {
      alto: 240, valores: true, colorColumna: (c) => (c.indice >= limite ? "var(--critico)" : "var(--marca-2)"),
      ref: { posicion: limite, texto: `Plazo: ${P.dictamen} días hábiles` },
      aria: "Proposiciones en comisión según los días hábiles que llevan esperando dictamen",
    });
  }

  /* ---------- 9. Senado ---------- */
  function seccionSenado(F, K) {
    const nums = new Set(F.map((p) => p.num));
    const S = D.senado.filter((s) => s.origen.some((n) => nums.has(n)));
    const cuenta = (sit) => S.filter((s) => s.situacion === sit).length;
    K.sRecibidas = fmt(S.length);
    K.sProyectos = fmt(F.filter((p) => p.prop).length);
    K.sLeyes = fmt(cuenta("Ley publicada"));
    const porPromulgar = cuenta("Autógrafa, enviada al Poder Ejecutivo") + cuenta("Aprobada por el Senado");
    K.sAutografasDetalle = porPromulgar ? `y ${porPromulgar} ${plural(porPromulgar, "aprobada", "aprobadas")}, por promulgar` : "aprobadas y publicadas en El Peruano";
    K.sAgenda = fmt(cuenta("En agenda del Pleno del Senado"));
    const sinDerivar = cuenta("Recibida, sin derivar");
    K.sComision = fmt(cuenta("En comisión del Senado") + cuenta("Con dictamen en el Senado") + sinDerivar);
    K.sComisionDetalle = sinDerivar ? `${sinDerivar} ${plural(sinDerivar, "recibida", "recibidas")} y aún sin derivar` : "esperan dictamen";
    G.tabla($("#t-senado"), [
      { clave: "num", titulo: "N° Senado", celda: (s) => G.enlace(s.num, s.url) },
      { clave: "titulo", titulo: "Título", clase: "titulo", celda: (s) => {
        const f = document.createDocumentFragment();
        f.append(s.titulo);
        if (s.urgente || s.exonerado_comision) {
          const sub = document.createElement("span");
          sub.className = "sub";
          sub.textContent = [s.urgente ? "Urgente" : "", s.exonerado_comision ? "Exonerada de comisión" : ""].filter(Boolean).join(" · ");
          f.appendChild(sub);
        }
        return f;
      } },
      { clave: "origen", titulo: "Proposiciones de origen", clase: "origen", valor: (s) => s.origen.length, celda: (s) => s.origen.join(", ") },
      { clave: "f_recibido", titulo: "Recibida", celda: (s) => tablaFecha(s.f_recibido) },
      { clave: "situacion", titulo: "Situación" },
      { clave: "dias_en_senado", titulo: "Días en el Senado", num: true },
      { clave: "ley", titulo: "Ley", clase: "nowrap", celda: (s) => (s.ley ? `Ley ${s.ley}` : "—") },
    ], S, { orden: { clave: "f_recibido", dir: "asc" }, titulo: "Propuestas enviadas al Senado" });
    const P = M.plazos;
    const urgDict = S.filter((s) => s.urgente && s.dh_dictamen != null);
    const urgOk = urgDict.filter((s) => s.dictamen_en_plazo).length;
    const exo = S.filter((s) => s.exonerado_comision).length;
    const vencU = S.filter((s) => s.urgente && s.comision_vencida).length;
    const vencN = S.filter((s) => !s.urgente && s.comision_vencida).length;
    K.notaSenado = `Días en el Senado: desde que recibió la propuesta hasta su aprobación, o hasta el ${corta(parse(M.corte))} si sigue en trámite. ` +
      `El Senado tiene ${P.senado_dictamen} días hábiles para dictaminar, o ${P.senado_dictamen_urgente} si la propuesta es urgente: ` +
      (urgDict.length ? `${urgOk} de ${urgDict.length} propuestas urgentes con dictamen lo recibieron dentro de ese plazo` : "ninguna propuesta urgente tiene dictamen aún") +
      (exo ? `, ${exo} ${plural(exo, "fue exonerada", "fueron exoneradas")} de pasar por comisión` : "") +
      (vencU ? ` y ${vencU} ${plural(vencU, "sigue", "siguen")} en comisión pasado el plazo de urgencia` : "") + ". " +
      (vencN ? `${vencN} ${plural(vencN, "propuesta supera", "propuestas superan")} los ${P.senado_dictamen} días hábiles en comisión. ` : `Ninguna propuesta supera los ${P.senado_dictamen} días hábiles en comisión. `) +
      "Si el Senado no decide antes del fin del siguiente periodo anual de sesiones, la propuesta pasa al Presidente de la República (art. 150 del Reglamento del Senado).";
  }

  /* ---------- 10. Opiniones ---------- */
  function seccionOpiniones(F, K) {
    const total = d3.sum(F, (p) => p.opiniones);
    K.opTotal = fmt(total);
    K.opProyectos = fmt(F.filter((p) => p.opiniones > 0).length);
    const top = F.filter((p) => p.opiniones > 0).sort((a, b) => b.opiniones - a.opiniones).slice(0, 10);
    G.barrasH($("#g-opiniones"), top.map((p) => ({
      etiqueta: `${p.num} · ${p.titulo.replace(/^PROPOSICI[ÓO]N (DE )?(LEGISLATIVA|LEY|RESOLUCI[ÓO]N LEGISLATIVA)\s+(QUE\s+)?/i, "")}`, valor: p.opiniones, clave: p.num,
      tip: [["Opiniones", fmt(p.opiniones)], ["Situación", p.situacion], ["Clic", "abrir la ficha"]], titulo: p.titulo,
    })), {
      aria: "Proposiciones con más opiniones ciudadanas", anchoEtiqueta: 420, nombreValor: "Opiniones",
      onClick: (d) => { const p = top.find((x) => x.num === d.clave); if (p && /^https:\/\//.test(p.url)) window.open(p.url, "_blank", "noopener"); },
      vacio: "Ninguna proposición con estos filtros recibió opiniones.",
    });
    K.notaOpiniones = top.length && total
      ? `La proposición ${top[0].num} concentra el ${pct(top[0].opiniones / total)} de las opiniones (${fmt(top[0].opiniones)}). Pasa el puntero sobre una barra para ver el título completo, o haz clic para abrir la ficha.`
      : "";
  }

  /* ---------- 11. Buscador ---------- */
  function celdaTitulo(p) {
    const f = document.createDocumentFragment();
    f.append(p.titulo);
    const sub = document.createElement("span");
    sub.className = "sub";
    const quien = p.tipo === "Diputados" ? (p.bancada || "Diputados") : (p.entidad || p.tipo);
    sub.textContent = [quien, p.autores.length ? p.autores.map(nombreNatural).join(", ") : "", p.actualizacion ? "Actualización" : "", p.urgente ? "Urgente" : ""].filter(Boolean).join(" · ");
    f.appendChild(sub);
    return f;
  }
  function celdaSituacion(p) {
    const s = document.createElement("span");
    s.className = "etiqueta-estado";
    s.textContent = p.situacion + (p.prop && p.prop.ley ? ` · Ley ${p.prop.ley}` : "");
    return s;
  }
  const buscador = { pagina: 0, porPagina: 25, F: [] };
  function dibujarBuscador() {
    const q = sinTildes($("#buscar-proyecto").value.trim()).split(/\s+/).filter(Boolean);
    const sit = $("#buscar-situacion").value;
    const filas = buscador.F.filter((p) => (!sit || p.situacion === sit) && q.every((w) => p.buscar.includes(w)));
    const paginas = Math.max(1, Math.ceil(filas.length / buscador.porPagina));
    buscador.pagina = Math.min(buscador.pagina, paginas - 1);
    $("#buscador-conteo").textContent = `${fmt(filas.length)} ${plural(filas.length, "proposición", "proposiciones")}`;
    G.tabla($("#t-buscador"), [
      { clave: "num", titulo: "N°", celda: (p) => G.enlace(p.num, p.url) },
      { clave: "fecha", titulo: "Presentada", celda: (p) => tablaFecha(p.fecha) },
      { clave: "titulo", titulo: "Título", clase: "titulo", celda: celdaTitulo },
      { clave: "comisionPrincipal", titulo: "Comisión" },
      { clave: "situacion", titulo: "Situación", celda: celdaSituacion },
    ], filas, { orden: { clave: "num", dir: "asc" }, pagina: buscador.pagina, porPagina: buscador.porPagina, titulo: "Proposiciones", alOrdenar: dibujarBuscador });
    const pag = $("#paginacion");
    pag.replaceChildren();
    if (paginas > 1) {
      const boton = (texto, destino, deshabilitado) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = texto;
        b.disabled = deshabilitado;
        b.addEventListener("click", () => { buscador.pagina = destino; dibujarBuscador(); });
        return b;
      };
      const info = document.createElement("span");
      info.textContent = `Página ${buscador.pagina + 1} de ${paginas}`;
      pag.append(boton("Anterior", buscador.pagina - 1, buscador.pagina === 0), info, boton("Siguiente", buscador.pagina + 1, buscador.pagina >= paginas - 1));
    }
  }
  $("#buscar-proyecto").addEventListener("input", () => { buscador.pagina = 0; dibujarBuscador(); });
  $("#buscar-situacion").addEventListener("change", () => { buscador.pagina = 0; dibujarBuscador(); });
  function seccionBuscador(F) { buscador.F = F; buscador.pagina = 0; dibujarBuscador(); }

  /* ---------- 12. Buscador por diputado ---------- */
  const ROLES = { 1: "Autor principal", 2: "Coautor", 3: "Adherente" };
  const dipPorId = new Map(diputados.map((c) => [String(c.id), c]));
  opciones($("#dip-sel"), [...diputados].sort((a, b) => a.nombre.localeCompare(b.nombre, "es")).map((c) => String(c.id)),
    (id) => `${dipPorId.get(id).nombre} (${dipPorId.get(id).bancada})`);
  const porDip = { F: [] };
  function dibujarPorDiputado() {
    const c = dipPorId.get($("#dip-sel").value);
    const roles = new Set([...document.querySelectorAll('input[name="dip-rol"]:checked')].map((x) => Number(x.value)));
    const conteo = $("#dip-conteo"), caja = $("#t-por-diputado");
    if (!c) { conteo.textContent = "Elige un diputado para ver sus proposiciones."; caja.replaceChildren(); return; }
    if (!roles.size) { conteo.textContent = "Marca al menos una condición de firmante."; caja.replaceChildren(); return; }
    const visibles = new Set(porDip.F.map((p) => p.num));
    const todas = [];
    for (const p of D.proyectos) {
      const f = p.firmas.find(([id]) => id === c.id);
      if (f && roles.has(f[1])) todas.push({ p, rol: f[1] });
    }
    const filas = todas.filter((x) => visibles.has(x.p.num));
    const partes = [...roles].sort().map((k) => { const m = filas.filter((x) => x.rol === k).length; return `${m ? fmt(m) : "ninguna"} como ${ROLES[k].toLowerCase()}`; });
    const fuera = todas.length - filas.length;
    conteo.textContent = `${nombreNatural(c.nombre)} (${c.bancada}): ${fmt(filas.length)} ${plural(filas.length, "proposición", "proposiciones")}` +
      (filas.length && roles.size > 1 ? ` (${lista(partes)})` : "") + "." +
      (fuera ? ` ${filas.length ? plural(fuera, "Otra ", "Otras ") : ""}${fmt(fuera)} ${plural(fuera, "queda", "quedan")} fuera por los filtros de arriba.` : "");
    if (!filas.length) { caja.replaceChildren(); return; }
    G.tabla(caja, [
      { clave: "num", titulo: "N°", valor: (x) => x.p.num, celda: (x) => G.enlace(x.p.num, x.p.url) },
      { clave: "fecha", titulo: "Presentada", valor: (x) => x.p.fecha, celda: (x) => tablaFecha(x.p.fecha) },
      { clave: "titulo", titulo: "Título", clase: "titulo", valor: (x) => x.p.titulo, celda: (x) => celdaTitulo(x.p) },
      { clave: "rol", titulo: "Condición", valor: (x) => x.rol, celda: (x) => ROLES[x.rol] },
      { clave: "situacion", titulo: "Situación", valor: (x) => x.p.situacion, celda: (x) => celdaSituacion(x.p) },
    ], filas, { orden: { clave: "num", dir: "asc" }, titulo: "Proposiciones del diputado" });
  }
  $("#dip-sel").addEventListener("change", dibujarPorDiputado);
  document.querySelectorAll('input[name="dip-rol"]').forEach((x) => x.addEventListener("change", dibujarPorDiputado));
  function seccionPorDiputado(F) { porDip.F = F; dibujarPorDiputado(); }

  /* ---------- 13. Metodología ---------- */
  function seccionMetodologia(K) {
    K.fDescarga = M.descargado ? larga(M.descargado) : "—";
    K.fDiputados = M.diputados_oficial ? larga(M.diputados_oficial.consultado) : "—";
    K.fCorte = larga(M.corte);
    K.fCorteCorta = larga(M.corte).replace(/ de \d{4}$/, "");
    const completa = M.corte >= M.periodo.fin;
    K.notaCorte = completa ? "Los datos cubren la legislatura completa, hasta su cierre." : `La fecha de corte es el ${larga(M.corte)}.`;
    K.fGenerado = larga(M.generado.slice(0, 10));
    K.ultimoProyecto = D.proyectos[D.proyectos.length - 1].codigo;
    const porMes = d3.groups(M.feriados.map(parse), (d) => d.getMonth());
    K.feriados = lista(porMes.map(([m, ds]) => `${lista(ds.map((d) => String(d.getDate())))} de ${MESES_L[m]}`));
  }

  /* ---------- Todo junto ---------- */
  function actualizar() {
    const F = filtrar();
    escribirURL();
    estadoFiltros(F);
    const K = {};
    seccionResumen(F, K);
    seccionRecorrido(F, K);
    seccionRitmo(F, K);
    seccionProponentes(F, K);
    seccionBancadas(F, K);
    seccionDiputados(F, K);
    seccionComisiones(F, K);
    seccionReglamento(F);
    seccionSenado(F, K);
    seccionOpiniones(F, K);
    seccionBuscador(F);
    seccionPorDiputado(F);
    seccionMetodologia(K);
    pon(K);
  }

  /* ---------- Tema claro u oscuro ---------- */
  const raiz = document.documentElement;
  const oscuroSistema = window.matchMedia("(prefers-color-scheme: dark)");
  const esOscuro = () => raiz.dataset.theme ? raiz.dataset.theme === "dark" : oscuroSistema.matches;
  function textoTema() { $("#boton-tema").textContent = esOscuro() ? "Modo claro" : "Modo oscuro"; }
  try { const t = localStorage.getItem("tema"); if (t === "dark" || t === "light") raiz.dataset.theme = t; } catch (e) { /* sin almacenamiento */ }
  $("#boton-tema").addEventListener("click", () => {
    raiz.dataset.theme = esOscuro() ? "light" : "dark";
    try { localStorage.setItem("tema", raiz.dataset.theme); } catch (e) { /* sin almacenamiento */ }
    textoTema();
    actualizar();
  });
  oscuroSistema.addEventListener("change", () => { textoTema(); actualizar(); });

  /* ---------- Inicio ---------- */
  leerURL();
  sincronizar();
  textoTema();
  actualizar();
  let anchoPrevio = $("main").clientWidth, espera;
  new ResizeObserver(() => {
    const w = $("main").clientWidth;
    if (w === anchoPrevio) return;
    anchoPrevio = w;
    clearTimeout(espera);
    espera = setTimeout(actualizar, 150);
  }).observe($("main"));
})();
