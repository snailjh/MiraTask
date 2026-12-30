# Registro de cambios

Lo que cambió en cada versión de Mira Task. El contenido es el de [CHANGELOG.md](../../CHANGELOG.md); **Administración → Actualización** muestra este archivo cuando la página está en español. Desde la 0.2.10.

## [Unreleased]

## [0.2.57] - 2026-12-31

- Cuando pregunta por algo que Mira Task no tiene, **Mira** ahora dice que no lo tiene e indica qué usar en su lugar, con las páginas del manual correspondientes. Son funciones como una aplicación móvil, videollamadas, la aprobación electrónica, copiar una tarjeta, un ajuste del tamaño del texto o un plan de pago. Antes, Mira podía mostrar la página del manual más cercana y responder como si Mira Task tuviera la función. Estas funciones están en una tabla de una nueva página de las preguntas frecuentes del manual, y Mira responde a partir de esa tabla.
- Si pregunta con un nombre que la tabla no usa, como «¿Cómo duplico una tarjeta?», **Mira** elige la función de la tabla y el servidor comprueba por el significado que es la más cercana antes de que Mira diga que Mira Task no la tiene. Tras dos preguntas así, Mira aprende la palabra como otro nombre de esa función y desde entonces responde solo por esa palabra. Estas palabras también aparecen en **Palabras que aprendió Mira**, en **Administración → Ajustes de IA**, con el nombre de la función, y se eliminan como las demás.

## [0.2.56] - 2026-12-31

- **Mira** ahora también aprende palabras que no están en el manual, como otro nombre que su empresa da a una función. Cuando dos preguntas usan una palabra así, Mira está segura cada vez de qué página del manual se trata y la búsqueda en el manual encuentra la misma página, Mira aprende la palabra como una palabra de esa página; desde entonces, la búsqueda encuentra la página por esa palabra incluso sin la IA. Un superadministrador ve estas palabras en **Palabras que aprendió Mira**, en **Administración → Ajustes de IA**, y puede **Eliminar** una mal aprendida; una palabra eliminada no se vuelve a aprender.

## [0.2.55] - 2026-12-30

- Al preguntar si la persona que tiene una tarjeta está conectada, como «¿Está conectada la persona de la tarjeta de búsqueda que pregunté ayer?», **Mira** dice ahora quién tiene esa tarjeta y si está conectada. Antes podía nombrar a otra persona que sí estaba conectada.
- Al preguntar qué tienes en la agenda un día, como «¿Qué tengo mañana?», **Mira** responde ahora siempre a partir de **Mi calendario**. Antes a veces respondía con la página del manual sobre el calendario, hacía parpadear un botón y enlazaba páginas del manual bajo la respuesta. Al preguntar cómo hacer algo en el calendario, sigue respondiendo a partir del manual.

## [0.2.54] - 2026-12-30

- Ahora puedes preguntar a **Mira** por tu agenda, como «¿Qué tengo hoy?», «¿Tengo reunión mañana?» o «¿Qué días son festivos este mes?». Lee lo que te muestra **Mi calendario**: tus propios eventos, los calendarios conectados, los días de inicio y vencimiento de tus tarjetas y los días libres. Solo lee el calendario de quien pregunta y no cuenta el de nadie más, ni siquiera a un administrador. Si preguntas a la vez por la agenda y el tablero, responde a las dos cosas.
- Al preguntar qué dijiste hoy, **Mira** enumera ahora todas las conversaciones de hoy por orden, no solo las que contienen la palabra «hoy». Al pedirle que resuma en qué estás trabajando, nombra solo tus tarjetas y no las de todos.

## [0.2.53] - 2026-12-30

- Al preguntar dónde está la **Papelera**, **Mira** hace parpadear ahora la papelera al pie de la franja central, como dice su respuesta, en lugar del **Menú del tablero**. Al preguntar cómo recuperar lo borrado, sigue parpadeando el **Menú del tablero**.

## [0.2.52] - 2026-12-30

- Cuando una pregunta no nombra ninguna tarjeta, como «¿A qué debo prestar atención?» o «Resume este tablero», **Mira** lee primero las tarjetas que se movieron últimamente: las cambiadas o comentadas en los últimos siete días y las que preguntaste a Mira antes de hoy. En un tablero con muchas tarjetas nombra así las pocas activas en lugar de enumerarlas todas. Si preguntas si hay tarjetas vencidas, sin nadie asignado o urgentes, y cómo cambiarlas, responde a las dos cosas.
- Con la **Memoria de Mira** activada, al hacer de nuevo la misma pregunta se muestra al instante la respuesta anterior si nada de lo que Mira miró ha cambiado (tarjetas, personas, registros). Si algo cambió, Mira vuelve a mirar y responde de nuevo.

## [0.2.51] - 2026-12-30

- **Mira** busca ahora en todo Mira Task antes de responder: el tablero abierto, el manual, el equipo, lo que se hizo últimamente y tus conversaciones anteriores con Mira. Así responde entera una pregunta sobre dos cosas a la vez, como «¿Quién tiene la tarjeta del pago y cómo cambio a quién está asignada?» o «¿La persona que tiene esta tarjeta está conectada ahora?». Si preguntas cómo hacer algo que el manual no cubre, sigue respondiendo solo con el manual.

## [0.2.50] - 2026-12-30

- **Memoria de Mira**: Mira guarda ahora lo que le preguntaste y lo que respondió, para que puedas retomar una conversación anterior, como «¿Qué pregunté ayer?» o «¿Quién tiene ahora la tarjeta por la que pregunté?». Responde con lo que dijo entonces, cómo está la tarjeta ahora y qué cambió desde entonces, y deja fuera las conversaciones sobre tableros o tarjetas que ya no puedes ver. Tus conversaciones solo las ves tú, ni siquiera un administrador. Desactívala, o elimina una conversación o todas, en **Mi cuenta** → **Configuración de la cuenta** → **Mira**; un superadministrador puede desactivarla para todo el equipo en **Ajustes de IA**.

## [0.2.49] - 2026-12-30

- Mira Task registra ahora cada cambio de una tarjeta en el momento en que ocurre: quién la movió a otra columna o a Completado, quién cambió su título, fecha límite, persona asignada, prioridad o etiquetas, de qué a qué, y quién añadió o quitó a alguien de un tablero. **Mira** responde con este registro: al preguntar quién movió una tarjeta a Completado, nombra a quien lo hizo, no a quien la tiene asignada. El registro empieza con esta actualización; de los cambios anteriores, Mira dice que no se conocen.

## [0.2.48] - 2026-12-30

- **Mira** responde ahora preguntas sobre el equipo, como quién está conectado, quién es superadministrador o cuántas personas hay, con lo que sabe el servidor: solo las personas que puedes ver, con su rol, y quién tiene Mira Task abierto, como muestra el punto verde junto a una foto. Dice que no puede saber qué hace alguien conectado ni cuándo entró alguien por última vez.
- **Mira** responde ahora qué se hizo últimamente, como «¿Qué pasó ayer?» o «¿Qué tarjetas recibieron comentarios?», con el registro de todos los tableros que ves: quién creó, comentó, reescribió o eliminó una tarjeta y cuándo, qué tarjetas se completaron y cuáles tienen más comentarios. Los días son los que dice la pregunta, si no los últimos 7, o los últimos 30 si en esos no hubo nada. Quién movió una tarjeta a otra columna no se registra, y Mira lo dice.
- Al preguntar en un tablero quién movió una tarjeta a Completado, **Mira** dice ahora que eso no se registra en lugar de nombrar a quien la tiene asignada; al preguntar quién comentó tus tarjetas, lee los comentarios de las tarjetas que tienes.

## [0.2.47] - 2026-12-30

- Una tarjeta terminada sin ninguna etiqueta ahora también recibe una de la IA. Las tarjetas pasadas a terminadas en el primer minuto tras crearlas nunca recibían ninguna. Las terminadas en las dos últimas semanas la reciben solas; las más antiguas, cuando un Super administrador pulsa **Reasignar etiquetas** en **Etiquetas de IA**. Las tarjetas terminadas que tienen etiquetas las conservan.

## [0.2.46] - 2026-12-30

- Al preguntar a **Mira** cómo se crea un **Tablero de documentos**, responde con la página del manual sobre crear tableros y hace parpadear **Nuevo tablero de documentos** en la lista de tableros, ya no **Página nueva**. Esa página dice ahora que sirve para crear un tablero Kanban, un tablero de documentos o un proceso.

## [0.2.45] - 2026-12-30

- El sitio que **Mira** hace parpadear se ve de un vistazo: un marco más grueso del que sale una onda, el propio sitio iluminado en verde, el resto de la pantalla oscurecido un momento y una flecha más grande, que señala desde el lado en la franja central y en los menús para no tapar el elemento siguiente.

## [0.2.44] - 2026-12-30

- Cuando se pregunta por algo que se hace en otra pantalla, **Mira Task** lo dice por sí mismo encima de la respuesta, como «No está en esta pantalla. Se hace en un tablero Kanban.», y la IA solo escribe los pasos. Dónde empezar ya no lo adivina la IA: sale de la página del manual que encontró Mira, con una tabla que une cada página con su sitio en la pantalla.
- En la página del manual **화면 지도** (mapa de las pantallas), cada sitio enlaza con las páginas cuyos pasos empiezan allí.
- El botón **Abrir … y mostrármelo** desaparece en cuanto el sitio parpadea en la pantalla que abrió.
- Con el chat abierto, el menú **Mi cuenta** se abre por encima y ya no queda oculto detrás.

## [0.2.43] - 2026-12-30

- **Mira** conoce el mapa de las pantallas: en qué pantalla está cada sitio y cómo llegar a ella. Cuando se pregunta por algo que se hace en otra pantalla, como crear una tarjeta con un **Tablero de documentos** abierto, lo dice y ofrece un botón que abre un tablero del tipo necesario y hace parpadear allí el sitio, sin cerrar la conversación. Para lo que se hace en una tarjeta se elige un tablero con tarjetas.
- El manual tiene una página nueva, **화면 지도** (mapa de las pantallas): cada pantalla, cómo llegar a ella y lo que contiene, escrita a partir del mismo mapa que usa Mira.

## [0.2.42] - 2026-12-30

- **Mira** indica también dónde hacer clic para recuperar páginas borradas: parpadea el menú del tablero y luego **Páginas eliminadas** dentro. Cuando los pasos de una página del manual empiezan en el menú del tablero, parpadea después el elemento nombrado, como **Exportar como CSV** o **Guía del tablero**, no solo el menú.

## [0.2.41] - 2026-12-30

- **Mira** es ahora la conversación en lo alto del **Chat** de la franja central, siempre presente, en lugar de una cara y una ventana propias. Si no hay otros chats, el botón la abre al instante; su conversación no necesita solicitud, no caduca y se guarda en el navegador. Sus respuestas parecen un chat con una persona, y las páginas del manual que encontró son enlaces, como una página compartida en el chat: se abren detrás y la conversación sigue. Quien es nuevo la ve abrirse sola una vez, la primera vez que inicia sesión.
- **Mira** señala casi cualquier lugar de la pantalla donde hacer clic: los lugares de la pantalla se dan a la IA como un mundo propio, y si un lugar está dentro de un menú, un diálogo o una pestaña, primero parpadea el menú y, al pulsarlo, el siguiente lugar, con una flecha que lo apunta. Al preguntarle por el trabajo del tablero abierto, como lo vencido, responde con sus tarjetas; la pregunta junto al resumen se ha unido a ella.
- El **tutorial** se ha eliminado: Mira indica dónde hacer clic. Al actualizar se borran los tableros «Comenzar» del tutorial, con lo creado en ellos para practicar.

## [0.2.40] - 2026-12-30

- **Mira** sustituye a la **Ayuda**: su cara asoma, medio escondida tras el borde de la franja encima de la papelera, en el lado pulsado por último, el tablero o la parte derecha, y así muestra también dónde estás. Al pulsarla, sale con el tutorial y las preguntas sobre Mira Task; el cuadro de pregunta se queda abajo y solo se desplaza la conversación. El botón de Ayuda de la barra superior ya no está: el manual se lee en su tablero, y su página sobre la pantalla recoge ahora los atajos.
- **Mira** muestra dónde hacer clic: dile lo que quieres hacer, como crear un tablero, y hará parpadear el sitio donde empezar, como el tutorial, diciéndote que hagas clic ahí. Si solo lo hacen los administradores, no parpadea nada y te dice a quién pedirlo.

## [0.2.39] - 2026-12-30

- **Ayuda** dice cuándo Mira Task no tiene una función, en lugar de responder con otra parecida: si se pregunta por copiar una tarjeta, Slack o videollamadas, dice que no existe y luego indica lo más cercano, como los webhooks. La IA juzga si las páginas encontradas hacen exactamente lo preguntado; si el título de una página lo nombra, se da por existente.

## [0.2.38] - 2026-12-30

- **Ayuda** sabe lo que puede hacer quien pregunta: el servidor dice a la IA cuáles de las cosas preguntadas puede hacer, según los roles del manual. A un miembro que no puede crear tableros se le dice que lo hacen los administradores, y la IA ya no inventa reglas como que solo el propietario de un tablero crea tableros; no adivina quién es propietario de un tablero, porque cambia de un tablero a otro.

## [0.2.37] - 2026-12-29

- **Ayuda** lee cada pregunta por sí misma: una pregunta nueva tras otra, como si hay chat después de preguntar por el informe semanal, ya no se toma por la anterior, y la respuesta dice cómo se entendió la nueva. Una pregunta que remite a la anterior, como quién puede hacerlo, se sigue leyendo con ella. También encuentra la página adecuada más a menudo, porque ya no se queda en un capítulo del manual.

## [0.2.36] - 2026-12-29

- **Ayuda** entiende preguntas que nombran las cosas de otra forma que el manual: si se pregunta por mensajes directos, un mensajero o Slack, encuentra el chat 1:1 o los webhooks. La IA lee primero lo que la persona quiere hacer y qué páginas del índice del manual lo hacen; la respuesta sigue saliendo solo de esas páginas. Cuando ha leído así la pregunta, la respuesta dice cómo la entendió. Si nada en el manual hace lo que se pidió, Ayuda lo dice sin preguntar a la IA. El aviso de a quién pedírselo solo aparece para lo que la pregunta trata claramente.

## [0.2.35] - 2026-12-29

- **El manual de Mira Task** viene con el servidor: un tablero de documentos de solo lectura, **Mira Task 사용법**, con todas las funciones en 115 páginas cortas con imágenes de las pantallas, por ahora en coreano. El servidor lo escribe al arrancar y de nuevo tras una actualización que lo cambie. Las páginas conservan su número, así que los enlaces a ellas siguen valiendo. Nadie lo cambia, tampoco un superadministrador, y la búsqueda del equipo lo deja fuera.
- **Ayuda** responde preguntas sobre Mira Task a partir de ese manual, con los enlaces de las páginas encontradas debajo de la respuesta. Para lo que solo hacen los administradores, dice a quién pedírselo; si el manual no lo dice, lo dice. Se enciende y se apaga con **Preguntar sobre el tablero** en **Administración → Ajustes de IA**. Con la IA apagada, Ayuda muestra el índice del manual y encuentra páginas por su título.

## [0.2.34] - 2026-12-29

- **Enviar a otro servidor** en el menú del tablero: un propietario del tablero que es administrador guarda ese tablero, con sus páginas o tarjetas, comentarios, historial de versiones, adjuntos e imágenes, en un archivo bloqueado con una frase de contraseña, y un administrador de otro Mira Task lo trae en **Administración → Importar**, viendo primero lo que contiene y a quién corresponde cada persona (el mismo correo, o quien elija). Los enlaces al tablero llevan al tablero nuevo. Si se envía otra vez, solo cambia el contenido de ese tablero y mantiene quién puede verlo y trabajar en él, así un tablero como un manual se mantiene al día en otro servidor.
- **Borrar ajustes de IA** en **Administración → Ajustes de IA**: quita a la vez el servidor de IA, el token, el modelo y el modelo de embeddings elegidos, y vuelve a `.env`, aunque ese servidor no responda o la IA esté apagada.

## [0.2.33] - 2026-12-29

- Cuando **Correo (SMTP)** no puede usar un servidor de correo, dice qué falló en vez de pedir que se compruebe todo: sin respuesta, como cuando un cortafuegos o una nube bloquea el puerto; un cifrado que no corresponde al puerto; un puerto que no acepta conexiones; una dirección que no se encuentra; la cuenta o la contraseña rechazadas; un certificado en el que no se puede confiar. El correo de prueba dice lo mismo.

## [0.2.32] - 2026-12-29

- El botón **Actualización** solo acepta una versión si su etiqueta está firmada con una clave de `release-signers`, tal como lo tiene la versión que se ejecuta; la clave se guarda fuera de GitHub. Una versión publicada por alguien que haya entrado en el repositorio de GitHub se rechaza, con el motivo, y el código que se ejecuta se queda. Las versiones se firman a partir de esta.

## [0.2.31] - 2026-12-29

- En la red de una empresa que inspecciona HTTPS, `./install.sh` ya no se detiene en «self-signed certificate in certificate chain». En WSL busca, entre los certificados raíz en los que confía Windows, el que avala el certificado que presenta la red, lo muestra y, tras preguntar, lo añade a Linux con sudo; en otros casos indica qué certificado raíz conseguir y cómo añadirlo. Si el sistema confía en él pero Node.js no, Node.js recibe los certificados del sistema, para los paquetes, el servidor y el botón **Actualización**. La comprobación nunca se desactiva.

## [0.2.30] - 2026-12-29

- En macOS y Linux, `./install.sh` obtiene Node.js 24 de nodejs.org cuando el ordenador no tiene Node.js 24 o posterior, lo comprueba con las sumas de verificación publicadas y lo guarda en `.node` de la carpeta de Mira Task. No necesita sudo, así que también funciona con una cuenta sin permisos de administrador, y el servicio y el botón **Actualización** lo usan.

## [0.2.29] - 2026-12-29

- En Linux, `./install-https.sh` abre Mira Task por HTTPS en la red de una empresa: instala Caddy desde sus propios paquetes (apt, dnf o yum), comprueba los archivos de certificado de la empresa o un archivo .pfx, o hace que se emita uno automáticamente, y pone Mira Task detrás. `./install.sh` lo ofrece al final, y ejecutarlo de nuevo con un certificado nuevo lo renueva. El README explica dónde y cómo funciona Mira Task: en internet con un túnel de Cloudflare, y en la red de una empresa detrás de su proxy, con Caddy o simplemente por HTTP.
- Detrás de Caddy o nginx, en este ordenador o en otro indicado en el nuevo ajuste `TRUSTED_PROXIES`, los límites de inicio de sesión y la lista de sesiones van por la dirección propia de cada persona, tomada de `X-Forwarded-For`, y ya no cuentan a todos como el proxy.

## [0.2.28] - 2026-12-29

- En un servidor abierto sin HTTPS, como por su dirección en la red de la oficina, vuelven a funcionar la escritura conjunta de una página de documento y el envío de mensajes de chat, y copiar un enlace lo copia; el ajuste de notificaciones del navegador, que este solo permite con HTTPS, no se muestra allí.

## [0.2.27] - 2026-12-29

- El navegador ya no abre desde su caché la página de la versión anterior a una actualización, que luego pedía recargar como si hubiera salido una versión nueva: la página se pide al servidor cada vez que se abre.

## [0.2.26] - 2026-12-29

- El servidor es más rápido con carga: prepara cada consulta a la base de datos una sola vez y la reutiliza, así que atiende entre un 10 y un 25 % más de solicitudes cuando muchas personas lo usan a la vez, sobre todo con muchas páginas abiertas.

## [0.2.25] - 2026-12-29

- `npm run perf` mide lo rápido que es Mira Task en su propio ordenador: inicia un servidor propio con un equipo, tableros, tarjetas y comentarios, le envía solicitudes de una en una y de muchas personas a la vez, y lo borra todo al terminar. Ejecute primero `npm run build`.

## [0.2.24] - 2026-12-29

- Una copia de seguridad se puede restaurar desde la página: en Administración → Copia de seguridad → Restaurar una copia de seguridad, el superadministrador elige una y confirma con su contraseña. Los datos actuales se respaldan primero y el servidor se reinicia para poner la copia en su lugar.

## [0.2.23] - 2026-12-29

- Ya no se puede retirar un comentario en un tablero cerrado, ni lo puede hacer su autor cuando ya no ve su tarjeta.

## [0.2.22] - 2026-12-29

- Una importación solo llega a las tarjetas que siguen en su tablero: una movida después a otro tablero ya no cambia al continuar la importación, como con sus adjuntos.
- El proceso de un tablero cerrado ya no se puede cambiar, tampoco por sus propietarios.
- Una solicitud a la IA siempre dice para qué parte de la IA es, así que nunca se pregunta a una parte desactivada.
- Quien solo ve un tablero, y nadie en un tablero cerrado, ya no puede cambiar ni eliminar sus etiquetas.
- Activar la verificación en dos pasos cierra las otras sesiones de la cuenta, abiertas solo con la contraseña: donde los administradores deben usarla, de otro modo podían hacer tareas de administración.
- El tablero propio de otra persona solo se abre a quien recibió algo en él; para los demás no está, ni siquiera de quién es.
- Un inicio de sesión que espera el código de la aplicación o una contraseña nueva, y una contraseña enviada por correo para un inicio de sesión, terminan cuando cambian la contraseña, la verificación en dos pasos o la cuenta.
- Un archivo que aún se está subiendo cuando termina su sesión, como al desactivarse la cuenta, no se guarda.

## [0.2.21] - 2026-12-29

- Una cuenta que toma un inicio de sesión SSO pierde también los otros inicios de sesión vinculados antes: solo queda vinculado el de quien es dueño de la dirección.
- Un inicio de sesión cuya contraseña se estaba comprobando mientras se tomaba la cuenta, o se cambiaba su contraseña, se rechaza, igual que una contraseña nueva puesta en ese tiempo.
- Las actualizaciones en vivo de una sesión caducada se cortan antes de la siguiente actualización, que ya no recibe.

## [0.2.20] - 2026-12-29

- Al cerrar sesión aparece enseguida la pantalla de inicio de sesión, no una página vacía hasta que la página vuelve a cargar.
- La pantalla ya no se queda en blanco cuando aparece un mensaje al cerrarse una ventana, como justo después de crear un proceso.

## [0.2.19] - 2026-12-29

- Quien viene de fuera, invitado a un solo tablero, ya no ve la lista de procesos; los demás ven las plantillas, pero de lo que está en curso solo lo de los tableros que pueden ver.
- Las actualizaciones en vivo de una sesión se cortan en cuanto la sesión termina: cerrada desde otro navegador, caducada, con su token de API eliminado o con la cuenta desactivada.
- Una cuenta registrada con el correo desactivado y una dirección que ningún código confirmó nunca pasa a quien inicie sesión primero por SSO con esa dirección: su contraseña, la verificación en dos pasos, las sesiones, los tokens de API, los enlaces para restablecer la contraseña y los inicios de sesión que esperan un código desaparecen, quien la creó ya no puede entrar, y **Administración → Seguridad y auditoría** lo registra. La cuenta conserva su rol, sus tableros y lo escrito en ella. Las cuentas anteriores a esta versión cuentan como confirmadas.
- Un token de API, que no puede tocar los webhooks, ya no puede llegar a ellos escribiendo de otra forma el número del tablero, como `+1` o `0x1`: un número en una dirección solo se acepta escrito en cifras.
- Una actualización automática solo se aplaza por lo que cambió alguien con sesión iniciada: las solicitudes que fallan, las de quien no ha iniciado sesión y las que no cambian nada, como iniciar o cerrar sesión o leer avisos, ya no la aplazan.
- Las contraseñas incorrectas se cuentan antes de comprobarlas, así que muchas enviadas a la vez ya no pasan el límite; se calculan como mucho dos contraseñas a la vez y esperan cien, y por encima el servidor pide volver a intentarlo un poco más tarde. Configurar un servidor ya configurado se rechaza al momento.
- Las subidas en curso reservan el espacio que necesitan en el disco, para que varias a la vez ya no lo llenen más allá del espacio que se deja libre; una subida que no indica su tamaño reserva el tamaño máximo de un archivo, y una que pasa del tamaño indicado se detiene. Lo que reservaba una subida fallida se devuelve.
- `WEBHOOK_LOCAL=on` en `.env` deja que los webhooks vuelvan a ir al propio equipo del servidor, como a un n8n que corra allí, algo que 0.2.18 había cerrado; la dirección de metadatos de una máquina en la nube sigue cerrada.

## [0.2.18] - 2026-12-29

- En **Administración → Seguridad y auditoría**, la hora de una entrada antigua, escrita como fecha completa, ya no se monta sobre el texto de al lado.
- La dirección de los enlaces de los correos, como los de notificación, solo se toma al iniciar sesión un superadministrador: otra persona que pueda entrar ya no puede llevarlos a un sitio propio con la dirección que envía su navegador.
- Un webhook ya no puede ir al propio equipo del servidor, como localhost, ni a la dirección de metadatos de una máquina en la nube, esté escrita así o resulte así al buscarla; la red de la empresa sigue abierta.

## [0.2.17] - 2026-12-29

- En una tabla del cuerpo, la línea bajo una fila se arrastra para hacerla más alta o más baja, nunca más baja que su contenido; la altura se guarda, y un doble clic en la línea devuelve a la fila su altura propia.
- Puede haber hasta tres avisos publicados a la vez. Se apilan arriba en la pantalla, urgente, atención e información, y se cierran uno a uno; **Administración → Aviso** los lista, cada uno con su edición.
- **Administración → Actualización** puede mostrar a todos, durante tres días, las novedades de una nueva versión como aviso de información, cuando esta ya funciona. No se hace si hay tres avisos de personas, y un aviso nuevo de una persona lo retira.
- Un servidor que se actualiza con el botón puede actualizarse solo en las horas elegidas en **Administración → Actualización**: solo cuando nadie ha cambiado nada en 15 minutos, y una versión revertida no se vuelve a intentar.
- Un servidor que se detiene espera hasta diez segundos a que terminen las solicitudes en curso.

## [0.2.16] - 2026-12-29

- En una tabla del cuerpo, la línea entre dos columnas se puede arrastrar para ensanchar o estrechar una columna, en tarjetas y en páginas de un tablero de documentos; el ancho se guarda.

## [0.2.15] - 2026-12-29

- Una IA llamada en un comentario y preguntada por el estado de una tarjeta dice primero si no ha empezado, está en curso o está terminada, y luego el plazo y el avance; una tarjeta terminada no se da por retrasada aunque su plazo haya pasado.
- La barra que pide recargar ya no aparece mientras se vigila una nueva versión porque faltaba en el servidor una parte de la página antigua: también entonces espera a que la nueva versión supere la comprobación. La barra de progreso muestra el paso en curso con tres puntos en lugar de una luz que se mueve.

## [0.2.14] - 2026-12-29

- El icono de la pestaña (favicon) se ha vuelto a dibujar a partir del logotipo actual de la barra superior: el tablero flota más cerca sobre la cabeza de Mira.

## [0.2.13] - 2026-12-29

- **Administración → Aviso** ya no se ensancha con un aviso largo, lo que cortaba el botón de calendario de la hora de fin.

## [0.2.12] - 2026-12-29

- **Administración → Actualización** muestra al instante las notas de la versión en marcha, tomadas de la compilación: también cuando el servidor tiene una versión antes de que GitHub la publique, y en un servidor que no consulta GitHub.
- **Administración → Actualización** sigue una actualización con una sola barra de progreso y sus pasos, desde que se pulsa el botón hasta el reinicio y el primer minuto vigilado de la nueva versión, con el tiempo transcurrido y el restante.
- La barra que pide recargar la página solo aparece cuando la nueva versión ha superado la comprobación, en el mismo momento en que la pantalla de actualización dice que ha terminado; esta ya no tiene su propio botón de recarga. La barra y los avisos se pueden pulsar aunque haya una ventana abierta.

## [0.2.11] - 2026-12-29

- La **configuración de la cuenta** tiene una pestaña **Sonido**: una campana cuando alguien pide hablar o te menciona, y para los mensajes si lo eliges, con tres sonidos y un volumen. Se elige en cada equipo y suena una sola vez para todas las pestañas abiertas.

## [0.2.10] - 2026-12-28

- Tras el botón **Actualización**, se vigila el primer arranque de la nueva versión: debe responder como esa versión en tres minutos y seguir funcionando un minuto. Si no, vuelve sola la versión anterior, con su código, su página y sus paquetes, y la base de datos si la nueva versión la había cambiado; **Administración → Actualización** indica el motivo.
- `./install.sh` obtiene el nombre de la cuenta con `id -un`, porque `USER` está vacío cuando se entra en la cuenta de otra forma que con un inicio de sesión, `sudo` o `su`.
- Los README explican por qué Mira Task es sencillo de operar: un proceso, un archivo SQLite, una sola compilación, la IA aparte y una carpeta de datos.
- **Administración → Actualización** muestra las notas de la versión en el idioma de la página. Cada versión las toma de `docs/changelog` en coreano, japonés, alemán, francés y español; una versión sin ellas se muestra en inglés.
- Los README dan los pasos para un servidor Linux: una cuenta propia, el linger activado para ella y, después, `./install.sh` con esa cuenta.
