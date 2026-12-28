# Registro de cambios

Lo que cambió en cada versión de Mira Task. El contenido es el de [CHANGELOG.md](../../CHANGELOG.md); **Administración → Actualización** muestra este archivo cuando la página está en español. Desde la 0.2.10.

## [Unreleased]

## [0.2.11] - 2026-12-29

- La **configuración de la cuenta** tiene una pestaña **Sonido**: una campana cuando alguien pide hablar o te menciona, y para los mensajes si lo eliges, con tres sonidos y un volumen. Se elige en cada equipo y suena una sola vez para todas las pestañas abiertas.

## [0.2.10] - 2026-12-28

- Tras el botón **Actualización**, se vigila el primer arranque de la nueva versión: debe responder como esa versión en tres minutos y seguir funcionando un minuto. Si no, vuelve sola la versión anterior, con su código, su página y sus paquetes, y la base de datos si la nueva versión la había cambiado; **Administración → Actualización** indica el motivo.
- `./install.sh` obtiene el nombre de la cuenta con `id -un`, porque `USER` está vacío cuando se entra en la cuenta de otra forma que con un inicio de sesión, `sudo` o `su`.
- Los README explican por qué Mira Task es sencillo de operar: un proceso, un archivo SQLite, una sola compilación, la IA aparte y una carpeta de datos.
- **Administración → Actualización** muestra las notas de la versión en el idioma de la página. Cada versión las toma de `docs/changelog` en coreano, japonés, alemán, francés y español; una versión sin ellas se muestra en inglés.
- Los README dan los pasos para un servidor Linux: una cuenta propia, el linger activado para ella y, después, `./install.sh` con esa cuenta.
