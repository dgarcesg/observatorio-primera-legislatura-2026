/* Primitivas de gráficos con D3: barras, barras apiladas por semana, líneas, pastel,
   mapa de calor y tablas ordenables. Todas se redibujan completas en cada llamada. */
(function () {
  "use strict";
  const G = (window.G = {});

  G.css = (nombre) => getComputedStyle(document.documentElement).getPropertyValue(nombre).trim();
  G.serie = (i) => `var(--s${i + 1})`;
  G.fmt = d3.format(",d");
  G.pct = (v) => (Number.isFinite(v) ? d3.format(".0%")(v) : "—");

  /* ---------- Medidas de texto ---------- */
  let ctx;
  const fuente = (px = 13, peso = 400) => `${peso} ${px}px ${G.css("--fuente") || "system-ui, sans-serif"}`;
  G.medir = function (texto, f) {
    ctx = ctx || document.createElement("canvas").getContext("2d");
    ctx.font = f || fuente();
    return ctx.measureText(String(texto)).width;
  };
  G.recortar = function (texto, max, f) {
    texto = String(texto);
    if (G.medir(texto, f) <= max) return texto;
    let lo = 0, hi = texto.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (G.medir(texto.slice(0, mid).trimEnd() + "…", f) <= max) lo = mid; else hi = mid - 1;
    }
    return texto.slice(0, Math.max(1, lo)).trimEnd() + "…";
  };

  /* ---------- Formas con extremo redondeado (4px) ---------- */
  function barraH(x0, y, w, h, r = 4) {
    if (!(w > 0)) return "";
    r = Math.min(r, w, h / 2);
    return `M${x0},${y}h${w - r}a${r},${r} 0 0 1 ${r},${r}v${h - 2 * r}a${r},${r} 0 0 1 ${-r},${r}h${-(w - r)}z`;
  }
  function barraV(x, base, w, h, r = 4) {
    if (!(h > 0)) return "";
    r = Math.min(r, w / 2, h);
    return `M${x},${base}v${-(h - r)}a${r},${r} 0 0 1 ${r},${-r}h${w - 2 * r}a${r},${r} 0 0 1 ${r},${r}v${h - r}z`;
  }

  /* ---------- Tooltip dentro de la caja del gráfico ---------- */
  G.tip = function (caja) {
    const t = document.createElement("div");
    t.className = "tip";
    t.hidden = true;
    caja.appendChild(t);
    return {
      show(ev, titulo, filas) {
        t.replaceChildren();
        if (titulo) {
          const h = document.createElement("div");
          h.className = "tip-titulo";
          h.textContent = titulo;
          t.appendChild(h);
        }
        for (const fila of filas || []) {
          if (typeof fila === "string") {
            const sub = document.createElement("div");
            sub.className = "tip-sub";
            sub.textContent = fila;
            t.appendChild(sub);
            continue;
          }
          const [nombre, valor, color] = fila;
          const r = document.createElement("div");
          r.className = "tip-fila";
          if (color) {
            const m = document.createElement("span");
            m.className = "tip-marca";
            m.style.background = color;
            r.appendChild(m);
          }
          const a = document.createElement("span");
          a.className = "tip-nombre";
          a.textContent = nombre;
          const b = document.createElement("span");
          b.className = "tip-valor";
          b.textContent = valor;
          r.append(a, b);
          t.appendChild(r);
        }
        t.hidden = false;
        const rc = caja.getBoundingClientRect();
        const w = t.offsetWidth, h = t.offsetHeight;
        const px = ev.clientX - rc.left, py = ev.clientY - rc.top;
        let x = px + 14, y = py + 14;
        if (x + w > rc.width) x = Math.max(0, px - w - 14);
        if (y + h > rc.height + 40) y = Math.max(-10, py - h - 14);
        t.style.left = x + "px";
        t.style.top = y + "px";
      },
      hide() { t.hidden = true; },
    };
  };

  G.vacio = function (caja, texto) {
    caja.replaceChildren();
    const p = document.createElement("p");
    p.className = "vacio";
    p.textContent = texto || "No hay proposiciones con estos filtros.";
    caja.appendChild(p);
  };

  G.leyenda = function (el, series, tipo) {
    el.replaceChildren();
    for (const s of series) {
      const span = document.createElement("span");
      const i = document.createElement("i");
      if (tipo === "linea") i.className = "linea";
      i.style.background = s.color;
      span.append(i, document.createTextNode(s.nombre));
      el.appendChild(span);
    }
  };

  /* ---------- Barras horizontales ----------
     datos: [{etiqueta, valor, texto?, nota?, clave?, color?, tip?: [[n, v]], tramo?}]
     op: {formato, nombreValor, onClick, seleccion, aria, filaH, max, anchoEtiqueta} */
  G.barrasH = function (caja, datos, op = {}) {
    caja.replaceChildren();
    if (!datos.length) return G.vacio(caja, op.vacio);
    const f = op.formato || G.fmt;
    const W = Math.max(260, caja.clientWidth);
    const fEt = fuente(13), fVal = fuente(13, 600), fNota = fuente(12);
    const maxEt = Math.min(op.anchoEtiqueta || 280, W * 0.42);
    const etiquetas = datos.map((d) => G.recortar(d.etiqueta, maxEt, fEt));
    const anchoEt = Math.min(maxEt, d3.max(etiquetas, (e) => G.medir(e, fEt))) + 12;
    const textos = datos.map((d) => d.texto ?? f(d.valor));
    const anchoVal = d3.max(datos, (d, i) => G.medir(textos[i], fVal) + (d.nota ? G.medir(d.nota, fNota) + 8 : 0)) + 10;
    const filaH = op.filaH || 30, barH = Math.min(18, filaH - 10);
    const tramos = datos.filter((d) => d.tramo).length;
    const H = datos.length * filaH + tramos * 26 + 2;
    const x = d3.scaleLinear()
      .domain([0, op.max ?? (d3.max(datos, (d) => d.valor) || 1)])
      .range([0, Math.max(20, W - anchoEt - anchoVal)]);
    const svg = d3.select(caja).append("svg").attr("width", W).attr("height", H)
      .attr("role", "img").attr("aria-label", op.aria || "Gráfico de barras");
    const tip = G.tip(caja);
    let y = 0;
    const posiciones = datos.map((d) => {
      if (d.tramo) {
        svg.append("line").attr("class", "separador").attr("x1", 0).attr("x2", W).attr("y1", y + 8).attr("y2", y + 8);
        svg.append("text").attr("class", "tramo").attr("x", 0).attr("y", y + 22).text(d.tramo);
        y += 26;
      }
      const p = y;
      y += filaH;
      return p;
    });
    svg.append("line").attr("class", "base").attr("x1", anchoEt).attr("x2", anchoEt).attr("y1", 0).attr("y2", H);
    const g = svg.selectAll("g.fila").data(datos).join("g")
      .attr("class", "fila").attr("transform", (d, i) => `translate(0,${posiciones[i]})`);
    g.append("text").attr("x", anchoEt - 10).attr("y", filaH / 2).attr("dy", "0.35em").attr("text-anchor", "end")
      .text((d, i) => etiquetas[i]);
    g.append("path").attr("d", (d) => barraH(anchoEt + 1, (filaH - barH) / 2, x(d.valor), barH))
      .style("fill", (d, i) => d.color || (op.color ? op.color(d, i) : "var(--marca)"));
    const val = g.append("text").attr("class", "val").attr("x", (d) => anchoEt + 1 + x(d.valor) + 6)
      .attr("y", filaH / 2).attr("dy", "0.35em");
    val.append("tspan").style("font-weight", 600).text((d, i) => textos[i]);
    val.filter((d) => d.nota).append("tspan").attr("class", "val-sec").attr("dx", 6).text((d) => d.nota);
    g.append("rect").attr("x", 0).attr("y", 0).attr("width", W).attr("height", filaH).attr("fill", "transparent")
      .on("pointermove", (ev, d) => tip.show(ev, d.titulo || d.etiqueta, d.tip || [[op.nombreValor || "Proposiciones", textos[datos.indexOf(d)]]]))
      .on("pointerleave", () => tip.hide())
      .on("click", (ev, d) => op.onClick && op.onClick(d));
    if (op.onClick) g.classed("clicable", true);
    if (op.seleccion) g.classed("atenuada", (d) => d.clave !== op.seleccion);
  };

  /* ---------- Ejes y rejilla vertical ---------- */
  function ejeY(svg, y, W, ml, mr, ticks, f) {
    const tk = y.ticks(ticks).filter((t) => Number.isInteger(t));
    const r = svg.append("g").attr("class", "rejilla");
    r.selectAll("line").data(tk).join("line").attr("x1", ml).attr("x2", W - mr).attr("y1", y).attr("y2", y);
    svg.append("g").selectAll("text").data(tk).join("text").attr("class", "tic")
      .attr("x", ml - 8).attr("y", y).attr("dy", "0.35em").attr("text-anchor", "end").text(f || G.fmt);
  }
  function margenY(y, ticks) {
    return d3.max(y.ticks(ticks).filter(Number.isInteger), (t) => G.medir(G.fmt(t), fuente(12))) + 12;
  }

  /* ---------- Barras verticales (simples o apiladas) ----------
     columnas: [{clave, etiqueta, valores: {serie: n}, titulo?}]
     series: [{clave, nombre, color}] (una serie = barras simples)
     op: {alto, ref: {posicion: índice entre columnas, texto}, colorColumna(c), aria} */
  G.barrasV = function (caja, columnas, series, op = {}) {
    caja.replaceChildren();
    if (!columnas.length) return G.vacio(caja, op.vacio);
    const W = Math.max(260, caja.clientWidth), H = op.alto || 260;
    const total = (c) => d3.sum(series, (s) => c.valores[s.clave] || 0);
    const mt = 22, mb = 28, mr = 8;
    const y0 = d3.scaleLinear().domain([0, Math.max(1, d3.max(columnas, total))]).nice();
    const ml = Math.max(28, margenY(y0, 4));
    const y = y0.range([H - mb, mt]);
    const x = d3.scaleBand().domain(columnas.map((c) => c.clave)).range([ml, W - mr]).paddingInner(0.18).paddingOuter(0.08);
    const svg = d3.select(caja).append("svg").attr("width", W).attr("height", H)
      .attr("role", "img").attr("aria-label", op.aria || "Gráfico de barras");
    ejeY(svg, y, W, ml, mr, 4);
    // etiquetas del eje x sin superponerse
    const fT = fuente(12);
    const anchoEt = d3.max(columnas, (c) => G.medir(c.etiqueta, fT)) + 10;
    const paso = Math.max(1, Math.ceil(anchoEt / x.step()));
    svg.append("g").selectAll("text").data(columnas.filter((c, i) => i % paso === 0)).join("text")
      .attr("class", "tic").attr("x", (c) => x(c.clave) + x.bandwidth() / 2).attr("y", H - mb + 16)
      .attr("text-anchor", "middle").text((c) => c.etiqueta);
    const bw = x.bandwidth();
    for (const c of columnas) {
      let acum = 0;
      const visibles = series.filter((s) => (c.valores[s.clave] || 0) > 0);
      visibles.forEach((s, k) => {
        const v = c.valores[s.clave];
        const yTop = y(acum + v), yBase = y(acum);
        const color = op.colorColumna ? op.colorColumna(c) : s.color;
        if (k === visibles.length - 1) {
          svg.append("path").attr("d", barraV(x(c.clave), yBase, bw, yBase - yTop)).style("fill", color)
            .style("stroke", "var(--superficie)").style("stroke-width", visibles.length > 1 ? 1 : 0);
        } else {
          svg.append("rect").attr("x", x(c.clave)).attr("y", yTop).attr("width", bw).attr("height", Math.max(0, yBase - yTop))
            .style("fill", color).style("stroke", "var(--superficie)").style("stroke-width", 1);
        }
        acum += v;
      });
    }
    svg.append("line").attr("class", "base").attr("x1", ml).attr("x2", W - mr).attr("y1", H - mb).attr("y2", H - mb);
    if (op.valores) {
      svg.append("g").selectAll("text").data(columnas.filter((c) => total(c) > 0)).join("text").attr("class", "val")
        .attr("x", (c) => x(c.clave) + bw / 2).attr("y", (c) => y(total(c)) - 5).attr("text-anchor", "middle")
        .style("font-size", "12px").text((c) => G.fmt(total(c)));
    }
    if (op.ref) {
      const i = op.ref.posicion;
      const xr = i >= columnas.length ? W - mr : x(columnas[i].clave) - (x.step() - bw) / 2;
      svg.append("line").attr("class", "ref").attr("x1", xr).attr("x2", xr).attr("y1", mt - 14).attr("y2", H - mb);
      const derecha = xr > W * 0.6;
      svg.append("text").attr("class", "ref-texto").attr("x", xr + (derecha ? -6 : 6)).attr("y", mt - 6)
        .attr("text-anchor", derecha ? "end" : "start").text(op.ref.texto);
    }
    const tip = G.tip(caja);
    svg.append("g").selectAll("rect").data(columnas).join("rect")
      .attr("x", (c) => x(c.clave) - (x.step() - bw) / 2).attr("y", mt).attr("width", x.step()).attr("height", H - mb - mt)
      .attr("fill", "transparent")
      .on("pointermove", (ev, c) => {
        const filas = series.length > 1
          ? series.map((s) => [s.nombre, G.fmt(c.valores[s.clave] || 0), s.color]).concat([["Total", G.fmt(total(c))]])
          : [[series[0].nombre, G.fmt(total(c))]];
        tip.show(ev, c.titulo || c.etiqueta, filas);
      })
      .on("pointerleave", () => tip.hide());
  };

  /* ---------- Líneas por semana con cruz al pasar el puntero ---------- */
  G.lineas = function (caja, columnas, series, op = {}) {
    caja.replaceChildren();
    if (!columnas.length) return G.vacio(caja, op.vacio);
    const W = Math.max(260, caja.clientWidth), H = op.alto || 240;
    const mt = 14, mb = 28;
    const y0 = d3.scaleLinear().domain([0, Math.max(1, d3.max(columnas, (c) => d3.max(series, (s) => c.valores[s.clave] || 0)))]).nice();
    const ml = Math.max(28, margenY(y0, 4));
    const fFin = fuente(12);
    const mr = 12;
    const y = y0.range([H - mb, mt]);
    const x = d3.scalePoint().domain(columnas.map((c) => c.clave)).range([ml + 6, W - mr - 6]);
    const svg = d3.select(caja).append("svg").attr("width", W).attr("height", H)
      .attr("role", "img").attr("aria-label", op.aria || "Gráfico de líneas");
    ejeY(svg, y, W, ml, mr, 4);
    const anchoEt = d3.max(columnas, (c) => G.medir(c.etiqueta, fFin)) + 10;
    const paso = Math.max(1, Math.ceil(anchoEt / (x.step() || 1)));
    svg.append("g").selectAll("text").data(columnas.filter((c, i) => i % paso === 0)).join("text")
      .attr("class", "tic").attr("x", (c) => x(c.clave)).attr("y", H - mb + 16).attr("text-anchor", "middle").text((c) => c.etiqueta);
    svg.append("line").attr("class", "base").attr("x1", ml).attr("x2", W - mr).attr("y1", H - mb).attr("y2", H - mb);
    const linea = d3.line().x((c) => x(c.clave));
    for (const s of series) {
      svg.append("path").datum(columnas).attr("fill", "none").style("stroke", s.color).attr("stroke-width", 2)
        .attr("stroke-linejoin", "round").attr("d", linea.y((c) => y(c.valores[s.clave] || 0)));
    }
    const cruz = svg.append("line").attr("class", "ref").attr("y1", mt).attr("y2", H - mb).style("opacity", 0);
    const puntos = svg.append("g").selectAll("circle").data(series).join("circle").attr("r", 4.5)
      .style("fill", (s) => s.color).style("stroke", "var(--superficie)").attr("stroke-width", 2).style("opacity", 0);
    const tip = G.tip(caja);
    svg.append("rect").attr("x", ml).attr("y", mt).attr("width", W - ml - mr).attr("height", H - mb - mt).attr("fill", "transparent")
      .on("pointermove", (ev) => {
        const [px] = d3.pointer(ev);
        const i = Math.max(0, Math.min(columnas.length - 1, Math.round((px - x.range()[0]) / (x.step() || 1))));
        const c = columnas[i];
        cruz.attr("x1", x(c.clave)).attr("x2", x(c.clave)).style("opacity", 1);
        puntos.attr("cx", x(c.clave)).attr("cy", (s) => y(c.valores[s.clave] || 0)).style("opacity", 1);
        tip.show(ev, c.titulo || c.etiqueta, series.map((s) => [s.nombre, G.fmt(c.valores[s.clave] || 0), s.color]));
      })
      .on("pointerleave", () => { cruz.style("opacity", 0); puntos.style("opacity", 0); tip.hide(); });
  };

  /* ---------- Pastel con lista al lado ----------
     datos: [{clave, etiqueta, valor, color, oscuro?: texto oscuro dentro}] */
  G.pastel = function (caja, datos, op = {}) {
    caja.replaceChildren();
    const total = d3.sum(datos, (d) => d.valor);
    if (!total) return G.vacio(caja, op.vacio);
    const fila = document.createElement("div");
    fila.className = "pastel-caja";
    caja.appendChild(fila);
    const lado = Math.max(180, Math.min(300, caja.clientWidth - 20));
    const R = lado / 2;
    const svg = d3.select(fila).append("svg").attr("width", lado).attr("height", lado).attr("viewBox", [-R, -R, lado, lado])
      .attr("role", "img").attr("aria-label", op.aria || "Gráfico de pastel");
    const arcos = d3.pie().sort(null).value((d) => d.valor)(datos);
    const arco = d3.arc().innerRadius(0).outerRadius(R - 2);
    const arcoEt = d3.arc().innerRadius(R * 0.62).outerRadius(R * 0.62);
    const tip = G.tip(caja);
    const ul = document.createElement("ul");
    ul.className = "pastel-lista";
    fila.appendChild(ul);
    const resaltar = (clave) => {
      porciones.classed("atenuada", (a) => clave != null && a.data.clave !== clave);
      ul.querySelectorAll("li").forEach((li) => li.classList.toggle("activa", li.dataset.clave === clave));
    };
    const porciones = svg.selectAll("path").data(arcos).join("path").attr("d", arco)
      .style("fill", (a) => a.data.color).style("stroke", "var(--superficie)").attr("stroke-width", 2)
      .classed("clicable", !!op.onClick)
      .on("pointermove", (ev, a) => {
        resaltar(a.data.clave);
        tip.show(ev, a.data.etiqueta, a.data.tip || [["Proposiciones", G.fmt(a.data.valor)], ["Del total", G.pct(a.data.valor / total)]]);
      })
      .on("pointerleave", () => { resaltar(op.seleccion ?? null); tip.hide(); })
      .on("click", (ev, a) => op.onClick && op.onClick(a.data));
    svg.selectAll("text").data(arcos.filter((a) => a.data.valor / total >= 0.06)).join("text")
      .attr("transform", (a) => `translate(${arcoEt.centroid(a)})`).attr("text-anchor", "middle").attr("dy", "0.35em")
      .style("fill", (a) => (a.data.oscuro ? "#0b0b0b" : "#ffffff")).style("font-weight", 600).style("font-size", "12px")
      .style("pointer-events", "none").text((a) => G.pct(a.data.valor / total));
    for (const d of datos) {
      const li = document.createElement("li");
      li.dataset.clave = d.clave;
      li.tabIndex = 0;
      const i = document.createElement("i");
      i.style.background = d.color;
      const n = document.createElement("span");
      n.textContent = d.etiqueta;
      const v = document.createElement("span");
      v.className = "n";
      v.textContent = G.fmt(d.valor);
      const p = document.createElement("span");
      p.className = "p";
      p.textContent = G.pct(d.valor / total);
      li.append(i, n, v, p);
      li.addEventListener("pointerenter", () => resaltar(d.clave));
      li.addEventListener("pointerleave", () => { resaltar(op.seleccion ?? null); tip.hide(); });
      if (d.tip) li.addEventListener("pointermove", (ev) => tip.show(ev, d.etiqueta, d.tip));
      li.addEventListener("focus", () => resaltar(d.clave));
      li.addEventListener("blur", () => resaltar(op.seleccion ?? null));
      if (op.onClick) {
        li.addEventListener("click", () => op.onClick(d));
        li.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); op.onClick(d); } });
      }
      ul.appendChild(li);
    }
    resaltar(op.seleccion ?? null);
  };

  /* ---------- Mapa de calor ----------
     filas, columnas: [{clave, etiqueta, nombre}]; valor(f, c) -> n; diagonal(f, c) -> bool */
  G.calor = function (caja, filas, columnas, valor, op = {}) {
    caja.replaceChildren();
    if (!filas.length) return G.vacio(caja, op.vacio);
    const W = Math.max(260, caja.clientWidth);
    const fEt = fuente(13);
    const ml = d3.max(filas, (f) => G.medir(f.etiqueta, fEt)) + 14;
    const celda = Math.max(34, Math.min(70, (W - ml) / columnas.length));
    const mt = 26;
    const H = mt + filas.length * celda;
    const svg = d3.select(caja).append("svg").attr("width", Math.min(W, ml + celda * columnas.length + 4)).attr("height", H)
      .attr("role", "img").attr("aria-label", op.aria || "Mapa de calor");
    const valores = [];
    for (const f of filas) for (const c of columnas) if (!op.diagonal(f, c)) valores.push(valor(f, c));
    const max = Math.max(2, d3.max(valores) || 2);
    // Rampa de un solo tono (cobre), validada: el valor mínimo (1) ya se distingue de la superficie.
    const escala = d3.scaleSequential(d3.piecewise(d3.interpolateLab, ["--seq-1", "--seq-2", "--seq-3"].map(G.css))).domain([1, max]);
    const tip = G.tip(caja);
    svg.selectAll("text.col").data(columnas).join("text").attr("class", "tic")
      .attr("x", (c, j) => ml + j * celda + celda / 2).attr("y", mt - 9).attr("text-anchor", "middle").text((c) => c.etiqueta);
    filas.forEach((f, i) => {
      svg.append("text").attr("x", ml - 10).attr("y", mt + i * celda + celda / 2).attr("dy", "0.35em").attr("text-anchor", "end").text(f.etiqueta);
      columnas.forEach((c, j) => {
        const v = valor(f, c), diag = op.diagonal(f, c);
        const fondo = diag ? "var(--diagonal)" : v ? escala(v) : "var(--superficie)";
        const oscuro = !diag && v && d3.lab(escala(v)).l < 55;
        svg.append("rect").attr("x", ml + j * celda + 1).attr("y", mt + i * celda + 1).attr("width", celda - 2).attr("height", celda - 2)
          .attr("rx", 4).style("fill", fondo).style("stroke", v || diag ? "none" : "var(--rejilla)")
          .on("pointermove", (ev) => tip.show(ev, `${f.nombre} ← ${c.nombre}`, [[op.nombreValor || "Proposiciones", G.fmt(v)]]))
          .on("pointerleave", () => tip.hide());
        svg.append("text").attr("x", ml + j * celda + celda / 2).attr("y", mt + i * celda + celda / 2).attr("dy", "0.35em")
          .attr("text-anchor", "middle").style("pointer-events", "none").style("font-size", "12px")
          .style("font-weight", diag ? 400 : 600)
          .style("fill", diag ? "var(--texto-2)" : !v ? "var(--texto)" : oscuro ? "#ffffff" : "#2b1f17")
          .text(v ? G.fmt(v) : "·");
      });
    });
  };

  /* ---------- Tabla ordenable ----------
     columnas: [{clave, titulo, num?, valor?(d) para ordenar, celda?(d) -> Node|string, sinOrden?}]
     op: {orden: {clave, dir}, onFila(d), claveFila(d), activa, limite} */
  G.tabla = function (caja, columnas, filas, op = {}) {
    const estado = caja._orden || op.orden || { clave: null, dir: "desc" };
    caja._orden = estado;
    const col = columnas.find((c) => c.clave === estado.clave);
    let datos = filas.slice();
    if (col) {
      const v = col.valor || ((d) => d[col.clave]);
      datos.sort((a, b) => {
        const va = v(a), vb = v(b);
        if (va == null && vb == null) return 0;
        if (va == null) return 1;
        if (vb == null) return -1;
        const r = typeof va === "string" ? va.localeCompare(vb, "es") : va - vb;
        return estado.dir === "asc" ? r : -r;
      });
    }
    if (op.pagina != null) datos = datos.slice(op.pagina * op.porPagina, (op.pagina + 1) * op.porPagina);
    const table = document.createElement("table");
    if (op.titulo) {
      const cap = document.createElement("caption");
      cap.className = "saltar";
      cap.textContent = op.titulo;
      table.appendChild(cap);
    }
    const thead = table.createTHead().insertRow();
    for (const c of columnas) {
      const th = document.createElement("th");
      th.scope = "col";
      if (c.num) th.className = "num";
      if (c.clave === estado.clave) th.setAttribute("aria-sort", estado.dir === "asc" ? "ascending" : "descending");
      if (c.sinOrden) th.textContent = c.titulo;
      else {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = c.titulo;
        b.addEventListener("click", () => {
          if (estado.clave === c.clave) estado.dir = estado.dir === "asc" ? "desc" : "asc";
          else { estado.clave = c.clave; estado.dir = c.num ? "desc" : "asc"; }
          if (op.alOrdenar) op.alOrdenar(); else G.tabla(caja, columnas, filas, op);
        });
        th.appendChild(b);
      }
      thead.appendChild(th);
    }
    const tbody = table.createTBody();
    for (const d of datos) {
      const tr = tbody.insertRow();
      if (op.onFila) {
        tr.className = "clicable";
        tr.tabIndex = 0;
        tr.addEventListener("click", (e) => { if (!e.target.closest("a")) op.onFila(d); });
        tr.addEventListener("keydown", (e) => { if (e.key === "Enter") op.onFila(d); });
      }
      if (op.activa && op.activa(d)) tr.classList.add("activa");
      for (const c of columnas) {
        const td = tr.insertCell();
        if (c.num) td.className = "num";
        if (c.clase) td.classList.add(c.clase);
        const v = c.celda ? c.celda(d) : d[c.clave];
        if (v instanceof Node) td.appendChild(v);
        else td.textContent = v == null ? "—" : c.num && typeof v === "number" ? G.fmt(v) : String(v);
      }
    }
    caja.replaceChildren(table);
  };

  /* Enlace seguro (solo http/https). */
  G.enlace = function (texto, url) {
    if (!/^https?:\/\//.test(url || "")) return document.createTextNode(texto);
    const a = document.createElement("a");
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = texto;
    return a;
  };
})();
