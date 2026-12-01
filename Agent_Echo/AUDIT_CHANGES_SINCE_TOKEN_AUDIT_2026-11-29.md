# Cambios desde la auditoría de tokens y tiempo

Fecha: 2026-11-29. Para el auditor.

**Base.** Auditoría `reports/private/AUDIT_TOKEN_TIME_REDUCTION_2026-11-29.md` (02:35 local), sobre el commit
`f985459`.

**Alcance.** Cuatro commits en la rama `live-round6-fixes`:
- `fd0ff30`;
- `35bd974`;
- `ca24431`;
- `01d31cd`.

A esos se suma el commit de este documento, con el cambio de diseño A/B/C (§4).

**Detalle técnico.** Por ronda, en `LIVE_ROUND4_REPORT_2026-11-29.md` §7 a §12.

## 1. Resumen

- **Cinco rondas Live después de la auditoría.**
  - Rondas 5 a 9: 8, 13, 11, 8 y 10 preguntas lanzadas en la UI. Con registro de ejecución quedan 8, 12, 11, 8 y 10
    (conté los logs en la ventana de cada ronda; la ronda 6 tiene una pregunta de la UI sin log). Tu cuenta de la
    ronda 8 fue 7; yo cuento 8.
  - La ronda 4, de 9 corridas, es la que auditó la auditoría.
  - Cada ronda la analizaron 2 o 3 agentes contra los logs, y cada arreglo es general: no depende de una persona ni de
    una pregunta.
- **Lo que quedó resuelto en Live.**
  - Heatmap completo: 31 equipos × 3 meses, 84 celdas, suma 174, en 45-50 s. Antes salía un "top 12" o quedaba
    parcial, en ~205 s.
  - Burbujas completas con los 31 equipos etiquetados.
  - Histograma con bins iguales, incluidos los vacíos.
  - Promedio del equipo sobre las 35 personas: **no en todas las corridas** (M1 del auditor). En la ronda 9, la
    corrida `20261129_200855_5496e4` (log `20261130_010855_0269cffe86de`) terminó `complete` con un gráfico de líneas
    con denominadores 29/30/27 (valores 1,862 / 2,167 / 2,037) en vez de 35. La consulta SQL1 sí tenía 35 (1,543 /
    1,857 / 1,571), pero Lime eligió SQL2. Causa: F6 es una instrucción del prompt, no una revisión del código, y Lime
    no recibía el tamaño del roster. **Aplicado (2026-11-30, tipo B):** el bloque de datos de Lime trae `roster_size`
    y, en cada fuente con columna Denominator distinta del roster, una nota como "Denominator 27/29/30; roster in scope
    35. An average per person over the roster divides by 35." No se rechaza nada; Lime elige la fuente. Sin prueba
    Live todavía.
  - Cifras de Jonah correctas desde la ronda 7, salvo ese gráfico de la corrida 200855. En la ronda 6, un promedio
    del equipo usó otros filtros: 5,74 en vez de 4,97.
  - Discovery dejó de caerse por 429.
- **Cambio de criterio en la última ronda.** El dueño del proyecto fijó una regla de diseño (§4): el código revisa
  hechos o informa al modelo, pero nunca decide por él. Se retiraron o convirtieron los mecanismos de las 8 filas
  de la tabla de §4 (9 mecanismos nombrados), incluidos 2 aplicados después de la auditoría (G1 y H3).
- **Pendiente.** Los cambios de §4 no tienen prueba Live todavía.

## 2. Recomendaciones de la auditoría: estado

| # | Recomendación | Estado | Dónde |
|---|---|---|---|
| C1 | Esperar Retry-After + 0,5 s sin suelo de 5 s | Aplicada con otra fórmula: espera = (Retry-After + 0,5) × (intento + 1). Difiere de "cabecera + 0,5" y puede triplicar la espera: burbujas 194606, reintento 2, 35,0 s con cabecera de 17,0 s; heatmap 092116 (ronda 5), reintento 3, 46,3 s con cabecera de 14,9 s. **Corregido (2026-11-30):** espera = Retry-After + 0,5 en cada intento. En los logs, de 66 reintentos con cabecera < 2 s solo 1 volvió a recibir 429, así que no se puso piso | `fd0ff30`, `model.py` |
| C2 | Un fact por fila, no por celda | Aplicada como vista agrupada por fila. No es "un fact por fila": se conservan todos los `fact_id` (141 `FACT_` en la llamada grande de tu auditoría; 139 en el catálogo del heatmap de la prueba), porque un tope de 24 podía ocultar la fila citada. El ahorro viene de agrupar etiquetas (catálogo del heatmap: 37,6k a 16,6k caracteres) y de C3 | `fd0ff30`, `grounding.py` |
| C3 | Una sola copia de cada tabla | Aplicada: stub en el historial y evidencia completa en disco | `fd0ff30`, `runtime.py` |
| C4 | Reintentos delta | **Parcial.** Aplicada solo en Discovery (§4). Cherry y ZeroSugar siguen reenviando el historial | sin commit previo |
| C5 | Registro por componente | Aplicada: `instructions/history/tools_characters` | `fd0ff30`, `runtime.py` |
| C6a | Burbujas y scatter sin series cuando cada fila tiene la suya | Aplicada solo por encima de 6 series; con 2 a 6 filas se conserva la leyenda | `fd0ff30`, `lime.py` |
| C6b | Prompt del heatmap: no declinar por tamaño | Aplicada, luego reforzada con G1 y **reemplazada en §4** por datos reales | `lime.py` |
| C6c | `printf` e `instr` permitidos | Aplicada | `fd0ff30`, `tools.py` |
| C7 | Entrada compacta de Discovery | **No aplicada.** La entrada creció (§5) | — |

Se apartaron de "Lo que NO conviene hacer" dos cambios:
- **Reintento de Discovery tras un 429** (D2, `35bd974`). Es uno solo, a Retry-After + 0,5 s, y se rechaza si la espera
  pasa el plazo de la llamada. Se aplicó porque en la ronda 6 Discovery cayó en 3 de 12 corridas por un 429. En la
  ronda 7 no cayó ninguna vez.
- **Texto añadido a las instrucciones.** No se pidió brevedad: el texto añadido son reglas de datos (una consulta por
  unidad, mismos filtros para ambos lados), hechos sobre los gráficos y notas de reparación con la causa exacta.

## 3. Cambios por ronda (commits ya hechos)

| Commit | Ronda que lo motivó | Cambios principales |
|---|---|---|
| `fd0ff30` | Auditoría + ronda 5 | Lo de §2. Además: F6 (promedio sobre todo el roster), F7 (bins vacíos con Count 0) y G1 (Lime no podía declinar antes de que el código revisara el gráfico) |
| `35bd974` | Ronda 6 | H1: etiqueta del eje x al rotar el heatmap. H3: Original no podía responder sin pedir datos a Cherry tras un fallo de gráfico. H4: mismos filtros en ambos lados de una comparación. D1: pacer compartido para que Discovery respete el cooldown de 429. D2: 1 reintento de 429 en Discovery. D3: conteos del código en el juicio de Discovery |
| `ca24431` | Ronda 7 | Cherry recibe el texto del error del código, no la prosa de Lime. Una medida pedida que falta ya no se descarta en silencio. Un gráfico con dos unidades en un eje se rechaza. La regla de "trabajo oculto" del código se alinea con la del juicio |
| `01d31cd` | Ronda 8 | `hidden_items` cuenta también la ayuda informal (hilos, bloqueos, incidentes): la regla anterior daba 0 a todos y el modelo rechazaba a Jonah. ZeroSugar recibe cómo leer un heatmap y deja de marcarlo en cada borrador |

## 4. Regla de diseño y cambios de la ronda 9

**Regla.** Cada mecanismo se clasifica:
- **A.** El código revisa hechos o formato: cifras, citas, límites de gráfico. Permitido.
- **B.** El código da información al modelo: conteos, ids, el error exacto, la evidencia que no consideró. El modelo
  decide. Permitido.
- **C.** El código fuerza, bloquea, borra o reescribe la decisión del modelo. No permitido: se convierte a B o se
  quita.

Los reintentos son delta: se pide solo lo que falló y se conserva lo que ya pasó.

**Fallos de la ronda 9 y su arreglo.** Ronda de 10 corridas sobre `01d31cd`. Todos los fallos son generales.

| Fallo observado | Causa | Arreglo | Tipo |
|---|---|---|---|
| Discovery rechazó a Jonah en el primer juicio en 7 de 7 corridas, aunque el código le contaba 4 trabajos ocultos | El modelo solo recibía el número, no qué trabajos eran | Recibe la lista de trabajos ocultos por persona: id, equipo, registros y motivo | B |
| Tras el reintento forzado, el modelo cambió a un motivo de rechazo que no se revisa | El reintento por "rechazo que contradice los datos" obligaba a rejuzgar | Se quitó; el desacuerdo queda registrado | C retirado |
| El reintento borró un hallazgo válido (Cameron, `quote_not_in_source`) | El reintento rehacía todo el resultado | Reintento delta: solo los hallazgos que fallaron, con la revisión exacta y los registros relevantes. El modelo corrige o retira, y el código reemplaza solo esos | B |
| 2 hallazgos retenidos sin segunda oportunidad (`visibility_not_supported`) | El modelo nunca supo por qué falló | Entran en el mismo reintento delta | B |
| Lime declinó cada gráfico antes de intentarlo; en el heatmap contó 80 celdas cuando eran 84, con límite 100 | Lime estimaba los tamaños, y G1 lo obligaba a intentarlo | Se quitó G1. Lime recibe, calculados por el código, filas, columnas, valores distintos y límites. Si declina con esos datos, se respeta | C → B |
| Se perdió un gráfico válido porque otro falló | La validación era todo o nada | Cada gráfico se valida por separado: los válidos se publican y el fallido va a su responsable | A+B |
| Contribuciones y horas en una sola columna | La regla de datos de Cherry no cubría unidades distintas | Regla "una consulta por unidad". El error lista cada serie con su unidad | B |
| El gráfico de horas pedido nunca se generó en 4 borradores | Se perdió la razón de Lime al salir otro gráfico, y se reutilizaron los datos anteriores | Se guarda la razón de Lime. No se reutilizan los datos mientras haya un gráfico pedido pendiente. La nota de reparación dice qué se reutilizó y por qué | A+B |
| El revisor repitió el mismo pendiente en cada borrador | Nadie le decía qué había cambiado | El pendiente indica cuántas veces se pidió y qué cambió desde el borrador anterior | B |

**Mecanismos C retirados o convertidos.**

| Mecanismo | Antes | Ahora |
|---|---|---|
| G1 (`fd0ff30`) | Rechazaba la primera negativa de Lime | Se quitó; Lime decide con los datos reales |
| H3 (`35bd974`) | Bloqueaba `submit_answer` hasta llamar a Cherry | Nota con la causa y el responsable |
| `chart_unfixable` | Detenía la reparación | Nota "misma evidencia, mismo fallo que el borrador N"; el límite de borradores sigue acotando |
| Reintento por disputa (`ca24431`) | Forzaba a Discovery a rejuzgar | Solo registro |
| Regex `LAYOUT_REQUEST` y `chart_omission_dropped` | Borraban observaciones del revisor | Se quitaron |
| `chart_layout_issue_dropped` | Borraba observaciones de diseño | Se quitó |
| Reasignar responsable Lime → Cherry | El código cambiaba el responsable | Se respeta el del revisor |
| Regla de gráficos de ZeroSugar ("nunca reportar…") | Prohibiciones | Solo hechos: quién elige, quién valida, cómo se lee cada campo |

**Se mantienen**, por ser tipo A o solo presentación:
- validación de cifras, citas y límites;
- rotación de ejes del heatmap;
- etiquetas de punto en burbujas;
- límite de borradores y reserva de presupuesto.

## 5. Costo (tokens y llamadas)

Todas las cifras de tokens son **solo entrada** (suma de `input_tokens` de cada llamada en el log). Antes la tabla
mezclaba entrada con entrada + salida. Espera 429 = suma de los reintentos 429 del log.

| Corrida (log) | Llamadas | Entrada | Salida | 429 | Espera 429 | Tiempo total |
|---|---|---|---|---|---|---|
| **Ronda 4** heatmap (`20261129_032433_ab9475a3ad90`) | 25 | 267.619 | 7.170 | 12 | 106,6 s | 204,8 s |
| **Ronda 4** burbujas (`..._031724` y `..._035039`) | 26 y 24 | 234.535 y 230.436 | 9.943 y 6.556 | 9 y 11 | 71 s y 88 s | 208 s y 199 s, parcial |
| **Ronda 9** heatmap 194458 (`20261130_004458_9d855f362a61`) | 13 | 99.720 | 3.093 | 2 | 8,9 s | 45,1 s |
| **Ronda 9** heatmap 195226 (`20261130_005226_ce8e15b5be54`) | 14 | 109.382 | 3.199 | 3 | 12,9 s | 50,4 s |
| **Ronda 9** burbujas 194606 (`20261130_004606_968e1917a142`) | 16 | 111.129 | 4.724 | 2 | 41,1 s | 93,5 s |

En la burbuja 194606, 41,1 s de 93,5 s fueron espera por 429 (2 reintentos: 6,0 s y 35,0 s). La fórmula de C1 (§2)
explica el segundo.

El criterio de la auditoría era: entrada ≤ 150k y 0-2 × 429 en una corrida de 25 llamadas. Los dos heatmaps cumplen en
entrada y tiempo; en 429 quedan en 2-3.

Efecto esperado de §4, **estimado, sin medición Live**:
- **Menos llamadas:**
  - −1 llamada de Lime por gráfico, al quitar G1;
  - −1 llamada de Discovery en ~7 de 10 corridas, al quitar el reintento forzado.
- **Más entrada:**
  - +300-600 tokens por fuente en Lime, por los datos calculados;
  - Discovery recibe la lista de trabajos ocultos. El "~60k caracteres" que se citó antes es el tope de una prueba
    offline (`test_discovery_phase3.py`, `RealDataTests`: `assertLess(len(payload), 4 * 15000)`,
    con datos de M32), no un tope de producción. El tamaño de la entrada para un equipo de 35 personas con 18 con
    trabajo oculto se midió (2026-11-30): el código revisa siempre 10 personas (5 seleccionadas y 5 por satisfacción),
    nunca las 35. Para M14, Q2 2026, la entrada del juicio es de 54.885 caracteres (~13,7k tokens); la lista de
    trabajos ocultos ocupa 295. Si crece, la palanca es el número de registros por persona, no esa lista.
- **Reparación de Discovery:** el reintento delta envía solo los hallazgos fallidos y sigue siendo 1 llamada como
  máximo.

## 6. Verificación y riesgos

**Pruebas offline.**
- Comando, desde `Agent_Echo/tests`:
  `PYTHONPATH=.. ../.venv/Scripts/python.exe -m unittest test_discovery_phase3 test_discovery_phase4
  test_discovery_phase6 test_ui_live_story test_visuals_rag test_workflow_scenarios test_cherry_chart_rules
  test_sentiment_workflow_repairs test_zero_sugar_charts test_agent_contracts test_discovery_t65_runners`
- 11 módulos, 237 pruebas: pasan 235, fallan 2.
- Las 2 fallas están en `test_agent_contracts`, `ZeroSugarContractTests`: esperan el texto anterior de
  `reviewer_note` y no se actualizaron.
- Antes de esa corrida se hicieron dos arreglos pequeños: `getattr` en `repair_round` (`original.py`) y la expectativa
  de `test_discovery_phase4`.
- Grafo actualizado. Sin llamadas Live.

**Riesgos que solo una prueba Live confirma.**
1. **Lime y el revisor sin las reglas C.** Sin G1, Lime puede volver a declinar por tamaño. Sin los descartes, el
   revisor puede volver a insistir en cambios de diseño. La defensa ahora es que ambos reciben datos correctos, no
   que el código los bloquee.
2. **Discovery con la lista de trabajos ocultos.** Hay que confirmar que encuentra a Jonah (Customer Renewals) desde
   el primer juicio. Con la regla nueva, 18 de 35 personas tienen al menos un trabajo oculto, porque cuentan las
   conversaciones comunes sin reconocimiento. El modelo debe distinguir cuáles importan.
3. **Gráficos con dos unidades.** Hay que confirmar que Cherry hace dos consultas y que el presupuesto alcanza: una
   corrida de la ronda 9 terminó por reserva de presupuesto.

**Para el demo.** Fallbacks completos: 194458 (heatmap, 45 s) y 194606 (burbujas, 93 s). Para un gráfico de líneas:
194826, 195526 o 200350 (denominador 35). Evitar 200855.

**Abiertos, sin arreglo.**
- No hay presupuesto compartido de tokens por minuto entre agentes y corridas. Es la causa de fondo de los 429.
- Los juicios de Discovery varían entre corridas idénticas.
- C4 sigue pendiente en Cherry y ZeroSugar.

## 7. Correcciones tras el veredicto del auditor (2026-11-30)

| # | Qué cambió en este documento |
|---|---|
| M1 | Se quitó "Promedio del equipo calculado sobre las 35 personas" como afirmación general. Se explica la corrida 200855 (denominadores 29/30/27), su causa y el arreglo B aplicado |
| M2 | §5 usa solo tokens de entrada, verificados en los logs (heatmap ronda 4: 267.619, no ~259k). Se añadió la espera por 429 de cada corrida |
| M3 | Fila C1: se describe la fórmula que había, (Retry-After + 0,5) × (intento + 1), con dos ejemplos, y la corrección a Retry-After + 0,5 |
| Menores | "7 mecanismos" pasa a 8 filas / 9 mecanismos nombrados; comando y 11 módulos de pruebas; conteo de corridas por ronda (UI vs. logs); fila C2; "~60k caracteres" es el tope de una prueba offline; línea "Para el demo" |

**Arreglos de código tras el veredicto** (sin prueba Live):
- **M1 (B).** `lime.py` `source_facts`: `roster_size` (del roster que Original ya arma para Discovery) y, por fuente,
  `denominator_values` y la nota de desajuste. `original.py` pasa el tamaño a Lime. Si Discovery está desactivado no
  hay roster y no aparece la nota.
- **M3.** `model.py`: espera = Retry-After + 0,5, sin multiplicador. Sin cabecera, y con el plazo de Discovery, sigue
  como antes.
- **Tamaño de Discovery** medido, como en §5.
- Pruebas: `test_visuals_rag`, `test_workflow_scenarios` (78) y `test_request_pacing` (17) pasan.

## 8. Ronda Live 10 y arreglos de causa raíz (2026-11-30)

Ronda 10 (15 preguntas, sobre `e1acfc3`): números correctos y denominador 35 en todas; burbuja completa; espera de 429 = cabecera + 0,5 s. Fallaron: heatmap 1 de 5, barras de Jonah 2 de 4, Discovery encontró a Jonah en 4 de 9 (1 de 4 con input idéntico). Detalle y causas: §13 del reporte de la ronda 4.

| Causa | Arreglo | Tipo |
|---|---|---|
| 606 de 606 llamadas sin razonamiento: la ruta Responses no recibía `reasoning_effort` | Razonamiento `low` para Discovery, Original y Lime (`AGENT_OVERRIDES`); error claro si Azure lo rechaza | Configuración |
| Lime comparaba 31 equipos con el límite de 12 series sin aplicar la orientación del código | Una sola función `heatmap_fit` para validar y para los facts; sin límites en el prompt de Lime | B |
| Cherry recortaba a 12 equipos ("aggregate if larger") | Excepción de heatmap desde las constantes | B |
| Reutilización de un rechazo de Lime sin llamarlo, corte por rechazo, salto del turno de Original, ruteo de dueños e instrucciones escritas por código | Quitados; Original recibe solo hechos (CHART FACTS) y decide | C quitado |
| Unidades mezcladas: `CHART_SHAPES` y "one query per chart" contra "one query per unit" | Borrado el texto del código; una sola regla en Cherry | B |
| Discovery: evidencia recortada, conteos sobre ítems recortados, sin mensajes del socio | Conteo sobre todos los registros; unidades completas con los mensajes del socio como contexto | A+B |

Pruebas de los módulos tocados: 196 + 79, todas pasan. Sin prueba Live.

## 9. Ronda Live 11 y rediseño de los datos del gráfico (2026-11-30)

Métricas con el mismo script (ronda 10 → ronda 11): completas 60% → 20%; gráficos entregados 79% → 30%; corridas al tope de 4 borradores 3 → 8; llamadas a Cherry 80 → 24; tokens de salida por corrida 5,7k → 9,5k (2,8k de razonamiento); 429 189 s → 73 s; Jonah como sujeto 38% → 100%. Detalle: §14 del reporte de rondas.

| Causa | Arreglo | Tipo |
|---|---|---|
| Original dejó de volver a pedir datos a Cherry (0 de 21): el rechazo de Lime quedó con dueño "Lime" | Lime declara `data_needed`; el código lo copia y el dueño pasa a Cherry; la nota dice "delega si los datos vienen de Cherry o Vanilla" | B |
| Lime solo podía graficar las filas tal como llegaban; 10 de 11 fallos tenían las filas correctas dentro | Operaciones `where`, `pivot`, `unpivot`, `select`, `sort` declaradas por Lime y ejecutadas por código antes de validar | A |
| Resultado cortado en 100 filas | `chart_rows` hasta 300, solo para Lime | A |
| Reglas de forma de Cherry contradictorias | Siempre filas largas; reglas de unidad, pivot y totales borradas | B |

Pruebas de los módulos tocados: 204, todas pasan. Sin prueba Live. Estimación sobre 33 corridas: 2-3 fallos (6-9%).

## 10. Ronda Live 12 y arreglos de lo que el usuario ve (2026-11-30)

Métricas con el mismo script (ronda 11, 10 corridas → ronda 12, 16 corridas, M14): completas 20% → 75%; gráficos entregados 30% → 86%; corridas al tope de borradores 8/10 → 4/16; tiempo medio 124 s → 87 s; llamadas por corrida 21,8 → 16,3; tokens de salida 9,5k → 6,7k; espera por 429 73 s (16) → 124 s (27). Pero el gráfico correcto fue visible para el usuario en 9 de 14 (5 fallos = 36%). Detalle: §15 del reporte de rondas.

| Causa | Arreglo | Tipo |
|---|---|---|
| 3 de 3 burbujas vacías: datos, spec de Lime y SVG del servidor eran correctos, pero la web (`Charts.tsx`) y el export CSV/Tableau (`chart_table` en `app.py`) dibujaban las filas sin `prep` | La web y los exports dibujan las filas posteriores al prep que Lime validó (`chart_export.drawn_rows`; el backend las adjunta a los gráficos que sirve a la UI). Requiere reiniciar el servidor | A |
| Heatmaps correctos (31×3, 84 celdas, suma 174) pero al tope de borradores: ZeroSugar leía y (color de celda) como un eje y solo veía metadatos de etiquetas; Original reformulaba el texto en vez de discutir | `chart_export.drawn_facts`: línea calculada por código de lo que dibuja cada gráfico (roles, conteos, suma), para el inventario de ZeroSugar y para Original cuando hay una corrección de Lime abierta y el gráfico no cambió desde un borrador previo | B |
| Línea mensual de Jonah (1 de 4 falló): ZeroSugar, Original y Lime creían que `FROM employees` era toda la empresa (la tabla solo tiene el equipo de 35) | Frase de alcance para ZeroSugar, Original y Lime: toda tabla SQL ya está restringida al equipo autorizado | B |
| Recognition (1 de 2 falló): al repetir la pregunta, Cherry reenviaba los mismos hechos sin SQL por la nota "Do not repeat a prepared calculation" | La nota de evidencia preparada pasa a ser referencia (ejecutar SQL si falta una forma o medida); a Original se le dice como hecho que Cherry no devolvió evidencia nueva | B+A |
| La llamada de apoyo de ZeroSugar omitía hallazgos en cerca de la mitad de los borradores (llamada `finding_missing` extra, ~6 s, ~3k tokens) | El esquema de apoyo exige una aserción por cada hallazgo | A |

Discovery no falló: Luca 9/9 y Zoe 9/9 (equipo); Jonah 7/7 (persona) y 5/9 (equipo; los 4 fallos son la selección: 5 plazas del modelo para ~7 candidatos de una sola señal); Cameron 7/9; el señuelo E1254 nunca; ~3 dudosos de ~30 reportados. El cambio de selección de Discovery NO se aplicó (decisión pendiente del usuario).

Esperado: 0 a 2 fallos de 14 gráficos; riesgo residual: que el revisor siga malinterpretando heatmaps. Cambios sin confirmar (commit) al escribir esto. Sin prueba Live.

## 11. Ronda Live 13 y bloqueos falsos del validador (2026-11-30)

Métricas con el mismo script (ronda 12 → ronda 13, 16 corridas cada una, M14): completas 75% → 81%; gráficos entregados 86% → 85%; tiempo medio 87 s → 81 s; llamadas por corrida 16,3 → 15,3; tokens de salida 6,7k → 6,2k; espera por 429 124 s (27) → 96 s (12). Gráfico ausente o con datos malos: 3 de 13 (23%; antes 36%); contando los que se veían mal, 5 de 13. Detalle: §16 del reporte de rondas.

| Causa | Arreglo | Tipo |
|---|---|---|
| El validador rechazaba una burbuja correcta porque su `unit` nombraba varias unidades (la corrida "que no terminaba", 226 s) | Scatter y burbuja no pasan el control de varias unidades sobre `unit` | A |
| Una columna llamada `metric` se rechazaba aunque sus dos series fueran conteos | Una columna de medidas falla solo si sus etiquetas no comparten una unidad reconocida | A |
| Lime rechazó 4 veces "total de Jonah vs promedio por persona" como unidades distintas | Frase para Lime: el total de una persona y el promedio por persona son la misma unidad | B |
| El promedio del equipo incluía trabajo en el propio equipo (5,74 en vez de 4,97) | Cherry y ZeroSugar: la línea de comparación usa los mismos filtros que la medida | B |
| Heatmap ilegible, "(n=null)", decimales largos, burbuja sin títulos de ejes, etiquetas encimadas | Ajustes de pantalla en `Charts.tsx` | A |
| El aviso de inicio de Discovery mostraba solo la última corrida (una pregunta de Jonah) | El aviso usa la última corrida de equipo y nombra su pregunta; en preguntas de una persona se explica que solo se revisó a esa persona | A |
| Jonah perdido en la selección de equipo (7 de 14 en dos rondas) | La tabla de selección suma `informal_threads_with_partner_reply`; la selección subió de 5 a 8 en la ronda 13 y el usuario la devolvió a 5 tras la ronda 14 (§12) | B |

Discovery no falló: equipo Luca 5/5, Zoe 5/5, Jonah 2/5, Cameron 3/5, señuelo nunca, 3 dudosos de 18; persona Jonah 11/11.

Esperado: 0 a 2 fallos de 13 gráficos. Cambios sin commit al escribir esto. Sin prueba Live; reiniciar el servidor.

## 12. Ronda Live 14 (2026-12-01)

Métricas con el mismo script (ronda 13, 16 corridas → ronda 14, 14 corridas, M14): completas 81% → 93%; gráficos entregados 85% → 100%; tiempo medio 81 s → 72 s; llamadas por corrida 15,3 → 14,1; tokens de salida 6,2k → 5,7k; espera por 429 por corrida 6,0 s → 2,7 s. Detalle: §17 del reporte de rondas.

| Causa | Arreglo | Tipo |
|---|---|---|
| Heatmaps correctos que gastaban 4 borradores: ZeroSugar leía `y_label` como eje y Lime terminaba llamando "Month" a la leyenda de color | ZeroSugar ve los heatmaps con `column_title`, `row_category` y `color_legend`; el esquema de Lime describe cada campo por su papel | A |
| Beneficios esperados de las propuestas calificados como sin evidencia (~6 borradores) | ZeroSugar: un beneficio esperado, dicho como esperado, es una suposición, no un hecho observado | B |
| Un promedio correcto (4,97 / 57,89) cuestionado por no filtrar el equipo | La frase de comparación pide los mismos filtros de trabajo y aclara que el roster ya es el equipo | B |

Burbujas: datos y dibujo correctos (31 puntos), pero difíciles de leer; no se cambió. Discovery no falló: Luca, Zoe y Jonah 6/6 en equipo, Cameron 5/6, señuelo nunca, Anya válida no plantada; Jonah 8/8 en preguntas personales. La selección vuelve a 5 personas por decisión del usuario; se mantiene la columna nueva. Cambios sin commit al escribir esto. Sin prueba Live.

## 13. Ronda Live 15 (2026-12-01)

Métricas con el mismo script, separadas por tipo de pregunta (ronda 14 → ronda 15): preguntas de Jonah 100% → 100% completas, 60 s → 37 s, 55k → 38k tokens de entrada; preguntas de equipo 83% → 90% completas, 87 s → 93 s (mediana 69 s), 131k → 100k tokens de entrada, 429: 11 → 1. Gráficos pedidos entregados: 100% en ambas. Detalle: §18 del reporte de rondas.

| Causa | Arreglo | Tipo |
|---|---|---|
| Una llamada de Discovery esperó 120 s sin respuesta del proveedor y se marcó como presupuesto | Límite de 45 s por intento, un reintento si queda tiempo y llamadas; el segundo timeout queda como `failed_provider` | A |
| ZeroSugar pedía un solo gráfico combinado cuando Lime había separado por unidad (3-4 borradores) | ZeroSugar ve `chart_reason` (la razón de Lime) y juzga si los gráficos juntos responden la pregunta | B |

Heatmaps correctos en 1 borrador. Burbujas: datos correctos pero ilegibles (sin nombre de equipo en el tooltip); no se cambió. Discovery no falló: Jonah 9/10 en equipo con 5 elegidos, 5/5 en persona. Sin prueba Live.
