# Spec: Prexiopá Lite

> **Estado:** Borrador para revisión · **Fecha:** 2026-10-24
> **Reemplaza a:** el plan de sprints de `CLAUDE.md` (Sprints 1–7)
> **Plataforma destino:** Cloudflare Workers + D1 (sale Supabase)

---

## 1. Problema

Prexiopá v0 se dejó de usar. Hay dos causas, y ninguna es la calidad del código:

1. **Registrar una compra cuesta demasiado.** Cada producto pide buscar o escanear, abrir un modal y llenar precio, cantidad, tienda, ITBMS y promociones. Una compra de 30 productos se traduce en más de 150 interacciones.
2. **El esfuerzo se fue a una comunidad que no existe:** contribuciones, moderación, roles, reputación, analytics de admin y promociones colaborativas. Eso suma ~53k líneas de TS, 17 tablas y 54 RPCs para un solo usuario.

## 2. Objetivo

Que registrar una compra tome **menos de 30 segundos y sin escribir nada**, aprovechando la factura electrónica (CAFE) de la DGI. Con ese historial se responde una sola pregunta:

> **"¿Cuánto pagué por esto la última vez, y dónde estaba más barato?"**

### Métricas de éxito (personales, a 60 días del deploy)

- Registro al menos el 80 % de mis compras de supermercado.
- La mediana del tiempo entre escanear el QR y tener la compra guardada es ≤ 30 s.
- Uso la consulta de precio en tienda al menos 1 vez por semana.

Si a los 60 días no se cumplen, se archiva el proyecto sin culpa.

## 3. Alcance

### En alcance (v1)

| ID | Funcionalidad | Prioridad |
|---|---|---|
| F1 | Importar una compra desde el QR o el CUFE de la factura electrónica | Must |
| F2 | Historial de compras (lista + detalle) | Must |
| F3 | Consulta de precio de un producto (escaneo de código de barras o búsqueda) | Must |
| F4 | Compra manual mínima (fallback para tiendas sin factura electrónica) | Should |
| F5 | Nombrar y vincular productos entre tiendas | Should |
| F6 | Resumen de gasto mensual | Could |
| F7 | Instalable en el teléfono (manifest PWA, sin modo offline) | Could |
| F8 | Exportar compras y líneas a CSV (descarga manual) | Could |
| F9 | Contenido del producto y precio por unidad de medida (**después del día 60**) | Could |

### Fuera de alcance (explícito)

Lo siguiente **no se construye**. Si un agente lo propone, la respuesta es no:

- Contribuciones, moderación, roles, reputación, leaderboard y panel de admin.
- Modelado de promociones (7 tipos), cupones y cartillas. Se reemplaza por el **precio efectivo** (ver §5.3).
- Entrada manual de ITBMS. El ITBMS se **lee de la factura** y no se pide al usuario.
- Listas de compra para planificar.
- Favoritos, alertas de precio, perfil y página de settings.
- Registro con email/contraseña, verificación de email y reset de contraseña.
- Toggle de dark mode (se usa `prefers-color-scheme`).
- Modo offline, push notifications, SEO, sitemap y analytics de terceros.

## 4. Flujos y criterios de aceptación

### F1 — Importar compra desde la factura

**Flujo:** Inicio → "Escanear factura" → cámara → preview → "Guardar" → detalle de la compra.

- **CA1.1** Con la cámara abierta, al apuntar al QR de una factura CAFE válida, el preview aparece sin que el usuario toque nada más. Debe funcionar con QR de alta densidad, que el escáner actual ya maneja.
- **CA1.2** Si la cámara falla, se puede pegar el CUFE o la URL del QR en un campo de texto y el resultado es el mismo.
- **CA1.3** El preview muestra la tienda (nombre según la DGI), fecha, total, número de líneas y la lista de líneas con descripción, cantidad y total de línea.
- **CA1.4** Al guardar, se crea la compra con todas sus líneas. Si el RUC del emisor no existe en `stores`, la tienda se crea automáticamente.
- **CA1.5** Si el CUFE ya fue importado por el usuario, no se duplica la compra: se muestra "Ya importaste esta factura" con un enlace a ella.
- **CA1.6** Si la DGI no responde o devuelve un formato desconocido, se muestra un error con el CUFE visible y la opción "Reintentar". No se guarda nada parcial. Si la DGI no tiene la factura, el mensaje sugiere esperar y reintentar solo si la fecha del CUFE es de hoy o ayer (hora de Panamá); si es más vieja, muestra la fecha de emisión y no sugiere esperar.
- **CA1.7** Las interacciones entre abrir la cámara y ver la compra guardada son, como máximo, **2 taps**: "Escanear" y "Guardar".
- **CA1.8** Cada compra importada guarda `scan_ms`: los milisegundos entre que el cliente detecta el QR (o se envía el CUFE pegado) y que el usuario toca "Guardar". Se mide en el cliente con `performance.now()` (reloj monotónico, así el desfase del reloj del teléfono no afecta) y viaja en el body de `POST /api/purchases/cafe`. Incluye la espera de la DGI y el tiempo que el usuario mira el preview, porque eso es lo que vive en la caja. No se sobrescribe si la compra ya existía (CA1.5). Si falta, queda en `NULL` y no cuenta para la métrica.
- **CA1.9** El escáner (QR de F1 y códigos de barras de F3/F4) elige una cámara que enfoque de cerca. En el iPhone 13 Pro, la cámara 1x que abre `facingMode: 'environment'` no enfoca a menos de ~20 cm, y a media distancia el QR de la DGI ocupa pocos píxeles: se pasaban 10 s o más intentando leer. Es una fricción de uso (afecta `scan_ms`, CA1.8): entra por la regla de la Fase 5.
  - Se pide resolución `ideal` 1920 × 1080 (sin `exact`: cada teléfono da la que puede).
  - Después del permiso se listan las cámaras traseras y se prefiere, en este orden, la virtual **triple**, la **dual wide** y la **dual**. En iOS 17+ las virtuales cambian solas al gran angular (macro) al acercarse. Los nombres los traduce Safari, por eso se buscan por palabras ("triple", "dual", "wide"/"gran") que sirvan en inglés y en español. Sin ninguna, se queda la cámara de `facingMode`.
  - Si hay más de una cámara trasera, debajo del video hay un botón "Cambiar cámara" que las alterna y muestra el nombre de la activa.
  - La cámara elegida, automática o con el botón, se recuerda en `localStorage` del dispositivo (preferencia por visor, no dato del usuario). Si la guardada ya no existe, se borra y se vuelve a elegir. Sin almacenamiento, se elige cada vez.
  - Safari no expone enfoque ni zoom en `getUserMedia`: no hay "tocar para enfocar".
  - ✅ Verificado por el dueño en su iPhone 13 Pro (2026-11-07): el escáner funciona bien con la cámara elegida.
- **CA1.9** En cualquier estado posterior al escaneo (consultando la DGI, error, "Ya importaste esta factura" y preview) hay un "Cancelar" que vuelve al inicio sin guardar nada. Mientras se está guardando no se muestra.

### F2 — Historial de compras

- **CA2.1** La lista muestra las compras ordenadas por fecha descendente, cada una con tienda, fecha, total y número de líneas.
- **CA2.2** El detalle muestra las líneas y el desglose de la factura: subtotal, ITBMS por tasa, descuentos y total, todo tal como viene en la factura.
- **CA2.3** Se puede eliminar una compra (pidiendo confirmación).
- **CA2.4** La lista pagina o hace scroll infinito sin degradarse con 500 compras o más.
- **CA2.5** El detalle muestra el **número de artículos** de la compra, para compararlo con el ticket impreso mientras se corrigen cantidades (CA5.5, CA5.9). Cada línea en unidades suma su cantidad vigente (de la factura, inferida o corregida); una línea pesable, o con cantidad no entera, suma 1. No es el número de líneas. Se calcula en el cliente con las líneas del detalle: no cambia la API. Es una fricción de uso: entra por la regla de la Fase 5.

### F3 — Consulta de precio

**Flujo:** Inicio → "¿Cuánto cuesta?" → escanear código de barras o escribir texto → resultado.

- **CA3.1** Al escanear un EAN/UPC, se muestran todas las veces que compré ese producto: tienda, fecha y **precio efectivo unitario**. Si la cantidad de esa línea no es confiable (§10.6), se muestra el **precio pagado por la línea**, marcado como tal, y no entra en el "más bajo" de CA3.2.
- **CA3.2** Arriba se destaca el último precio pagado y el precio más bajo de los últimos 90 días, cada uno con su tienda.
- **CA3.3** La búsqueda por texto encuentra coincidencias parciales en el nombre del producto y en la descripción de la línea de factura (por ejemplo, "leche estrella" encuentra "LECHE ESTRELLA AZUL 1L").
- **CA3.4** Si no hay resultados, se muestra "Aún no has comprado esto". No se ofrece crear el producto.
- **CA3.6** Al escanear (o teclear) una **etiqueta de balanza** (prefijo `2` de circulación restringida, §10.2) en F3 o en la compra manual, se busca el ítem por el número de producto que trae la etiqueta, comparándolo sin ceros a la izquierda contra `store_items.code`. La etiqueta no se guarda como código de barras: CA5.7 la rechaza con un mensaje que explica esto. Es una fricción de uso: entra por la regla de la Fase 5. Formatos (§10.7):
  - EAN-13 `2 PPPPPP VVVVV C` (PriceSmart: `2 086621 01506 5`, V = peso): producto = 6 dígitos. La factura trae el número de ítem (`86621`).
  - UPC-A `2 PPPPP VVVVV C`, que el escáner puede devolver como EAN-13 con un `0` delante (Don Antonio: `0 202899 006792`, V = precio): producto = 5 dígitos. La factura trae la etiqueta sin dígito verificador y con V en ceros (`20289900000`).
  - No se valida el dígito verificador: lo que identifica el ítem es el número de producto, y así funciona aunque el usuario teclee la etiqueta con el peso en ceros.
  - El número de producto es de la tienda, no universal: puede coincidir con un código de otra cadena. Los resultados muestran la tienda.
- **CA3.5** El historial se ve como lista. Un sparkline en SVG inline es opcional. **No se usa Recharts.**

### F4 — Compra manual (Should)

- **CA4.1** Primero se elige la tienda (con autocompletado sobre las existentes, o creando una nueva solo con nombre).
- **CA4.2** Cada línea pide solo **producto, cantidad y total de línea pagado**. El producto se escanea, se busca o se escribe como texto libre. No hay campos de ITBMS ni de promoción.
- **CA4.3** Agregar una línea toma ≤ 3 interacciones después de elegir el producto.
- **CA4.4** Una compra manual queda en el mismo historial que las importadas, marcada como "Manual".
- **CA4.5** La compra manual registra **fecha y hora** (hora de Panamá); el formulario usa la hora actual por defecto. Desde el detalle se pueden cambiar las dos (es fácil olvidarlo al crearla). Un cliente que manda solo la fecha la guarda a mediodía. Cambia el historial, el resumen mensual y la ventana de precios de F3; no admite fechas ni horas futuras (con unos minutos de tolerancia por el reloj del teléfono). Las facturas importadas **no** se pueden editar: su fecha es la de la DGI, y el intento responde 409.
- **CA4.6** Al agregar una línea con un producto ya existente (elegido por búsqueda), se le puede agregar el código (escaneándolo o tecleándolo) antes de agregar la línea, no solo cuando el producto entra escaneado. El código queda en el ítem de esa tienda (`store_items.code`) con las reglas de CA5.8. Es una fricción de uso: entra por la regla de la Fase 5.
- **CA4.7** El **total pagado** de una línea de compra manual se puede corregir desde el detalle de la compra, igual que su cantidad (CA5.9). El total incluye el ITBMS, porque es lo que se pagó; el ITBMS no se captura por separado (§3). Al cambiarlo, se recalculan el precio unitario de la línea (con la cantidad vigente) y el total de la compra. Las líneas de una compra importada responden 409: su total es el de la DGI. Es una fricción de uso: entra por la regla de la Fase 5.

### F5 — Nombrar y vincular productos (Should)

- **CA5.1** Desde una línea de factura se puede asignar un nombre legible (por ejemplo, "LCH EST AZ 1L" → "Leche Estrella Azul 1 L").
- **CA5.2** Se pueden vincular ítems de tiendas distintas al mismo producto para que F3 los compare.
- **CA5.3** Si el código de la línea, normalizado según el `code_format` de la tienda (§10.2), es un GTIN válido, el vínculo con `products` se hace automáticamente.
- **CA5.4** Se puede editar el nombre visible de una tienda. La DGI entrega la razón social (por ejemplo, "Inmobiliaria Don Antonio, S.A."), no el nombre comercial.
- **CA5.5** En el detalle de una compra de una tienda con cantidades no confiables (§10.6), cada línea permite corregir la cantidad con "+ / −" (1 tap por unidad) o, si es pesable, anotar el peso. Es opcional: la compra queda guardada aunque no se corrija nada.
- **CA5.6** Las cantidades inferidas (§10.6) se muestran marcadas como "inferida" y se pueden corregir igual que en CA5.5.
- **CA5.9** Una cantidad en unidades que el usuario ya confirmó o corrigió (`quantity_source = 'user'`) se puede **teclear**: tocarla abre un campo numérico con el valor actual, que acepta enteros de 1 a 10 000, con "OK" y cancelar (✕ o Escape). El primer toque sobre una cantidad sin confirmar o inferida sigue confirmándola (1 tap, CA5.5). Así, 18 unidades son 4 interacciones (confirmar, tocar, teclear, OK) en vez de 17. El peso de los pesables ya se teclea. No cambia la API: `PATCH /api/purchase-lines/:id` ya acepta cualquier cantidad. Es una fricción de uso (§10.7, IRBESARTAN): entra por la regla de la Fase 5.
- **CA5.7** Se puede agregar el código de barras a un producto, o a un ítem que aún no tiene producto, ya creados (escaneándolo o tecleándolo) desde su pantalla de precios. Es una fricción de uso: entra por la regla de la Fase 5 sin excepción. El código se valida como GTIN (dígito verificador; los de peso variable se rechazan, §10.2) y se normaliza a GTIN-13.
  - Un ítem sin producto crea uno con su descripción y ese GTIN, y se vincula con `link_source = 'user'`. Si ya existe un producto del usuario con ese GTIN, el ítem se vincula a él.
  - Un producto sin GTIN lo recibe. Si ya tiene uno, responde 409.
  - Si el código ya es de **otro** producto, responde 409 con ese producto y **no** se fusionan solos; el usuario vincula desde F5.
  - No se modifica `store_items.code`: es el código que imprime la tienda y lo usa el emparejamiento con sus facturas.
- **CA5.8** Un producto puede tener código de barras (`products.gtin`, CA5.7) **y** un código interno por tienda (`store_items.code`). En la pantalla de precios, cada ítem muestra su código de tienda. Es una fricción de uso: entra por la regla de la Fase 5.
  - Solo es editable en ítems que no vienen de ninguna factura importada (todas sus líneas son de compras manuales). Los de factura responden 409: su código lo pone la DGI y lo usa el emparejamiento.
  - El código son 1 a 14 dígitos (hay tiendas con códigos de 3, como "480"); vacío lo quita. En un ítem manual el código no lo marca como pesable: la regla de PLU de §10.2 solo aplica a códigos de factura.
  - Si otro ítem de la misma tienda ya tiene ese código, responde 409 con ese ítem y no se fusionan solos.
  - Después del cambio se aplican los vínculos automáticos por GTIN (CA5.3) igual que al importar.

### F6 — Resumen mensual (Could)

- **CA6.1** Muestra el total gastado por mes en los últimos 12 meses y el total por tienda del mes actual.

### F8 — Exportar a CSV (Could)

**Para qué:** alimentar el proyecto de finanzas personales del dueño (Claude Cowork sobre una carpeta de iCloud) con el **detalle** de las compras de supermercado. **No sustituye a los estados de cuenta:** las mismas compras aparecen como cargos de tarjeta, así que sumar ambas fuentes cuenta el gasto dos veces. Prexiopá aporta qué se compró, no cuánto se gastó en el mes.

**Flujo:** Inicio → "Exportar" → dos enlaces de descarga → "Guardar en Archivos" → carpeta de iCloud. Es manual: no hay token, script ni sincronización.

- **CA8.1** `GET /api/export/compras.csv` y `GET /api/export/lineas.csv` responden con `Content-Disposition: attachment` y los nombres fijos `prexiopa-compras.csv` y `prexiopa-lineas.csv`. Se descargan con un enlace normal, que usa la sesión existente. Cada descarga es un **snapshot completo** de los datos del usuario, sin paginar ni filtrar por fecha.
- **CA8.2** `compras.csv` tiene una fila por compra, ordenada por fecha ascendente, con estas columnas:
  `id_compra, fecha, emitida_utc, tienda, ruc, sucursal, origen, subtotal, itbms, descuento, total, pagado, cufe`
  - `fecha` es la fecha local de Panamá (`YYYY-MM-DD`); `emitida_utc` es el ISO-8601 guardado.
  - `tienda` es el nombre visible (§5.2, `display_name` o, si no hay, `legal_name`); `ruc` y `sucursal` van vacíos en compras manuales.
  - `origen` es `cafe` o `manual`.
  - Los montos salen del **encabezado** de la factura, no de la suma de las líneas (§10.3).
  - En una compra manual `subtotal` e `itbms` van **vacíos**, no en `0.00`: una compra manual no captura ITBMS (§3) y el subtotal es `total − ITBMS`. Vacío significa "no se sabe"; `0.00` significaría "exenta".
- **CA8.3** `lineas.csv` tiene una fila por línea, ordenada por fecha de la compra y luego `linea`, con estas columnas:
  `id_compra, linea, fecha, tienda, codigo, descripcion, producto, cantidad, cantidad_origen, cantidad_confiable, es_pesable, precio_lista, descuento, total_linea, tasa_itbms, itbms`
  - `producto` es el nombre del producto vinculado (F5) o vacío.
  - `cantidad_origen` es `invoice`, `inferred` o `user` (§10.6). `cantidad_confiable` (`si`/`no`) aplica la regla de §5.3, la misma que usa F3, con una sola implementación compartida. Así Cowork no calcula precios unitarios falsos con las cantidades de Inmobiliaria Don Antonio.
  - `total_linea` incluye ITBMS y es lo realmente pagado (§5.3). `tasa_itbms` va en porcentaje (`7`).
  - En las líneas de una compra manual `tasa_itbms` e `itbms` van vacíos, por la misma razón.
  - `id_compra` une ambos archivos. Los totales de la compra **no** se repiten en las líneas, para que sumar `total_linea` no duplique nada.
- **CA8.4** Formato: UTF-8 con BOM, separador coma, saltos `CRLF` y comillas según RFC 4180. Montos en dólares con 2 decimales y punto decimal, sin separador de miles, formateados desde los centavos con aritmética entera (nunca con floats). `cantidad` lleva hasta 3 decimales, sin ceros sobrantes.
- **CA8.5** Los textos que vienen de la DGI (`descripcion`, `tienda`, `sucursal`, `producto`) que empiezan con `=`, `+`, `-`, `@`, tabulador o retorno de carro se prefijan con `'`, para que una hoja de cálculo no los interprete como fórmula. Los montos negativos no se tocan.
- **CA8.6** Privacidad: el export **nunca** incluye `raw_json`, datos del receptor, correos ni identificadores de otros usuarios (§10.5). Solo exporta los datos del usuario autenticado.
- **CA8.7** Con una cuenta sin compras, ambos archivos se descargan solo con la fila de encabezados. Con 500 compras y sus líneas, la descarga completa y se prueba con datos sintéticos; si no cumple el p95 de §6.6 queda excluida de ese presupuesto, igual que el preview CAFE.

**Fuera de alcance de F8:** exportación automática o programada, tokens de API, categorías de gasto (Cowork clasifica a partir de `descripcion`), filtros por rango de fechas, otros formatos y la forma de pago de la factura. Esta última habría que agregarla al parser (hoy no se guarda) y solo vale la pena si hace falta para conciliar con los estados de cuenta.

**Tests:** aislamiento entre usuarios para ambos endpoints en `test/isolation.test.ts`; fixtures con descuentos, líneas inferidas, compra manual, una descripción con `=`/`"`/coma y una tienda `always_one`.

### F9 — Contenido del producto y precio por unidad de medida (Could) — ⏸ después del día 60

> **Propuesta (2026-11-06).** No se implementa durante la Fase 5: es una función nueva (cambia el esquema y agrega UI) y no entra por la regla de fricciones. Se evalúa en la decisión del día 60 (§7, Fase 5) y solo se construye si el proyecto sigue.

**Para qué:** comparar presentaciones distintas de un mismo producto ("Arroz X 2 kg" contra "Arroz X 5 lb", o un six-pack contra latas sueltas) por lo que cuesta cada gramo, mililitro o unidad, y no solo por el precio del empaque. Responde la segunda mitad de la pregunta de §2 ("¿dónde estaba más barato?") cuando las presentaciones no son iguales.

**Flujo:** pantalla de precios de un producto (o de un ítem sin producto) → "Contenido" → paquetes × contenido + unidad → guardar. Es opcional y nunca se pide al importar (F1) ni en la compra manual (F4), para no sumar interacciones al registro (§2).

- **CA9.1** El contenido es del **producto** (`products`), no de la línea ni del ítem de tienda: cada presentación es un producto distinto. Se captura como **paquetes × contenido por paquete + unidad** ("6 × 355 ml", "1 × 2 kg", "1 × 30 u"). Paquetes es 1 por defecto. Vacío lo quita.
- **CA9.2** Unidades de entrada: `g`, `kg`, `oz`, `lb` (masa); `ml`, `L`, `fl oz` (volumen); `u` (unidades: tabletas, rollos, huevos). Se guarda normalizado a la unidad base (`g`, `ml` o `u`) como **entero**, redondeado al más cercano (16 oz → 454 g). Solo se aceptan valores > 0, hasta 1 000 000 en unidad base y hasta 999 paquetes.
- **CA9.3** Un ítem sin producto crea uno con su descripción y ese contenido, vinculado con `link_source = 'user'`, igual que CA5.7.
- **CA9.4** Contenido total = `pack_count × net_amount`. Con contenido y cantidad confiable (regla de §5.3, la misma implementación compartida), cada línea muestra:
  - **Precio por unidad de medida:** por kg (masa), por L (volumen) o por unidad (`u`).
  - **Rendimiento por dólar:** g, ml o unidades por $1.
  - Las dos cifras salen de una sola función pura sobre `line_total_cents`, `quantity` y el contenido total, y se redondean solo al final (el precio a centavos; el rendimiento a enteros en g/ml y a 1 decimal en `u`). Nunca se guardan: se calculan al leer.
- **CA9.5** Si la cantidad **no** es confiable (tienda `always_one` sin corregir, §10.6), la línea no muestra precio por unidad de medida y no entra en ninguna comparación por unidad. Así no aparecen precios por gramo falsos con las cantidades de Inmobiliaria Don Antonio.
- **CA9.6** Las líneas **pesables** con peso conocido (§10.6) ya tienen precio por kg (`line_total_cents / quantity`) y lo muestran en la misma columna sin necesitar contenido. Así el queso de la balanza se compara contra el queso empacado de 400 g. En un pesable, el contenido del producto se ignora.
- **CA9.7** En la pantalla de precios (F3), junto a CA3.2 se muestra el precio por unidad de medida del último precio y del más bajo de 90 días, si lo tienen.
- **CA9.8** En los resultados de búsqueda de F3 (CA3.3), cada producto con contenido muestra su precio por unidad de medida más reciente comparable. Los resultados se pueden ordenar por ese precio. Al ordenar, solo se comparan resultados con la **misma dimensión** (masa, volumen o unidades). Los de otra dimensión o sin contenido van al final, sin ranking. Nunca se compara g contra ml.
- **CA9.9** `lineas.csv` (F8) agrega al final dos columnas: `contenido` (contenido total del producto vinculado, en unidad base) y `unidad_contenido` (`g`, `ml` o `u`). Van vacías si la línea no tiene producto o el producto no tiene contenido. Se agregan al final para no romper a quien lea por posición.

**Modelo:** tres columnas nullable en `products` (§5.2), en una migración aditiva compatible con la versión anterior del Worker. Las tres van juntas: o todas `NULL` o todas con valor (`CHECK`).

**API:** `PUT /api/catalog/products/:id/content` y `PUT /api/catalog/items/:id/content`, con el mismo patrón que `/barcode` (CA5.7). Body `{ packCount, amount, unit }` o `null` para quitarlo. La lectura de producto, la búsqueda y el historial de precios incluyen el contenido y las cifras de CA9.4.

**Fuera de alcance de F9:**
- Prellenar el contenido desde la descripción de la factura ("LECHE ESTRELLA AZUL 1L"). Don Antonio trunca a 18 caracteres y "CREMA 400" no dice si son g o ml. Se reconsidera si escribirlo a mano resulta una carga.
- Agrupar presentaciones en "familias" o "variantes". La comparación entre presentaciones se hace con la búsqueda por texto (CA9.8), sin una entidad nueva.
- Conversión entre dimensiones (densidad) y unidades por categoría (precio por lavada, por pañal).
- Mostrar el contenido en la unidad en que se tecleó: se muestra normalizado (454 g, no 16 oz).
- Pedir el contenido durante la importación o la compra manual.

**Tests:** función pura de cálculo (redondeo, packs, pesables, cantidad no confiable y dimensiones distintas); validación y normalización de unidades; endpoints de contenido en `test/isolation.test.ts`; orden de búsqueda con dimensiones mezcladas; columnas nuevas de `lineas.csv`.

## 5. Modelo de datos (D1 / SQLite)

### 5.1 Reglas

- **Dinero en enteros de centavos** (`*_cents INTEGER`). Nunca `REAL` para montos.
- Cantidades en `REAL`, porque hay productos por peso (1.234 kg).
- IDs en `TEXT` (UUID v7 o ULID, generados en el Worker).
- Fechas en `TEXT` ISO-8601 UTC.
- **D1 no tiene RLS.** Toda tabla con datos de usuario lleva `user_id`, y **toda** query la filtra (ver §6.4).

### 5.2 Tablas

```text
users          id, email UNIQUE, catalog_version, created_at
               -- catalog_version: reglas de catálogo ya aplicadas a sus datos

stores         id, ruc UNIQUE NULL, dv, legal_name, display_name NULL,
               code_format ('gtin'|'gtin_no_check'|'internal'),
               quantities ('reliable'|'always_one'), configured_by_user, created_at
               -- quantities: si la cadena manda la cantidad real o siempre 1 (§10.6)
               -- configured_by_user: el usuario corrigió code_format/quantities y la detección ya no los cambia
               -- una fila por CADENA (RUC), no por sucursal (ver §10)
               -- ruc NULL solo para tiendas creadas a mano (F4)

products       id, user_id, name, gtin NULL, created_at
               UNIQUE(user_id, gtin)
               -- producto "canónico" del usuario, el que F3 compara entre tiendas
               -- gtin: GTIN-13 normalizado (§10.2)
               -- F9 (después del día 60, aún no existen): pack_count INTEGER NULL,
               --   net_amount INTEGER NULL, net_unit ('g'|'ml'|'u') NULL;
               --   las tres NULL o las tres con valor (CA9.1, CA9.2)

store_items    id, user_id, store_id, code NULL, description, product_id NULL,
               link_source ('auto'|'user') NULL, is_weighed (0|1), weighed_by_user NULL, created_at
               UNIQUE(user_id, store_id, code)
               -- cómo llama cada tienda a un producto (texto y código de la factura)
               -- link_source: 'auto' = vínculo por GTIN (CA5.3); 'user' = el usuario vinculó o desvinculó
               -- is_weighed: pesable (§10.6 regla 2); weighed_by_user: corrección del usuario, gana sobre la detección

purchases      id, user_id, store_id, source ('cafe'|'manual'), cufe NULL,
               issued_at, branch_address NULL,
               subtotal_cents, tax_cents, discount_cents, total_cents, paid_cents,
               source_url NULL, raw_json NULL, scan_ms INTEGER NULL, created_at
               UNIQUE(user_id, cufe)
               -- scan_ms: CA1.8, solo compras 'cafe'; NULL en manuales y en las anteriores a la Fase 5
               -- totales tomados del ENCABEZADO de la factura, nunca sumando líneas (§10.3)

purchase_lines id, purchase_id, line_no, store_item_id, description, quantity,
               list_price_cents, discount_cents, line_total_cents,
               tax_rate_bp, tax_cents,
               quantity_source ('invoice'|'inferred'|'user')
               -- quantity_source: de dónde sale `quantity` (§10.6)
               -- list_price = columna "Precio"; discount = columna "Descuento";
               -- line_total = columna "Total" (incluye ITBMS)
               -- tax_rate_bp: puntos base (700 = 7 %)
```

Se eliminan todas las tablas de v0 que no aparecen aquí.

### 5.3 Precio efectivo (reemplaza el sistema de promociones)

```
precio_efectivo_unitario = line_total_cents / quantity
```

`line_total_cents` es lo que **realmente se pagó** por la línea, después de descuentos. Un 2x1, un "Ahorra 4" o un cupón ya quedan reflejados en ese número. F3 compara siempre el precio efectivo, nunca el precio de lista. Confirmado en la Fase 0: el descuento viene como columna de cada línea (§10.1).

El precio efectivo unitario solo es comparable si `quantity` es real: cuando `quantity_source` es `invoice` en una tienda `reliable`, o es `inferred` o `user`. En los demás casos (cantidad 1 de una tienda `always_one`, sin corregir) F3 usa el precio de la línea y lo marca como tal (§10.6). Para pesables con peso conocido, el precio efectivo es por kg.

## 6. Arquitectura

### 6.1 Stack

| Capa | Elección | Nota |
|---|---|---|
| Runtime | **Un solo Cloudflare Worker** | Sirve la SPA (static assets) y la API en `/api/*`, con el mismo origen y sin CORS |
| API | Hono | Router liviano, nativo de Workers |
| BD | D1 + Drizzle ORM | Schema en TS. Las migraciones las genera `drizzle-kit` y se aplican con `wrangler d1 migrations apply` |
| Frontend | React + TypeScript + Vite (`@cloudflare/vite-plugin`) | El dev local corre el Worker y D1 dentro de Vite |
| Estado del servidor | TanStack Query | **Sin Zustand.** El estado de UI va en `useState` o en la URL |
| Escáner | `@zxing/browser`, cargado con lazy load | Una sola librería. Se elimina `jsqr` solo si zxing lee las facturas reales de la Fase 0 |
| Estilos | CSS Modules | Pocas pantallas; no hace falta un design system |
| Íconos | Ninguna librería | `react-icons` se eliminó; la UI no necesita íconos |
| Tests | Vitest + `@cloudflare/vitest-plugin` | Integración real contra D1 local. Antes se llamaba `vitest-pool-workers` |

### 6.2 Autenticación — decisión: Better Auth con Google (D1)

- Better Auth corre dentro del Worker en `/api/auth/*`, con Google como único proveedor. El login redirige directo al dominio de la app (`BETTER_AUTH_URL`), sin pantalla intermedia de Cloudflare.
- Better Auth guarda usuarios, cuentas, sesiones y verificaciones en sus propias tablas `auth_*` (D1, vía el adapter de Drizzle). La identidad de la app sigue siendo `users`: el middleware lee la sesión y hace upsert de `users` por email.
- **Acceso restringido (D2):** solo entran los correos de `ALLOWED_EMAILS` (secret, separado por comas). Se valida al crear el usuario y en cada request, así que quitar un correo de la lista corta también sus sesiones abiertas. Lista vacía = nadie entra.
- **Fail closed:** sin `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID` o `GOOGLE_CLIENT_SECRET`, el Worker responde 500 y no acepta sesiones.
- **Contras frente a Access:** el login y las sesiones son código propio (mitigado con tests en `test/auth.test.ts`), y los secrets hay que rotarlos a mano.
- **Dev local:** `DEV_USER_EMAIL` en `.dev.vars` salta la validación. **Solo** si `ENVIRONMENT=development`, y debe haber un test que lo verifique.

### 6.3 Import CAFE

- Se porta `supabase/functions/fetch-cafe/index.ts` (Deno) a `worker/cafe/` y se divide en dos partes:
  - `parseInvoiceHtml(html): CafeInvoice`, una **función pura** probada con fixtures HTML reales y redactados (sin nombre ni RUC del receptor).
  - `fetchCafe(cufeOrUrl)`, que hace el fetch a `dgi-fep.mef.gob.pa`, aplica reintentos y luego llama al parser.
- `POST /api/purchases/cafe/preview` devuelve el preview sin guardar. `POST /api/purchases/cafe` guarda, y es idempotente por `(user_id, cufe)`.
- El guardado (compra, líneas, tienda y store_items) es **atómico** con `db.batch()`.

### 6.4 Aislamiento por usuario (sustituto de RLS)

- Todo acceso a datos pasa por un módulo `worker/db/scoped.ts` que recibe `userId` y **siempre** filtra por él. Ningún handler importa Drizzle directamente.
- Una regla de lint (`no-restricted-imports`) prohíbe importar el cliente de BD fuera de `worker/db/`.
- Un test de integración crea dos usuarios y verifica que ninguno puede leer, modificar ni borrar datos del otro en cada endpoint.

### 6.5 Estructura

```text
/worker          API (Hono), auth, cafe, db
/worker/db       schema.ts, scoped.ts, migrations/
/src             SPA (React)
/test/fixtures   HTML de facturas redactadas
wrangler.jsonc
```

### 6.6 Presupuestos

- JS inicial ≤ **150 KB gzip**. El escáner va en un chunk lazy aparte.
- `GET /api/*` p95 ≤ 300 ms. El preview CAFE depende de la DGI y se excluye.
- El CI falla si el bundle inicial excede el presupuesto.

## 7. Plan por fases

Cada fase se puede desplegar sola y tiene un criterio de salida.

### Fase 0 — Validación (spike, ≤ 1 día) ✅ Cerrada (ver §10)

Sirve para saber si el producto tiene sentido antes de construir nada.

1. Importar 3–5 facturas reales del supermercado habitual con el sistema actual, o con un script que reuse el parser.
2. Responder y documentar en este spec:
   - ¿Las facturas traen el detalle por línea? ¿Qué tan legibles son las descripciones?
   - ¿El código de producto de la línea es un EAN/UPC o un código interno de la tienda?
   - ¿Cómo vienen los descuentos: como campo de la línea o como líneas negativas?
   - ¿Con cuántos decimales viene el precio unitario?
3. Desplegar un Worker descartable que haga fetch a una URL de la DGI y confirmar que **la DGI no bloquea la salida de Cloudflare**.

**Salida:** si las facturas no traen el detalle por línea, o la DGI bloquea Cloudflare, **se detiene el plan** y se replantea.

### Fase 1 — Esqueleto — ✅ completada (24 Oct 2026)

- Taguear el estado actual como `v0-supabase` y eliminar el código v0 (queda en el historial de git).
- Scaffold: Worker + Hono + D1 + Drizzle + Vite SPA, con auth Better Auth + Google y el middleware de §6.2.
- CI en GitHub Actions: lint, typecheck, test y build, más el check de presupuesto de bundle.
- Deploy con login de Google vía Better Auth (§6.2).
- Reemplazar `CLAUDE.md` por el del Anexo A.

**Salida:** una pantalla "Hola, {email}" en producción, CI en verde y el test de aislamiento (§6.4) pasando con un endpoint de ejemplo.

**Resultado:** en producción en `https://prexiopa.com` con login de Google (Better Auth) verificado. Migraciones `0000` y `0001` aplicadas en D1. CI en verde en el PR del esqueleto; los commits de Better Auth pasaron `npm run check`, build y presupuesto en local.

### Fase 2 — Import CAFE (F1, F2) — 🟡 implementada y probada en el teléfono; falta el uso real

**Salida:** se cumplen CA1.x y CA2.x, y yo importo mis compras reales de 2 semanas.

**Estado (2026-10-24):** parser, endpoints, guardado atómico, historial paginado, detalle y escáner implementados. CA1.2–CA1.6 y CA2.1–CA2.4 tienen tests y se probaron en local contra la DGI real. CA1.1 y CA1.7 se verificaron con la cámara de un teléfono (2026-10-25). Queda el uso real de 2 semanas.

### Fase 3 — Consulta de precios (F3, F5) — 🟡 implementada; falta usarla en tienda

- Incluye el manejo de cantidades no confiables (§10.6): migración de `stores.quantities`, `store_items.is_weighed` y `purchase_lines.quantity_source`; detección por tienda; inferencia de cantidades; y corrección rápida (CA5.5, CA5.6).

**Salida:** se cumplen CA3.x y CA5.x, y lo uso en tienda.

**Estado (2026-10-24):** migración `0002`, catálogo (`worker/catalog/rules.ts`, `worker/db/catalog.ts`), búsqueda por texto y código, historial de precios con último y más bajo de 90 días, renombrar, vincular y desvincular, nombre y formatos de la tienda, corrección de cantidad/peso y pesable por ítem. Con las 7 facturas reales: Don Antonio se detecta como `always_one`, CITY MALL y TAMEK como `reliable`, 6 productos quedan vinculados por GTIN entre Don Antonio y CITY MALL, y confirmar una cantidad en Don Antonio la vuelve comparable. El escaneo de códigos de barras con la cámara del teléfono se verificó el 2026-11-06. El sparkline opcional (CA3.5) no se hizo.

- Al subir `CATALOG_VERSION`, los datos de cada usuario se recalculan una vez al abrir la app (`GET /api/me`). Así se aplican las reglas a las compras importadas antes de la Fase 3.
- Los PLU se marcan como pesables, pero algunos se venden por unidad (un mazo de culantro). Por eso cada ítem tiene "Se vende por peso / por unidad" (`weighed_by_user`).

### Fase 4 — Manual, migración de datos y apagado de Supabase (F4, F6, F7) — ✅ completada (7 nov 2026)

**Estado (2026-10-24):** compra manual (tienda nueva solo con nombre o autocompletado, líneas con producto existente, código escaneado o texto libre, cantidad y total; se vincula por GTIN si se escaneó), resumen mensual de 12 meses y por tienda del mes en hora de Panamá, importar varios, y manifest PWA con íconos. Probado en local. Vercel desconectado (2026-11-07). Backup de la v0 hecho y proyecto de Supabase borrado (2026-11-07). La v0 queda apagada.

- Migración de datos: exportar los **CUFEs** de `imported_invoices` y **reimportarlos con el pipeline nuevo**, sin transformar datos viejos.
  - ✅ **Resultado (2026-10-24): no hay nada que migrar.** Se reactivó el proyecto de Supabase y `imported_invoices` está vacía (0 CUFEs). La importación por CUFE llegó a la v0 en diciembre de 2025, cerca de cuando se dejó de usar. Las compras manuales de la v0 no se migran (D3). ~~El backup descargado queda archivado fuera del repo.~~ **Corrección (2026-11-07): nunca se hizo el backup.** La única copia del historial de la v0 es el proyecto de Supabase (Fase 5, trabajo previo 3).
  - Export en el SQL Editor de Supabase: `select cufe from imported_invoices order by issue_date;`
  - **Importar varios** (pantalla de importar): se pega una lista de CUFEs o URLs del QR, uno por línea. Se importan de a uno, con el estado de cada uno a la vista: guardada, ya importada o error con "Reintentar". Usa el mismo `POST /api/purchases/cafe`, así que las facturas ya importadas no se duplican (CA1.5).
- Las sesiones manuales de v0 se descartan, salvo que se decida lo contrario (ver §8).
- ✅ Pausar el proyecto de Supabase y borrarlo. Borrado por el dueño (2026-11-07), después de guardar el backup (Fase 5, trabajo previo 3).
- ✅ Desconectar del repo el proyecto de Vercel de la v0, que falla en cada PR desde la Fase 1. Hecho por el dueño (2026-11-07).

### Fase 5 — Uso y decisión (sin funciones nuevas) — ⏳ pendiente

**Regla:** durante esta fase solo se corrigen bugs y fricciones que aparezcan al usar la app. No se agregan funciones, y todo lo de "Fuera de alcance" sigue fuera.

**Fricciones permitidas:** CA4.5 (editar la fecha y hora de una compra manual), CA4.6 (agregar el código a una línea manual de un producto existente), CA4.7 (corregir el total pagado de una línea manual), CA5.8 (ver y editar el código interno de ítems manuales), CA3.6 (encontrar un pesable escaneando su etiqueta de balanza) CA5.9 (teclear la cantidad en unidades) y CA2.5 (número de artículos en el detalle) nacen de casos reales de uso y entran por esta regla, sin excepción.

**Excepción aprobada (2026-10-25): F8, exportar a CSV.** Es de solo lectura, no cambia el esquema ni el flujo de importación, y por eso no puede alterar las métricas del día 60. Cualquier otra función sigue sujeta a la regla.

**Estado de F8 (2026-10-25):** endpoints, pantalla `/exportar` y tests implementados. ✅ Verificado por el dueño (2026-11-06): la descarga dentro de la PWA instalada en iOS y el guardado en iCloud Drive funcionan.

**Calendario:** día 0 = **2026-10-25**. Revisión el **2026-12-24** (día 60). Si no se cumplen las métricas de §2, se archiva el proyecto sin culpa.

**Trabajo previo (antes de contar los 60 días en serio):**

1. ✅ Implementar CA1.8 (`scan_ms`): columna nullable en `purchases` y migración aditiva, compatible con la versión anterior del Worker. El cliente envía `scan_ms` al guardar, y la lista, el detalle y el resto de la API no cambian. Va con test del endpoint y de que una compra duplicada no pisa el valor.
2. ✅ Verificar con la cámara del teléfono el escaneo de códigos de barras (CA3.1). Verificado por el dueño (2026-11-06).
3. ✅ Supabase y Vercel (dueño):
   - ✅ Vercel desconectado (2026-11-07).
   - ✅ **Backup de la v0 (2026-11-07).** Nunca se había hecho; el proyecto era la única copia. Se descargó del panel de Supabase un `db_cluster-….backup.gz` (`pg_dumpall` en SQL plano con gzip) y se guarda fuera del repo, porque trae datos personales y de autenticación. Filas por tabla del esquema `public`, contadas en los bloques `COPY` del dump:

     | Tabla | Filas | Tabla | Filas |
     |---|---|---|---|
     | `prices` | 859 | `user_roles` | 1 |
     | `products` | 525 | `alerts`, `favorites` | 0 |
     | `shopping_items` | 21 | `imported_invoices`, `imported_invoice_items` | 0 |
     | `product_contributions` | 6 | `promotions`, `promotion_products`, `promotion_verifications` | 0 |
     | `shopping_sessions` | 5 | `store_ruc_mappings` | 0 |
     | `stores` | 5 | `tax_rates` | 4 |

   - **Todo es historial real del dueño** (único usuario de la v0). Se verificó con conteos sobre el dump: 0 de 525 productos tienen los códigos de barras inventados de `supabase/seed.sql` (`75012345678xx`), así que el seed nunca corrió en ese proyecto. Las 5 tiendas coinciden con las del seed porque son las cadenas principales de Panamá. De los 859 precios, 852 se crearon en noviembre de 2025 y 7 en diciembre de 2025 (carga concentrada), y 849 no tienen `reported_by`.
   - Para D3 (después del día 60): son ~859 precios reales de 525 productos en 5 tiendas. **Revisión de la columna `date` (2026-11-07):**
     - **Periodo:** 847 de 859 precios son de **feb–jun 2023** (36 días de compra distintos). Solo 12 son de nov–dic 2025. La carga de nov 2025 fue transcribir compras viejas.
     - **Tiendas:** son sucursales con nombre y sin RUC: El Fuerte Federal Mall (510), El Rey Plaza Terronal (337), Farmacia El Terronal (6), Doit Center El Terronal (5), M/S Meygui (1). Importarlas exige asignarlas a mano a cadenas por RUC (§5); las que no tengan factura quedan solo con nombre, como en F4.
     - **Productos:** solo 17 de 525 tienen código de barras; los nombres los escribió el dueño ("Cebolla 1 kg") y no coinciden con las descripciones de la DGI. Vincularlos a lo comprado hoy sería manual (F5). 33 productos no tienen ningún precio.
     - **Precios:** todos con `quantity` 1, sin descuento ni promoción, y con 2 decimales exactos (pasan limpios a centavos). 60 productos tienen precio en dos tiendas a la vez.
     - **Implicaciones si se importa:** cada (tienda, fecha) sería una compra; conviene un `source` propio (p. ej. `'v0'`) para poder excluirlas del resumen mensual (F6) y de las métricas; y F3 mostraría un precio de 2023 como "último" de productos que no se volvieron a comprar, así que habría que dejar la fecha muy visible o separar ese historial. Su valor es ver cómo subieron los precios desde 2023, no decidir dónde comprar hoy.
   - ✅ Backup guardado en dos lugares y **proyecto de Supabase borrado** por el dueño (2026-11-07). El `.backup.gz` es ahora la única copia del historial de la v0.
   - Importar ese historial a D1 sería reabrir D3 y se evalúa después del día 60, no en esta fase.
4. ✅ Confirmar que D1 Time Travel está disponible en el plan antes de acumular historial. Confirmado por el dueño (2026-11-07).

**Trabajo previo completo (2026-11-07).** Lo que queda de la fase es usar la app, corregir bugs y fricciones, y responder las preguntas de abajo en §10.7.

**Cómo se miden las métricas del día 60** (consultas de solo lectura, sin pantalla ni endpoint nuevo):

| Métrica | Consulta |
|---|---|
| Mediana de `scan_ms` ≤ 30 000 | `SELECT scan_ms FROM purchases WHERE source='cafe' AND scan_ms IS NOT NULL ORDER BY scan_ms LIMIT 1 OFFSET (SELECT (COUNT(*)-1)/2 FROM purchases WHERE source='cafe' AND scan_ms IS NOT NULL);` |
| ≥ 80 % de compras de súper registradas | Autorreporte: el usuario anota cuántas idas al súper hizo y se compara con `COUNT(*)` de `purchases` en el periodo |
| Consulta de precio ≥ 1 vez por semana | Autorreporte. No se registran consultas, para no agregar telemetría |

SQLite no tiene `MEDIAN`, por eso la consulta usa `OFFSET`. Se corre con `wrangler d1 execute --remote --command` (solo `SELECT`).

**Preguntas que el uso debe responder** (se anotan en §10.7 durante la fase):

- Don Antonio: ¿la inferencia de unidades y la corrección con +/− alcanzan, o corregir cantidades se vuelve una carga? (§10.6)
- DGI: ¿qué parte de `scan_ms` es espera de la DGI? Si la mediana pasa de 30 s por esa espera, se evalúa guardar en segundo plano.
- ¿Se consulta el precio en tienda antes de comprar?

**Decisión del día 60:** cumple las métricas → seguir y evaluar solo lo que los datos justifiquen (D2 familia, sparkline, OCR, F9 contenido y precio por unidad de medida). No las cumple → archivar.

## 8. Decisiones abiertas

| # | Decisión | Recomendación |
|---|---|---|
| D1 | Auth: Cloudflare Access o Better Auth | ✅ **Better Auth** con Google: el login redirige directo al dominio de la app (§6.2) |
| D2 | ¿Usuarios en v1: solo yo, o yo + familia? | Lista cerrada en `ALLOWED_EMAILS` (§6.2). El modelo ya es multiusuario |
| D3 | ¿Migrar las compras manuales de v0? | ✅ **No.** Solo se reimportan CUFEs (la v0 no tenía ninguno, §7 Fase 4) |
| D4 | Dominio propio o `workers.dev` | 🟡 **Temporal:** `prexiopa.renandiazreyes.workers.dev`, porque `prexiopa.com` venció el 17 de diciembre de 2026. Al recuperarlo se vuelve al **dominio propio** `prexiopa.com`, con `workers.dev` desactivado |
| D5 | Estilos: CSS Modules o mantener styled-components | ✅ **CSS Modules** (decidido en la Fase 1) |
| D6 | ¿Los productos (`products`) se comparten entre usuarios? | **No** en v1. Compartirlos vuelve a traer la moderación |

## 9. Riesgos

| Riesgo | Mitigación |
|---|---|
| La DGI cambia el HTML de la consulta | Parser puro con fixtures; un error claro (CA1.6) en vez de datos corruptos |
| La DGI bloquea o limita las IPs de Cloudflare | Validarlo en la Fase 0. Plan B: escanear el QR y abrir la URL en el navegador del usuario (fuera de alcance hasta que haga falta) |
| Fuga de datos entre usuarios sin RLS | §6.4: módulo scoped, regla de lint y test de aislamiento obligatorio |
| Scope creep (repetir v0) | §3 "Fuera de alcance". Toda funcionalidad nueva requiere actualizar este spec primero |
| Fixtures con datos personales en el repo | Redactar el nombre y RUC del receptor antes de commitear |

## 10. Resultados de la Fase 0 (2026-10-24)

**Muestra:** 7 facturas reales de 3 cadenas (razones sociales TAMEK, S.A.; Inmobiliaria Don Antonio, S.A.; CITY MALL, S.A.), de 1 a 87 líneas cada una, entre nov 2025 y oct 2026. El parser v0 (`supabase/functions/fetch-cafe`) leyó las 7 sin errores.

| Pregunta | Resultado |
|---|---|
| ¿Traen detalle por línea? | **Sí.** Código, descripción, cantidad, precio, descuento, ITBMS y total en todas. Las descripciones de Don Antonio vienen truncadas a 18 caracteres ("ESTRELLA AZUL YOGU") |
| ¿El código es EAN/UPC? | **Depende de la cadena** (§10.2). Con solo 7 facturas ya hay 8 productos que coinciden entre dos cadenas distintas |
| ¿Cómo vienen los descuentos? | **Como columna "Descuento" de cada línea.** 33 líneas con descuento, $23.37 en total. "Total" ya es el neto con ITBMS |
| ¿Precisión decimal? | Inconsistente: TAMEK manda 6 decimales con ruido de float (`1.639999`) y CITY MALL totales sin redondear (`3.53875`) |
| ¿La DGI responde desde Cloudflare? | **Sí.** 7 de 7 respondieron 200 con líneas y total, desde el colo `MIA`. Latencia: 0.6–1.5 s para el emisor `541-81`, y **11–12 s** para TAMEK y CITY MALL |

**Veredicto:** el producto es viable. La Fase 0 quedó cerrada el 2026-10-24.

- Las 2 facturas que el spike reportó con `lines: 1` son compras reales de un solo producto (ATLAS LATA 355 ML por $4.62 y VALUE507 CREMA 400 por $2.60). Los totales cuadran con el encabezado; no se trata de otro formato de página.
- **Por la latencia:** el fetch a la DGI usa un timeout de 30 s con 1 reintento, y el preview de F1 muestra un estado de "Consultando la DGI…". CA1.1 se cumple aunque el preview tarde 12 s.

### 10.1 Columnas de la tabla de líneas (HTML de la DGI)

`Linea, Código, Descripción, Información de interés, Cantidad, Precio, Descuento, Monto, Impuesto, ISC, Acarreo, Seguro, Total`

Encabezado: `Valor Total`, `ITBMS Total`, `Forma de Pago`, `TOTAL PAGADO`, `Vuelto`.

### 10.2 Normalización de códigos (`stores.code_format`)

| Formato | Ejemplo | Cadena observada | Regla |
|---|---|---|---|
| `gtin` | `7411000222904` | CITY MALL (60 de 77 válidos) | Validar el dígito verificador y rellenar con ceros a 13 |
| `gtin_no_check` | `741100022290` → `7411000222904` | Don Antonio | **Le falta el dígito verificador y los ceros iniciales.** Calcular el dígito y rellenar a 13 |
| `internal` | `10085482` | TAMEK (5 de 81 válidos, al azar) | No hay GTIN; el vínculo es manual (F5) |

- **Detección automática al crear la tienda:** si ≥ 60 % de los códigos numéricos de 8 a 14 dígitos tienen un dígito verificador válido, el formato es `gtin`. Si no, y la mayoría tienen 10–12 dígitos, es `gtin_no_check`. En otro caso, `internal`. El usuario puede corregirlo.
- Los códigos de pesables (PLU de 4 dígitos, prefijo `2` de circulación restringida) nunca generan GTIN. Se vinculan a mano.
- Al cambiar el `code_format` de una tienda se recalculan los vínculos automáticos de sus `store_items`.

### 10.3 Montos

- Los números se parsean **como string a centavos enteros** (redondeo half-up). Nunca se usa `parseFloat` para dinero.
- Los totales de la compra salen del **encabezado** (`Valor Total`, `ITBMS Total`, `TOTAL PAGADO`). La suma de las líneas puede diferir en algunos centavos: en CITY MALL suman $156.2381, el encabezado dice $156.22 y se pagó $156.24. Solo se registra un warning si la diferencia es mayor a $0.05.

### 10.4 Bugs del parser v0 que se corrigen al portarlo

- Ignora la columna `Descuento`.
- Calcula los totales sumando floats en lugar de leer el encabezado.
- `invoiceNumber` sale vacío en las 7 facturas. No bloquea, porque el CUFE es el identificador.

### 10.4.1 Hallazgos al portar el parser (Fase 2)

- La columna es **"Descuento Unitario"**: el descuento es por unidad. `purchase_lines.discount_cents` guarda el descuento total de la línea (`Descuento × Cantidad`).
- El "Descuentos" del pie de la factura es un descuento global y casi siempre viene en `0.00`, aunque haya líneas con descuento. `purchases.discount_cents` = suma de los descuentos de línea + el del pie.
- `Valor Total` **incluye** ITBMS. `subtotal_cents = Valor Total − ITBMS Total`.
- La tasa de ITBMS de cada línea no viene en el HTML: se infiere de `Impuesto / Monto` y se redondea a la tasa más cercana (0, 7, 10 o 15 %).
- El número de factura sí viene, en el encabezado ("No. 0000110262"). La fecha del encabezado está en hora de Panamá (UTC-5) y se guarda en UTC.
- Algunas descripciones traen `\/` escapado ("D\/ARROZ").
- Los paneles EMISOR y RECEPTOR usan las mismas etiquetas (`RUC`, `NOMBRE`…): el parser solo lee el panel del emisor.
- Si el CUFE no existe, la DGI responde **200** con el contenedor `facturaHTML` vacío. La API lo devuelve como 404 `not_found`.
- El preview deja el HTML en la caché del Worker por 15 minutos, para que "Guardar" no espere otros 12 s a la DGI.

### 10.5 Privacidad

El HTML trae la cédula, el nombre y el teléfono del receptor. Los fixtures **deben** redactar el bloque `RECEPTOR` antes de commitearse, y `raw_json` no guarda el receptor.

### 10.6 Cantidades no confiables (Inmobiliaria Don Antonio)

**Hallazgo (2026-10-24):** las facturas de Inmobiliaria Don Antonio, S.A. (RUC 541-81-118009; El Rey, Romero, Mr. Precio, Farmacias Metro y Farma Ahorro) traen **cantidad 1 en todas las líneas**:

- Si se llevan varias unidades del mismo producto, sale **una sola línea** con cantidad 1, y "Precio" y "Total" corresponden a todas las unidades. Ningún código se repite dentro de una factura.
- Los pesables también salen con cantidad 1: "ZANAHORIA 1 KG" cuesta $0.82 en una compra y $0.94 en otra, según el peso real, pero el peso no aparece.
- 191 de 191 líneas en las 5 facturas de muestra. En TAMEK y CITY MALL las cantidades son reales (`1.937008` kg, `0.745` kg, `6` unidades).
- El XML oculto de la página (`facturaXML`) viene cifrado, y el HTML se genera de ese mismo XML: no hay otra fuente de la cantidad real en la DGI.
- **El ticket impreso que entrega la tienda sí muestra la cantidad y el precio unitario correctos.** El punto de venta tiene los datos; se pierden al generar la factura electrónica que se transmite a la DGI.

**Contexto normativo:** según la Ficha Técnica de la FE v1.10 de la DGI, `dCantCodInt` (C06) es obligatorio y es la "cantidad del producto o servicio, en la unidad de medida del código interno". La validación automática solo exige que `dPrItem` = `dCantCodInt × (dPrUnit − dPrUnitDesc)`, así que una línea con cantidad 1 y "precio unitario" igual al total de varias unidades pasa la validación. Que la cantidad no sea la real no lo detecta el sistema de la DGI.

**Reglas:**

1. **Detección por tienda.** `stores.quantities = 'always_one'` si, en las facturas importadas de esa cadena con ≥ 10 líneas, el 100 % de las cantidades es 1 y hay al menos un pesable (§10.2) con cantidad 1. Si no, es `reliable`. Se recalcula al importar y el usuario lo puede corregir. Para Inmobiliaria Don Antonio queda `always_one` desde la primera factura grande.
2. **Pesables.** `store_items.is_weighed` si el código es un PLU (≤ 5 dígitos) o una etiqueta de balanza (prefijo `2` de circulación restringida, 11–14 dígitos), o si la descripción contiene `KG`, `KILO` o `LB`. En tiendas `always_one`, un pesable sin peso anotado nunca genera precio por kg.
   - Las carnes, quesos y embutidos los pesa el dependiente y les pone una etiqueta cuyo código incluye el producto y el **precio** (no el peso; ver §10.7). Don Antonio transmite ese código sin dígito verificador y con el precio en ceros (`20786500000` = DON PEDRO MOZZAREL), así que el código identifica el producto en la tienda pero no trae ni el peso ni el precio. Sirve para el historial del ítem, no para vincular entre cadenas.
3. **Inferencia automática de unidades** (solo tiendas `always_one`, no pesables): si el mismo `store_item`, o el mismo `product` en Fase 3, tiene un precio unitario conocido de los últimos 60 días (de una línea con `quantity_source` `invoice` en tienda `reliable`, `user` o `inferred`), y `line_total_cents / precio_unitario` está a ≤ 1 centavo por unidad de un entero `k` entre 2 y 24, entonces `quantity = k` y `quantity_source = 'inferred'`. Si el cociente es ≈ 1, la cantidad 1 se acepta como real y la línea queda como precio unitario conocido. En cualquier otro caso no se infiere nada.
4. **Corrección opcional** (CA5.5): "+ / −" para unidades y un campo de peso para pesables. Guarda `quantity_source = 'user'` y no cambia `line_total_cents` ni los totales de la compra, que siempre son los de la factura.
5. **F3 nunca mezcla:** el "más bajo de los últimos 90 días" (CA3.2) solo considera líneas con cantidad real (regla de §5.3).

**Fuera de alcance:** reclamarle a la DGI o a la cadena, y leer el ticket impreso (OCR) para sacar la cantidad.

**OCR: dudoso, no es el plan.** Los tickets de súper son muy largos y de papel térmico, lo que da fotos difíciles de leer, y habría que fotografiar uno por compra, lo que contradice el objetivo de "sin escribir nada" y los 30 s. Solo se reconsidera si la inferencia y la corrección manual fallan en la práctica **y** no aparece una alternativa mejor.

**Pendiente de investigar (dueño):** preguntar en la tienda por qué el ticket impreso trae la cantidad real y la factura electrónica no (¿configuración del punto de venta, o decisión de la cadena?). Si la respuesta es una configuración, la solución es de la cadena y no de la app. Se anota la respuesta en §10.7.

### 10.7 Notas de uso (Fase 5)

_Se llena durante la fase: respuestas de la tienda, fricciones, y las respuestas a las preguntas de §7 Fase 5._

**2026-10-25 — Comparación del ticket impreso con la factura electrónica** (Rey David y Romero Doleguita, ambas de Inmobiliaria Don Antonio). Todavía no hay respuesta del personal de la tienda sobre el porqué, pero sí evidencia de dónde se pierde la cantidad:

- El ticket impreso es un "Comprobante Auxiliar de Factura Electrónica". Imprime `cantidad × precio unitario` **solo en las líneas con cantidad distinta de 1**: `18 × 0,68` (IRBESARTAN 300MG, con 30 % de descuento) y `0,700 × 9,70` (JAMÓN). Las líneas con una unidad no llevan esa fila.
- La factura de la DGI de esas mismas líneas dice cantidad `1.000`, y "Precio Unitario" es el total de las 18 pastillas (`12.24`) o el total del jamón (`6.79`). La columna "Información de interés" viene vacía, así que no hay otro campo donde esté el dato.
- Conclusión: el punto de venta tiene la cantidad y se pierde al convertir a factura electrónica. Eso confirma que no hay nada que leer en la DGI. La pregunta para la tienda queda en pie.
- **Etiquetas de PriceSmart (2026-11-02):** `2 497289 01462 6` = ítem `497289` + **peso** 1.462 kg + verificador (la etiqueta impresa dice "ITEM 497289" y "PESO kg 1.462"). A diferencia de Don Antonio, codifica el peso, no el precio, y la factura trae el número de ítem sin ceros a la izquierda (`086621` → `86621`). Leer el peso de la etiqueta no se construye todavía.
- **Corrección sobre los pesables:** la etiqueta de la balanza (`0 202899 006792`) codifica el PLU (`2899`) y el **precio** (`0679` → $6.79), no el peso. El punto de venta lo transmite con el precio en ceros (`20289900000`). El peso solo se obtiene como `precio / precio por kg`, y el precio por kg ($9.70) aparece únicamente en la etiqueta y en el ticket.
- **Hipótesis a validar (no se construye todavía):** si el usuario confirma el peso de un pesable una vez (0.700 kg a $6.79 → $9.70/kg), las compras siguientes del mismo ítem al mismo precio por kg permiten inferir el peso como `total / precio por kg`. Con resolución de balanza de 5 g, el resultado es único cuando el precio por kg es ≥ $2 (5 g valen al menos 1 centavo); la resolución real de las balanzas está sin confirmar. Falla cuando cambia el precio por kg (promociones), y en ese caso no se infiere nada. Hoy la regla 3 excluye los pesables; extenderla se evalúa con más compras reales.
- **Fricción de UI:** CA5.5 solo permite corregir unidades con −/+ (una mutación por toque). Corregir las 18 pastillas del IRBESARTAN son 17 toques. Es un caso raro (medicinas por unidad), pero si se repite conviene permitir teclear la cantidad como ya se hace con el peso. → Se resuelve con CA5.9 (2026-11-06).

**2026-11-06 — Revisión del día 12:**

- **Don Antonio (pregunta de §7 Fase 5):** por ahora la inferencia más la corrección con −/+ alcanzan. Con el uso cuesta menos: hay más ítems con precio unitario conocido, así que se infiere más, y "se vende por peso / por unidad" ya quedó configurado en los ítems frecuentes.
- **Consulta de precio en tienda:** todavía no se ha usado. Antes de la app sí hizo falta, así que se espera usarla; se sigue midiendo.
- **Pregunta a la tienda (§10.6):** sigue pendiente. Las cajeras no conocían el tema, y la supervisora entendió otra pregunta y no se la pudo volver a encontrar.
- **Registro de compras:** se escanea la factura en cada ida al súper. Para la métrica del 80 % basta anotar las idas que **no** quedaron registradas (factura olvidada, error de la DGI, tienda sin factura electrónica y sin compra manual).

---

## Anexo A — `CLAUDE.md` (aplicado en la Fase 1; la versión vigente es `/CLAUDE.md`)

```markdown
# Prexiopá

App personal para registrar compras desde la factura electrónica de la DGI (Panamá)
y consultar cuánto pagué por un producto y dónde estaba más barato.

**Fuente de verdad del alcance:** `docs/specs/prexiopa-lite.md`.
No implementes nada que no esté en ese spec. Si algo falta, propón el cambio al spec primero.

## Stack
Cloudflare Worker único (Hono en /api, SPA en static assets) · D1 + Drizzle ·
React + TS + Vite · TanStack Query · Vitest (+ vitest-pool-workers).

## Comandos
- `npm run dev` — Vite + Worker + D1 local
- `npm run check` — lint + typecheck + test (correr antes de cada commit)
- `npm run db:generate` — genera migración desde `worker/db/schema.ts`
- `npm run db:migrate:local` — aplica migraciones a D1 local

## Reglas
- Dinero SIEMPRE en enteros de centavos (`*_cents`). Nunca floats para montos.
- Acceso a BD SOLO vía `worker/db/scoped.ts` (filtra por userId). D1 no tiene RLS.
- Todo endpoint nuevo agrega su caso al test de aislamiento entre usuarios.
- El parser CAFE es una función pura; todo cambio va con fixture + test.
- Sin Zustand, sin Recharts, sin librerías de UI nuevas sin justificar en el PR.
- NO ejecutar `wrangler d1 migrations apply --remote` ni `wrangler deploy`:
  los hace el humano o el CI.
- Fixtures de facturas: redactar nombre y RUC del receptor.
```
