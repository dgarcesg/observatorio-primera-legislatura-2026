# Observatorio de la Primera Legislatura Ordinaria 2026

Cámara de Diputados del Perú · Función legislativa

Dashboard interactivo sobre las proposiciones legislativas de la **Primera Legislatura Ordinaria 2026** de la Cámara de Diputados (27 de julio al 21 de diciembre de 2026): presentación, comisiones, dictámenes, Pleno, envíos al Senado y leyes publicadas.

La página está en la carpeta `docs/` y se publica con GitHub Pages. No necesita servidor: todo se calcula en el navegador.

## Contenido

| Ruta | Qué es |
|---|---|
| `docs/index.html` | El dashboard |
| `docs/js/app.js` | Filtros, cálculos y secciones |
| `docs/js/graficos.js` | Gráficos (con [D3](https://d3js.org)) |
| `docs/data/datos.js` | Datos que usa la página (generado) |
| `docs/data/*.csv` | Los mismos datos en CSV, para descargar |
| `scripts/descargar_fichas.py` | Descarga las fichas de cada proposición legislativa desde el portal del Congreso |
| `scripts/descargar_diputados.py` | Descarga la lista oficial de diputados y sus bancadas |
| `scripts/construir_datos.py` | Convierte las fichas en los datos del dashboard |

## Actualizar los datos

1. Descargar las fichas (requiere Selenium y Google Chrome):

   ```
   python scripts/descargar_fichas.py data/fichas 1 1222 3 diputados
   python scripts/descargar_fichas.py data/fichas_senado --numeros 13,18,19 3 senado
   ```

   Y la lista oficial de diputados (nombre y bancada):

   ```
   python scripts/descargar_diputados.py
   ```

2. Regenerar los datos del dashboard (solo usa la biblioteca estándar de Python):

   ```
   python scripts/construir_datos.py            # corte: cierre de la legislatura (21 dic)
   python scripts/construir_datos.py --corte 2026-12-18   # o una fecha de corte anterior
   ```

3. Abrir `docs/index.html` en el navegador para revisarlo, y luego hacer commit y push.

## Publicar en GitHub Pages

En el repositorio: **Settings → Pages → Build and deployment → Deploy from a branch**, rama `main`, carpeta `/docs`. La página queda en `https://<usuario>.github.io/<repositorio>/`.

## Fuentes y metodología

- Fichas del [portal de proposiciones legislativas del Congreso de la República](https://wb2server.congreso.gob.pe/spley-portal/).
- Reglamento de la Cámara de Diputados y Reglamento del Senado de la República, para las etapas y los plazos.

Las definiciones y limitaciones están en la sección **Metodología** del dashboard.

Elaborado por [dgarcesg.github.io](https://dgarcesg.github.io).
