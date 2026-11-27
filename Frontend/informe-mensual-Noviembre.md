Te voy pasando los prompts aqui y cuando termines dejas escrito los cambios abajo de la consigna ✅


### Optimización de caché y SWR en Inicio y MegaMenú
- **Infraestructura SWR y deduplicación** ([apiCache.js](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/utils/apiCache.js), [requestDedup.js](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/utils/requestDedup.js)): soporte `runWithSWR` / `fetchWithSWR` con TTL (`3 min` para Inicio, `5 min` para MegaMenú), hidratación síncrona desde memoria/`localStorage`, limpieza por evento de publicación (`invalidateInicioCache()`) y aislamiento de peticiones en vuelo por instancia de `fetch`.
- **Unificación de `/api/seccion-principal` y banners en Inicio** ([SeccionPrincipalContext.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/context/SeccionPrincipalContext.jsx), [BannerOverrides.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/banners/BannerOverrides.jsx), [Inicio.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/pages/inicio/Inicio.jsx)): única consulta compartida con árbol completo de componentes y eliminación de `SectionSkeleton` inicial en recargas usando snapshots persistidos en `localStorage` (`marybe_seccion_principal_v1`, `marybe_banners_home_v1`).
- **Eliminación de polling cada 60s e invalidación por publicación** ([MegaMenuContext.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/context/MegaMenuContext.jsx), [megamenu.js](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/data/megamenu.js), [useSectionDraft.js](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/pages/admin/editor-inicio/hooks/useSectionDraft.js), [BannersAdmin.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/pages/admin/BannersAdmin.jsx), [MenuHeaderEditor.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/pages/admin/editor-inicio/components/menuHeader/MenuHeaderEditor.jsx)): retiro de `setInterval(60000)` y `cache: 'no-store'` por defecto, reemplazados por revalidación en `focus`/`visibilitychange` solo con TTL vencido e invalidación inmediata al publicar cambios.
- **Caché en memoria por sección y hooks compartidos** ([PromoCarousel.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/inicio/perfumeria/PromoCarousel.jsx), [FeaturedSection.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/inicio/perfumeria/FeaturedSection.jsx), [FeaturedSectionHogar.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/inicio/hogar/FeaturedSectionHogar.jsx), [CategoriesSection.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/inicio/perfumeria/CategoriesSection.jsx), [FeaturedCategorySection.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/inicio/perfumeria/FeaturedCategorySection.jsx), [SpecificCategorySection.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/inicio/perfumeria/SpecificCategorySection.jsx), [OfertasSection.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/inicio/perfumeria/OfertasSection.jsx), [DiscountedSection.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/inicio/perfumeria/DiscountedSection.jsx), [DiscountedSectionHogar.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/inicio/hogar/DiscountedSectionHogar.jsx), [TarjetasPromociones.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/inicio/perfumeria/TarjetasPromociones.jsx), [ProximosEventos.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/inicio/perfumeria/ProximosEventos.jsx), [GiftCard.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/inicio/shared/GiftCard.jsx), [useConfiguracionGeneral.js](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/hooks/useConfiguracionGeneral.js), [useDescuentosBloque.js](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/hooks/useDescuentosBloque.js)): reuso de respuestas al alternar Perfumería ↔ Hogar y al volver desde otras rutas manteniendo compatibilidad aislada en tests.
- **Validación** ([InicioCache.test.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/pages/inicio/InicioCache.test.jsx), [MegaMenuNavigation.test.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/header/MegaMenuNavigation.test.jsx)): suite completa de Jest en `Frontend/` (`npm test -- --watchAll=false`) aprobada (`58/58` suites, `359/359` tests).

### Unificación de proveedor "DCC SA" → "DCC S.A"
- **Script de migración** ([migrar-proveedor.js](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Backend/scripts/migrar-proveedor.js)): soporta `--dry-run` (por defecto), `--apply`, `--from="..."` (por defecto `DCC SA`), `--to="..."` (por defecto `DCC S.A`) y `--exact`; actualiza filas `published` y `draft` en `api::producto.producto` preservando su estado y sincroniza referencias con `entidad_tipo === 'proveedor'` en `diseno_secciones.descuentos` y `borradores_editor_inicio.descuentos` de `api::seccion-principal.seccion-principal`.
- **Validación** ([migrar-proveedor.test.js](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Backend/tests/migrar-proveedor.test.js)): ejecutado `node --test tests/migrar-proveedor.test.js` en `Backend/` con `2/2` pruebas aprobadas.


### Recategorización rápida
- Panel de proveedores para editar clasificaciones múltiples con la taxonomía de Excel; guarda el producto como borrador. El panel permite publicar el producto tras guardar el borrador y bloquea la publicación si hay otros cambios pendientes. El guardado reutiliza la creación y actualización de categorías de importación.
- Validación: 5 pruebas de frontend y 2 pruebas de backend aprobadas; QA aislado con Strapi y SQLite: guardado, publicación, filtrado en otro catálogo y bloqueo de cambios ajenos. Sin publicación en producción.

### Diseño de Recategorización rápida
- Rediseño del panel con pasos, búsqueda y selección de productos, tarjetas de clasificación y controles adaptables a pantallas chicas; icono de etiqueta en el menú.
- Validación: 3 suites y 6 pruebas de frontend aprobadas. No se realizó revisión visual en navegador.

### Publicación directa de recategorización
- Guardar cambios actualiza y publica el producto en una sola operación; se bloquea si existen cambios ajenos pendientes.
- Validación: 5 pruebas frontend, 2 backend y QA aislado con Strapi/SQLite aprobados; sin publicación en producción.

### Fondo de Recategorización rápida
- Contenedor principal en tono oscuro y textos ajustados para conservar el contraste. Cambio CSS; sin prueba visual en navegador.

### Paleta bordó en Recategorización
- Fondo exterior y contenedor en bordó Marybe, con títulos y botones dorados y textos claros. Cambio de estilos; sin validación visual en navegador.

### Búsqueda directa en Recategorización
- Búsqueda de productos publicados por nombre, SKU, EAN o ID sin seleccionar proveedor; incluye productos sin proveedor y limita la respuesta a 50 resultados.
- Validación: 6 pruebas frontend, 2 backend y QA aislado con Strapi/SQLite aprobados.

### Contexto de Recategorización
- Se conservan los proveedores, la búsqueda, los filtros y la lista después de guardar; el producto conserva la versión y las clasificaciones actualizadas para nuevas ediciones.
- Validación: 6 pruebas frontend, 2 backend y QA aislado con Strapi/SQLite, incluidos guardados consecutivos.

### Cierre del editor de clasificaciones
- Al guardar se cierra solo el editor y aparece una confirmación breve; se conservan resultados y filtros. Validación: 2 pruebas de frontend aprobadas.

### Aclaración de clasificaciones
- Cartel breve que explica que las clasificaciones adicionales permiten mostrar el producto en otras categorías del catálogo.

### Sugerencias de búsqueda por marca
- Productos coincidentes por nombre y marca, sin duplicados y con un máximo de cinco sugerencias. Validación: 3 pruebas de frontend aprobadas.

- El máximo de productos sugeridos se amplió a siete. Validación: 2 pruebas del buscador aprobadas.
- **Responsividad del buscador principal** ([NavBar.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/header/NavBar.jsx), [SearchDropdown.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/header/SearchDropdown.jsx), [SearchDropdown.test.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/header/SearchDropdown.test.jsx)): ajuste de quiebre intermedio (`max-width: 1100px`) y `min-width: 0` en el header, ícono de lupa no deformable (`flex-shrink: 0`), altura dinámica con scroll interno en el desplegable (`min(480px, 50dvh)`, `overscroll-behavior: contain`), ajuste compacto en móvil (`max-width: 480px`) y truncado/corte de textos largos. Validación: 2 suites (`SearchDropdown.test.jsx` y `MegaMenuNavigation.test.jsx`, `18/18` pruebas) aprobadas.

### Campañas rápidas por subcategoría y edición de pills en Recategorización
- **Clonación de categoría principal en subcategoría y pills editables** ([RecategorizacionRapida.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/pages/admin/RecategorizacionRapida.jsx), [RecategorizacionRapida.css](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/pages/admin/RecategorizacionRapida.css)): las campañas rápidas (`Black Friday`, `Cyber Monday`, `Hot Sale`, `Navidad`, `Ofertas` y personalizadas) ahora clonan `Sección` y `Categoría` desde la clasificación principal y asignan la campaña en `Subcategoría` (asegurando su visualización en los `<select>` aunque aún no exista en la taxonomía base). Se añadió modo `Editar pills` (`Editar pills`, `Nueva campaña`, `Quitar pill`, `Restaurar`) con persistencia en `localStorage` (`marybe_recat_campanas_v1`) para editar nombre y configuración interna (`Sección`, `Categoría`, `Subcategoría`, `Tipo`).
- **Validación** ([RecategorizacionRapida.test.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/pages/admin/RecategorizacionRapida.test.jsx), [ExportacionProveedoresAdmin.test.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/pages/admin/ExportacionProveedoresAdmin.test.jsx)): `2/2` suites (`8/8` pruebas) aprobadas y ESLint sin errores (`0` errors).

### Difuminado en portada de categoría en Catálogo
- **Transición de portada sin corte vertical y bordes redondeados** ([CatalogoBanner.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/tienda/catalogo/CatalogoBanner.jsx)): en `BannerImageWrapper` (`$isCategoryCover`), se movió la máscara `linear-gradient(to left, ...)` al contenedor completo para difuminar juntos la imagen y el overlay `&::after` (eliminando la línea vertical de corte contra el fondo de Hogar/Perfumería), con ancho `clamp(280px, 48%, 560px)`, transición progresiva (`30%` a `100%` transparente) y `border-radius: 24px` en wrapper, `img` y `&::after` igual al contenedor `TopBanner`.
- **Validación** ([CatalogoBanner.test.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/tienda/catalogo/CatalogoBanner.test.jsx), [CatalogoMenuFilters.test.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/pages/tienda/CatalogoMenuFilters.test.jsx)): `2/2` suites (`4/4` pruebas) aprobadas y ESLint limpio (`0` errores; verificación visual pendiente en navegador).

### Herencia de portada de categoría en subcategorías y tipos
- **Resolución de portada padre en Catálogo** ([Catalogo.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/pages/tienda/Catalogo.jsx)): incorporados `buildCategoryCoverUrl` y `extractBannerCoverUrl` junto con `categoryCoverUrl` memorizado para heredar la `portada` de la categoría padre cuando se navega por `categoria` + `subcategoria`/`tipo`, o por `subcategoria`/`tipo` sin parámetro `categoria` (consultando `filters[subcategorias][nombre][$eq]` / `filters[subcategorias][tipos][nombre][$eq]` en `/api/categorias`), con cancelación mediante `AbortController` y sin parpadeos ni recargas al navegar dentro de la misma categoría.
- **Validación** ([CatalogoMenuFilters.test.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/pages/tienda/CatalogoMenuFilters.test.jsx), [CatalogoBanner.test.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/tienda/catalogo/CatalogoBanner.test.jsx)): `2/2` suites (`5/5` pruebas) aprobadas y ESLint con `0` errores en los archivos editados.

### Reubicación de Privacidad y Cookies en el Footer
- **Alineación a la derecha en la última fila** ([Footer.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/footer/Footer.jsx), [FooterContact.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/footer/FooterContact.jsx)): eliminada la barra inferior centrada y reubicados los enlaces `Privacidad` y `Cookies` dentro de `ContactBottomRow` en la misma fila que el botón `Unirme al canal de Whatsapp` (alineados a la derecha en escritorio y centrados debajo en móvil `<= 600px`).
- **Validación** ([Footer.test.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/footer/Footer.test.jsx)): `1/1` suite (`1/1` prueba) aprobada y ESLint limpio (`0` errores; revisión visual en navegador pendiente).

### Eliminación de imagen de fallback en banner de Catálogo
- **Sin imagen de respaldo en categorías sin portada** ([Catalogo.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/pages/tienda/Catalogo.jsx), [CatalogoBanner.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/tienda/catalogo/CatalogoBanner.jsx)): cambiado `image: dynamicBannerImg || currentBanner.image` a `dynamicBannerImg || null` para no mostrar `/inicio/discountedSectionHogar.webp` ni el path inexistente `/inicio/featured.img` (también limpiado en `BANNER_CONFIG.default`), y ocultado `BannerImageWrapper` cuando `currentBanner.image` es nulo.
- **Validación** ([CatalogoMenuFilters.test.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/pages/tienda/CatalogoMenuFilters.test.jsx), [CatalogoBanner.test.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/components/tienda/catalogo/CatalogoBanner.test.jsx)): `2/2` suites (`7/7` pruebas) aprobadas y ESLint con `0` errores en los archivos editados (2 warnings preexistentes en `Catalogo.jsx`).

### Búsqueda combinada de nombre y marca (18/11)
- El catálogo y las sugerencias buscan cada palabra en los campos disponibles: Versace Eros y Eros Versace encuentran Eros de Versace; se exige que coincidan todas las palabras y se conservan los filtros de clasificación y el límite de siete sugerencias.
- Validación: 3 suites, 13 pruebas aprobadas (catalogClassificationFilters, SearchDropdown y CatalogoMenuFilters). Sin verificación visual en navegador.


### Herencia automática de portada al convertir producto padre en variante y baja rápida (20/11)
- **Backend** ([importacion-admin.js (service)](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Backend/src/api/importacion-admin/services/importacion-admin.js), [importacion-admin.js (controller)](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Backend/src/api/importacion-admin/controllers/importacion-admin.js), [importacion-admin.js (routes)](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Backend/src/api/importacion-admin/routes/importacion-admin.js)): al importar Excel, cuando una variante nueva (o sin `portada`) coincide por `id_original` o `sku_ean` con un producto padre existente (otro producto o el propio padre destino), hereda automáticamente `padre.portada.id` sin duplicar archivos en la Media Library, detecta cambios de `portada` en `dataHasChanges` y devuelve `padresConvertidos` solo para padres distintos al destino. Se agregó el endpoint autenticado `POST /api/importacion-admin/eliminar-padres-migrados` para eliminar los productos padre viejos (conservando el archivo en la Media Library).
- **Frontend** ([ImportacionAdmin.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/pages/admin/ImportacionAdmin.jsx), [ImportacionAdmin.css](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/pages/admin/ImportacionAdmin.css)): en el resultado de importación se muestra el bloque `.ia-migrados` ("Productos padre pasados a variantes") adaptado al tema oscuro/dorado del panel, en layout vertical responsive, con badge de portada heredada y botones `Eliminar viejo` / `Eliminar todos los viejos` en un clic.
- **Validación** ([excel-roundtrip.test.js](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Backend/tests/excel-roundtrip.test.js), [ImportacionAdmin.test.jsx](file:///C:/Users/teoch/OneDrive/Desktop/React/Marybe/Frontend/src/pages/admin/ImportacionAdmin.test.jsx)): Backend `2/2` pruebas específicas aprobadas (`heredan portada` y `eliminarPadresMigrados`); Frontend `1/1` suite (`3/3` pruebas) aprobadas y ESLint sin errores (`0` errors, `0` warnings).

### Portada de variante en las tarjetas del cat?logo (27/11)
- La tarjeta conserva la portada inicial y muestra la imagen de la variante al elegir color o tama?o; vuelve a la portada del producto si la variante no tiene imagen o falla su carga. El Single no fue modificado.
- La consulta del cat?logo incluye ?nicamente URL y formatos de las portadas, sin la galer?a; se prioriza el formato reducido y se utiliza una ?nica imagen con carga diferida y decodificaci?n as?ncrona, sin precargar otras variantes ni consultar la API al seleccionarlas.
- Validaci?n: 4 suites y 14 pruebas aprobadas (CatalogoProductCard, CatalogoCart, CatalogoMenuFilters y CompraCompleta). ESLint: 0 errores y 4 advertencias preexistentes. Pendiente verificaci?n visual y medici?n de red con backend activo; no desplegado.

### Borrado de SKU del producto desde Excel de proveedor (27/11)
- La importación de Precios por Proveedor ahora guarda el SKU vacío cuando se borra la celda, incluso si solo contiene espacios. Se conservan los SKU/EAN de las variantes.
- Prueba de borrado, exportación y reimportación sin cambios; actualizado el mock de categorías con findOne, requerido por la importación actual.
- Validación: 2 pruebas específicas de SKU aprobadas. Suite completa: 36/38; dos fallas ajenas al cambio (lectura de richText en encabezado y expectativa de portada como objeto en vez de ID). No desplegado.

### Diagnóstico de tarjetas con muchas variantes (27/11)
- Revisado CatalogoProductCard, CatalogoProductGrid y VariantSelector: el selector compacto limita por cantidad de opciones, pero permite múltiples líneas; la grilla iguala la altura de la fila y extiende las tarjetas vecinas.
- Propuesta pendiente de implementación: mantener botones para pocas presentaciones cortas; usar un selector desplegable con búsqueda para muchas opciones o nombres largos; evitar mostrar tamaño y color por separado si representan la misma elección. Revisar los datos antes de deduplicar etiquetas como «NEGRO / NEGRO / NEGRO».
- Reservar un área compacta uniforme para variantes, alinear precios y botones, y abrir las opciones fuera del flujo para no aumentar la altura de la tarjeta. Conservar la selección real, stock, precio e imagen asociados.
- Validación: inspección de código y captura suministrada; sin cambios funcionales ni pruebas ejecutadas. La duplicación en los datos del producto no fue verificada contra la API.

### Corrección del borrado de portada de variante en el Editor (27/11)
- Causa confirmada en el controlador: el borrado leía componentes de la versión publicada y los enviaba al update del borrador, provocando «Some of the provided components in variantes are not related to the entity».
- Se consulta explícitamente el borrador antes de quitar la portada y se rechazan índices inválidos o inexistentes. Se mantiene el flujo existente de actualización y publicación del Editor.
- Validación: node --test tests/editor-variant-cover.integration.test.js, 1/1 prueba aprobada con Strapi y SQLite aislado. Verifica IDs diferentes entre versiones, borrado sucesivo de dos portadas, conservación de variantes/precios/stock y del archivo compartido en Media Library, y rechazo de índices inválidos y solicitudes sin autenticación.
- No desplegado ni verificado en el editor de producción.

### Diagnóstico de herencia involuntaria de imágenes al importar (27/11)
- Confirmado en heredarPortadasDePadres: la copia se ejecuta al procesar variantes durante importaciones comunes, sin una opción explícita de conversión. También alcanza variantes existentes sin portada y puede reponer una foto quitada desde el Editor.
- Busca primero ID Variante contra ID de producto; solamente si no encuentra candidato busca SKU/EAN contra SKU de producto. El índice abarca productos publicados y borradores, sin restringir por proveedor o nombre.
- Riesgo adicional: los IDs automáticos de variantes evitan IDs de variantes usados, pero no los IDs de productos padre; una coincidencia numérica accidental puede seleccionar la foto de otro producto y tiene prioridad sobre el SKU.
- Conserva una portada existente. La copia no requiere tocar «Eliminar viejo»: ese botón elimina el producto de origen mediante una operación posterior. La guía es imprecisa: SKU/EAN se compara con SKU del producto, no con su ID original.
- Validación: 1/1 prueba existente «variantes nuevas heredan portada» aprobada. Sin cambio funcional en este diagnóstico; no se verificó el producto concreto ni su archivo/log de importación.
- Propuesta: hacer explícita la conversión con revisión de producto origen, variante destino y foto antes de aplicar; impedir que un ID autogenerado sea evidencia de conversión.

### Conversión explícita de producto a variante con revisión de foto (27/11)
- Las importaciones General y de Proveedor conservan las portadas existentes y ya no copian fotos por coincidencias de ID o SKU. Devuelven propuestas pendientes para revisar; los IDs autogenerados no se usan como evidencia de un producto de origen. Se omiten propuestas del propio padre y de productos que fallaron al guardar.
- El resultado de Importación Admin muestra foto, producto origen, producto destino, ID/SKU de variante, tamaño y color. Cada propuesta permite «Confirmar conversión y copiar foto» o «Descartar». Revisar o descartar no modifica imágenes.
- El endpoint autenticado de confirmación revalida origen, media y variante, rechaza destinos con foto o datos de identificación diferentes y actualiza/publica usando los componentes del borrador dentro de una transacción.
- «Eliminar viejo» sigue siendo una acción posterior: requiere un comprobante firmado de conversión confirmada y verifica que la variante publicada conserve la foto. El archivo queda en Media Library. Las propuestas restantes del mismo origen bloquean su eliminación desde la interfaz hasta confirmarlas o descartarlas.
- Validación: Frontend 6/6 pruebas aprobadas; backend focalizadas 2/2; integración real con Strapi/SQLite aislado 4/4 (incluye tres subpruebas). ESLint sin errores ni advertencias del código; sintaxis y diff verificados.
- La suite completa de Excel conserva dos fallas preexistentes: encabezado richText esperado como string y portada esperada como objeto en vez de ID. No se modificaron esas pruebas ajenas al cambio.
- Pendiente despliegue conjunto de frontend/backend y revisión visual en navegador. No se repararon automáticamente imágenes heredadas en importaciones anteriores.
