# T2C Clermont-Ferrand

## Presentación

Esta integración trae la **red T2C** a Gladys: el tranvía A, las líneas de autobús de alto nivel de servicio B y C y los autobuses de Clermont Auvergne Métropole. Da las **próximas salidas, corregidas en tiempo real, con su retraso**, en las paradas que elijas (tres en el formulario, hasta 10 más con un botón), filtradas por línea y por dirección. Cada parada se convierte en un dispositivo para mostrar en un panel y usar en escenas.

Los datos proceden de los **datos abiertos oficiales de la red T2C**, publicados por Clermont Auvergne Métropole bajo la Licence Ouverte 2.0 (Etalab): sin cuenta ni clave. El **horario** (GTFS) se vuelve a pedir una vez al día, solo se relee si cambió, y la integración lo guarda. El **tiempo real** (GTFS-RT) de toda la red se lee en **una sola petición para todas las paradas seguidas**, cada minuto por defecto (cada 10 minutos cuando ninguna parada anuncia nada en la próxima media hora, de noche).

T2C sigue sus tranvías y autobuses **durante su recorrido y un poco antes de su salida**: esas salidas tienen su hora estimada y su retraso. Las demás son el **horario teórico**, marcado «(teórico)». Los **servicios suprimidos** y las **paradas no servidas** (desvíos) se indican; un tranvía o autobús que ya pasó deja de anunciarse, aunque fuera adelantado.

T2C **no publica avisos de tráfico** en sus datos abiertos (ni incidencias, ni obras, ni desvíos anunciados): por eso la integración no muestra ninguno. Los mensajes de incidencias siguen en [t2c.fr](https://www.t2c.fr/se-deplacer/infos-trafic).

Es una integración **cloud**: contacta `www.data.gouv.fr` y `opendata.clermontmetropole.eu` (horario), y `proxy.transport.data.gouv.fr` (tiempo real, el relé de transport.data.gouv.fr que publica el de T2C). Nada más sale de tu red.

## Requisitos

- Gladys Assistant 5.3.0 o posterior.
- Nada más: los datos abiertos de T2C no piden cuenta ni clave.

## Configuración

| Campo                   | Qué escribir                                                                                                              |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Parada 1, 2, 3          | El nombre de la parada tal como aparece en ella («Jaude», «Delille-Montlosier») o el identificador de un andén («JAUDA»). |
| Línea                   | Solo esta línea: «A», «tram A», «B», «E1» o «S12». Vacío: todas las líneas de la parada.                                  |
| Dirección               | Solo los destinos que contienen estas palabras: «Les Vergnes», «Royat \| Aulnat». Vacío: ambos sentidos.                  |
| Lectura del tiempo real | Cada 30 segundos, cada minuto, cada 2 minutos o cada 5 minutos.                                                           |
| Idioma de los textos    | Nombres de los dispositivos, resúmenes y salidas de las escenas. Los nombres de paradas y los destinos quedan en francés. |

Una parada reúne los andenes de un mismo nombre en un mismo lugar: «Jaude» da los dos sentidos del tranvía y de los autobuses que paran allí. El botón **Buscar una parada** da las paradas que contienen unas palabras, con los identificadores de sus andenes y sus líneas («Jaude [JAUDA, JAUDB, JAUDR, JAUDS] → A, B, C, E4»). Unas palabras bastan cuando una sola parada las contiene. **Probar la conexión** vuelve a pedir el horario y lee al momento cada parada.

Una línea se escribe como en el vehículo: «A» («tram A» también vale), «B», «C», «E1» a «E7», «S10» a «S15», «P30» a «P84», «NAV», «C.Ben», «110» a «430». Las líneas escolares se conservan.

Más paradas que las tres del formulario (casa, trabajo, colegio…): **Añadir una parada** usa los mismos tres campos — parada, línea, dirección — y sigue hasta 10 paradas más. **Listar las paradas** muestra todas las paradas seguidas, numeradas; **Quitar una parada** usa ese número (o el nombre). Las paradas añadidas se guardan en la configuración de Gladys, y por tanto en sus copias de seguridad.

## Uso

### Dispositivos

En la pestaña **Descubrir**, crea los dispositivos que quieras: **T2C \<parada\>**, con la próxima salida en texto («A → Les Vergnes · 3 min (+2 min de retraso)»), la espera de la próxima salida y de la siguiente (minutos), y el retraso de la próxima (minutos, publicado solo cuando se sigue en tiempo real).

De noche, sin salida en las tres próximas horas, el dispositivo da la primera salida de la mañana. Las salidas de la 1 h en Jaude (el punto de encuentro nocturno de todas las líneas) se dan a la 1 h.

### Widget del panel

![El widget de las salidas T2C en Jaude (ilustración generada, no una captura de pantalla)](https://raw.githubusercontent.com/William-De71/gladys-t2c-clermont/main/docs/assets/widgets.es.png)

**Salidas T2C**: las próximas salidas de una parada, en compacto. Una fila por línea y destino, con sus dos próximas salidas, cada una con su unidad («2 min · 17 min»; la hora a partir de una hora de espera: «23:55 · 00:05»). Una salida de otro día indica su día («mañana 05:30») y se muestra entonces sola. Los servicios suprimidos en la hora y las paradas no servidas se muestran («7 min · suprimido 18:58 · 22 min») y ponen la fila en naranja, como un retraso de 5 minutos o más. Cuando una fila es demasiado larga, primero se quita la salida siguiente a la próxima, luego las supresiones: la próxima salida siempre queda. El ajuste **Trayectos mostrados** fija el número de filas. Elige una parada seguida, o escribe cualquier parada (y una línea) en los ajustes del widget. Con **Varias paradas**, un widget muestra varios dispositivos de parada: los de una misma parada se reúnen bajo su nombre; para paradas distintas, cada parada empieza con una fila con su nombre.

### Escenas

Disparadores, una vez por cambio (la primera lectura sirve solo de referencia):

- **T2C: salida próxima**: una salida de una parada seguida sale dentro de 2, 3, 5, 10, 15 o 20 minutos, contados sobre su estimación en tiempo real.
- **T2C: salida suprimida**: un servicio de la próxima hora en una parada seguida se suprime, o no sirve la parada (desvío).

Cada uno da una frase lista, `{{triggerEvent.data.summary}}`, y sus valores (línea, destino, hora, retraso…). La acción **T2C: próximas salidas** devuelve el mismo tipo de valores, para ponerlos en un mensaje o probarlos en una condición.

Ejemplos:

- Cuando el tranvía A hacia Les Vergnes sale de Jaude dentro de 10 minutos → poner en verde la lámpara de la entrada.
- Cuando se suprime una salida de tu parada → enviar el resumen a tu teléfono antes de salir.
- Cada día laborable a las 7:30 → leer las próximas salidas de tu parada y hacer que las anuncie el altavoz de la cocina.

### Transporte

Solo cloud: los datos vienen de internet. El horario una vez al día, el tiempo real de toda la red en una petición.

## Solución de problemas

- **«Desconocido o ambiguo»**: usa **Buscar una parada** y copia el nombre exacto o un identificador de andén; para una línea, su nombre como en el vehículo («A», «B», «E1», «S12»).
- **«(teórico)» tras una salida**: el servicio aún no se sigue en tiempo real (T2C lo sigue durante su recorrido y un poco antes de su salida); la hora es la del horario.
- **Ninguna salida en la dirección escrita**: los destinos son los escritos en los vehículos («Les Vergnes», «La Pardieu Gare», «ROYAT Pl. Allard», «COURNON Allier»); vacía la dirección para verlos todos.
- **Sin avisos de tráfico**: T2C no los publica en sus datos abiertos; consulta t2c.fr.
- **«Los datos abiertos de T2C no responden»**: la integración lo vuelve a intentar en cada lectura; mientras tanto, las salidas vienen del horario guardado.
- **Para avisar de un problema**: pulsa **Diagnóstico** y copia las líneas que empiezan por «T2C diagnostic» de la pestaña Registros en una issue de GitHub o una respuesta en el foro, con las versiones de Gladys y de la integración.
