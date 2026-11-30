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
  - Rondas 5 a 9: 8, 13, 11, 8 y 10 corridas.
  - La ronda 4, de 9 corridas, es la que auditó la auditoría.
  - Cada ronda la analizaron 2 o 3 agentes contra los logs, y cada arreglo es general: no depende de una persona ni de
    una pregunta.
- **Lo que quedó resuelto en Live.**
  - Heatmap completo: 31 equipos × 3 meses, 84 celdas, suma 174, en 45-50 s. Antes salía un "top 12" o quedaba
    parcial, en ~205 s.
  - Burbujas completas con los 31 equipos etiquetados.
  - Histograma con bins iguales, incluidos los vacíos.
  - Promedio del equipo calculado sobre las 35 personas.
  - Cifras de Jonah correctas en todas las corridas desde la ronda 7. En la ronda 6, un promedio del equipo usó otros
    filtros: 5,74 en vez de 4,97.
  - Discovery dejó de caerse por 429.
- **Cambio de criterio en la última ronda.** El dueño del proyecto fijó una regla de diseño (§4): el código revisa
  hechos o informa al modelo, pero nunca decide por él. Se retiraron o convirtieron 7 mecanismos que la violaban,
  incluidos 2 aplicados después de la auditoría (G1 y H3).
- **Pendiente.** Los cambios de §4 no tienen prueba Live todavía.

## 2. Recomendaciones de la auditoría: estado

| # | Recomendación | Estado | Dónde |
|---|---|---|---|
| C1 | Esperar Retry-After + 0,5 s sin suelo de 5 s | Aplicada, con espera creciente por intento: un tope plano gastaba los reintentos en menos de 10 s | `fd0ff30`, `model.py` |
| C2 | Un fact por fila, no por celda | Aplicada como vista agrupada por fila. Se conservan todos los ids, porque un tope de 24 podía ocultar la fila citada | `fd0ff30`, `grounding.py` |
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

| Medida | Ronda 4 (auditoría) | Ronda 9 |
|---|---|---|
| Heatmap | 25 llamadas, ~259k tokens de entrada, 12 × 429, 205 s | 13-14 llamadas, 103-113k tokens, 2-3 × 429, 45-50 s |
| Burbujas | ~200 s, parcial | 16 llamadas, 116k tokens, 2 × 429, 93 s, completo |

El criterio de la auditoría era: input ≤ 150k y 0-2 × 429 en una corrida de 25 llamadas. El heatmap cumple en tokens y
tiempo; en 429 queda en 2-3.

Efecto esperado de §4, **estimado, sin medición Live**:
- **Menos llamadas:**
  - −1 llamada de Lime por gráfico, al quitar G1;
  - −1 llamada de Discovery en ~7 de 10 corridas, al quitar el reintento forzado.
- **Más entrada:**
  - +300-600 tokens por fuente en Lime, por los datos calculados;
  - Discovery recibe la lista de trabajos ocultos. En la prueba con datos reales quedó en ~60k caracteres, el tope
    de la prueba.
- **Reparación de Discovery:** el reintento delta envía solo los hallazgos fallidos y sigue siendo 1 llamada como
  máximo.

## 6. Verificación y riesgos

**Pruebas offline.**
- 11 módulos, 237 pruebas: pasan 235.
- Fallan 2 en `test_agent_contracts`. Esperan la nota del revisor sin el texto nuevo de repeticiones y no se
  actualizaron.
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

**Abiertos, sin arreglo.**
- No hay presupuesto compartido de tokens por minuto entre agentes y corridas. Es la causa de fondo de los 429.
- Los juicios de Discovery varían entre corridas idénticas.
- C4 sigue pendiente en Cherry y ZeroSugar.
