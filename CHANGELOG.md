# Historial de versiones de J.A.R.V.I.S.

Versionado semántico web: `vMAJOR.MINOR.PATCH`

- **MAJOR**: cambio grande o que rompe compatibilidad (ej. cambia el protocolo de `/api/chat`, se reemplaza el motor de voz).
- **MINOR**: funcionalidad nueva sin romper lo existente (ej. nuevo botón, nuevo KPI, nueva instrucción de voz).
- **PATCH**: corrección o ajuste menor (ej. fix de bug, tuning de latencia, retoque visual).

La versión vive en un solo lugar — `JARVIS_VERSION` en [app.js](app.js) — y se refleja en el badge junto al nombre en el header. **Cada vez que se toque backend (`server.py`) o frontend (`app.js`/`index.html`/`style.css`), se sube el número aquí y en esa constante.**

---

## v5.2.0
Conexión con el MCP local "gestion-proyectos" para consultas de gestión de proyectos más rápidas y con mayor certeza (pedido por el BA).
- **Infraestructura:** se reparó la instalación existente en `%LOCALAPPDATA%\GestionProyectosMCP` (faltaba `install-state.json`, la validación quedaba en `EXISTS_INVALID`) y se registró el servidor MCP `gestion-proyectos` en Claude Code con `claude mcp add-json --scope user` — queda visible sin importar el directorio de enfoque activo, requisito clave porque Rafael cambia de `cwd` según el scope. Se corrió el índice inicial (SQLite/FTS) sobre la carpeta de proyectos aprobada.
- **Backend:** `VOICE_SYSTEM_PROMPT` ahora instruye a Rafael a usar las herramientas `mcp__gestion-proyectos__*` (`project_context`, `search_files`, `search_content`, `read_document`) como primera opción para cualquier consulta de gestión de proyectos, en vez de `Glob`/`Grep`/`Read` en crudo — el MCP ya tiene el contenido indexado, así que responde más rápido y sin recorrer el árbol de archivos completo. Se mantienen las herramientas nativas como respaldo si la ruta queda fuera de la carpeta aprobada del MCP o el índice no trae resultados.

## v5.1.1
- Frontend (fix, pedido por el BA): el botón TRACK vivía dentro de `.header-actions`, compitiendo por espacio con el resto del header y afectando su layout. Se sacó del header y ahora es un botón flotante (`position: fixed`, esquina inferior derecha) independiente del resto del HUD — el modal de progreso no cambia.

## v5.1.0
Feedback funcional en vivo + botón TRACK + cancelación real, a partir de pruebas y feedback directo del BA sobre v5.0.0.
- **Backend:** cada `tool_use` que Claude ejecuta se clasifica en un **hito funcional, no técnico** (`classify_phase`): Procesando con Claude → Analizando la solicitud → Creando carpetas / Moviendo archivos / Escribiendo / Editando / Buscando / Ejecutando → Verificando el resultado → Tarea finalizada. Un hito solo se agrega la **primera vez** que aparece en el job (no una por cada `mkdir`), incluso si el proceso alterna entre hitos (crea carpeta, mueve archivo, crea carpeta...).
- **Backend:** `GET /api/job/<id>` ahora también devuelve `phases` (lista de hitos con `label`, `done`, `active`, `ok`) para alimentar el checklist del botón TRACK.
- **Backend:** nuevo `POST /api/job/<id>/cancel` — mata el proceso de Claude Code en curso (o evita lanzarlo si seguía en cola) y marca el job como `cancelled`.
- **Frontend:** cada hito nuevo se narra por voz **apenas ocurre** (encolado, sin cortar lo que se esté hablando) — ya no hay que esperar en silencio a que termine toda la tarea. El resumen final (con las cifras verificadas en disco) se sigue hablando al terminar, con prioridad sobre cualquier narración pendiente.
- **Frontend:** nuevo botón **TRACK** en el header — abre un modal con el checklist de hitos de la actividad en curso (o la última ejecutada), que se va palomeando solo en tiempo real mientras la tarea avanza.
- **Frontend (fix):** **DETENER HABLA/MUTE** ya no se queda solo en silenciar la voz y el micrófono — ahora también cancela de verdad la ejecución en curso con Claude Code en el backend, para no terminar completando una acción que ya no se necesita.

## v5.0.0
Rediseño de la ejecución de comandos: persistencia real + feedback en vivo, pedido tras pruebas donde tareas largas (ej. "crea una carpeta por cada .md y mueve el archivo correspondiente") se cortaban a los 30s aunque el comando se hubiera entendido bien.
- **Backend (cambio de protocolo, rompe compatibilidad):** `/api/chat` ya no bloquea el request hasta tener la respuesta final de Claude Code. Ahora crea un **job** en segundo plano y responde de inmediato con `{job_id}` (202). El proceso de `claude -p` sigue corriendo en el servidor sin importar cuánto tarde — se eliminó el timeout de 30s (`CLAUDE_TIMEOUT_SECONDS`) que mataba tareas legítimas a medio terminar; queda solo `CLAUDE_HARD_TIMEOUT_SECONDS = 900` (15 min) como red de seguridad para procesos realmente colgados, no como límite normal de uso.
- **Backend:** nuevo endpoint `GET /api/job/<id>?after=N` — el frontend hace polling para leer el progreso (acciones ejecutadas por Claude, una por línea) y el resultado final cuando el job termina.
- **Backend:** `claude -p` ahora corre con `--output-format stream-json --verbose` en vez de `json`, para poder leer cada `tool_use` (Bash, Write, Edit, Read, Glob/Grep, TodoWrite...) apenas ocurre, no solo al final.
- **Backend (certeza del resultado):** antes de y después de cada ejecución se toma una foto del primer nivel del directorio de enfoque (carpetas/archivos). Si la tarea creó carpetas o movió archivos, el conteo que se lee en voz alta (carpetas creadas, archivos confirmados en su nueva carpeta) sale de esa comparación real en disco — no de lo que Claude *dice* que hizo, para no arrastrar un conteo mal hecho o alucinado. Si algún archivo esperado no aparece en ninguna carpeta nueva, se avisa explícitamente por nombre.
- **Frontend:** cada acción que Claude ejecuta aparece al instante en la transcripción (`ACCIÓN ENFOCADA`) y también se refleja en el indicador central ("...(45s) · Comando: ..."). La voz, en cambio, solo habla al final con el resumen ya verificado — narrar cada paso individual por voz en tareas de 15+ acciones era inentendible (decisión tomada tras validar con el BA).

## v4.9.0
- Frontend: la palabra de activación cambió de "Jarvis" a **"Rafael"** — el modelo sigue siendo "palabra + comando en la misma frase" (ej. "Inicia, busca la carpeta X"), solo cambió la palabra. Checkbox y textos de ejemplo actualizados.
- Frontend (mejora incluida): la detección ahora exige la palabra completa (límite de palabra `\b...\b`) en vez de buscarla como substring — evita falsos positivos con palabras que la contienen ("iniciar", "inicial", "reiniciar" ya no disparan el comando).

## v4.8.0
Mejoras de UX (auditoría solicitada por el BA):
- Frontend: banner de estado persistente en el panel central (`#status-banner`) — muestra cola de comandos pendientes, confirmación destructiva esperando respuesta y descartes (audio poco claro, falta "Jarvis"). Visible siempre, incluso con la transcripción oculta, en vez de depender solo del historial de chat.
- Frontend: se permite seleccionar/copiar texto en los mensajes del chat, el input de scope y el "último comando" — antes `user-select: none` global lo bloqueaba todo.
- Frontend: layout responsivo — por debajo de 1100px de ancho, los 3 paneles se apilan verticalmente con scroll en vez de recortarse (las columnas fijas 340px/1fr/360px no cabían en ventanas angostas).

## v4.7.1
- Frontend (fix de claridad): descartar un comando por no incluir "Jarvis" en la misma frase (modelo estricto, confirmado en pruebas) era completamente silencioso — no dejaba rastro y parecía que Jarvis no respondía. Ahora deja un mensaje visible en la transcripción explicando por qué se ignoró.

## v4.7.0
- Frontend: acuse de recibo hablado inmediato ("Enseguida, señor.", etc., aleatorio) apenas se despacha un comando a Claude — cubre el silencio real que toma el arranque del proceso + la llamada a la API, sin esperar a la respuesta real. No se cuenta como "última respuesta" para no romper el comando local "repite".
- Frontend (fix): el estado visual (arco/etiqueta de modo) ya no salta a "escuchando/en espera" si el acuse de recibo termina de hablar antes que la respuesta real de Claude — se mantiene en "procesando" hasta que la consulta de fondo termina de verdad.

## v4.6.3
- Frontend (revertido por feedback de pruebas): se quitó la ventana de espera de 8s de v4.6.2. Vuelve al modelo simple "Jarvis + comando" dicho en una sola frase — decir "Jarvis" solo, con pausa, ya no arma una espera para la siguiente frase; solo se ejecuta cuando la palabra de activación y el comando llegan juntos en el mismo resultado de reconocimiento.

## v4.6.2
- Frontend (fix): decir "Jarvis" solo (con pausa antes del comando) hacía que la palabra de activación y el comando real llegaran en dos frases separadas del reconocimiento de voz; la segunda frase ya no contenía "Jarvis" y se descartaba como ruido. Ahora "Jarvis" solo activa una ventana de 8s en la que la siguiente frase se toma como el comando aunque no repita la palabra de activación.

## v4.6.1
- Backend (fix): el timeout de 30s no se estaba aplicando de verdad en Windows. `subprocess.run(..., shell=True, timeout=...)` mata solo el `cmd.exe` de arriba al vencer el tiempo; el proceso real de Claude Code (nieto, node.exe) quedaba huérfano sosteniendo el pipe de salida abierto, y la limpieza interna de Python se quedaba esperándolo sin límite — por eso una consulta podía tardar 130s en vez de cortarse a los 30s. Se reemplazó `subprocess.run` por `Popen` + `taskkill /F /T` sobre el árbol completo de procesos al vencer el timeout.

## v4.6.0
- Frontend: filtro de confianza del STT — si el reconocimiento mide baja confianza, no se ejecuta nada y se pide repetir el comando (evita disparar acciones sobre disco a partir de audio mal captado).
- Frontend: palabra de activación "Jarvis" (toggle en el panel) — filtra ruido/conversación de fondo antes de que llegue al backend.
- Frontend: confirmación obligatoria por voz para verbos destructivos (borrar, eliminar, sobrescribir, formatear, reset, etc.) antes de ejecutar el comando.
- Frontend: comandos de control resueltos localmente sin invocar a Claude — "detente/cállate", "repite" (repite la última respuesta) y "cambia el scope a X" / "enfócate en X" (antes este último no tenía forma real de cambiar el scope por voz).
- Frontend: solicitud de micrófono con `echoCancellation`, `noiseSuppression` y `autoGainControl` antes de iniciar la escucha.
- Frontend: manejo de errores de STT más fino (`audio-capture`, `network`) con reintento automático y backoff de 2s en errores de red.

## v4.5.0
- Backend: servidor migrado a `ThreadingHTTPServer` para que la UI (reloj, scope, uso) no se cuelgue mientras hay una consulta de voz en curso.
- Backend: `CLAUDE_CALL_LOCK` serializa las ejecuciones de comandos pesadas (una sola sesión de Claude Code a la vez) separado de las peticiones ligeras de UI.
- Backend: timeout de espera reducido de 180s a 30s.
- Backend: ruta del binario `claude` resuelta una sola vez al arrancar (antes se buscaba en el PATH en cada consulta).
- Backend: la sesión de contexto (`--resume`) se reinicia automáticamente cada 12 turnos para evitar que crezca sin límite.
- Backend: `VOICE_SYSTEM_PROMPT` (`--append-system-prompt`) instruye a Claude a resolver búsquedas simples con una sola herramienta acotada al scope y a describir URLs/rutas en palabras naturales (no deletrear).
- Frontend: cola de comandos de voz — si llega una orden mientras otra sigue en curso, se encola y se procesa al terminar, en vez de dispararse en paralelo.
- Frontend: `sanitizeForSpeech()` como respaldo cliente para naturalizar URLs/rutas antes de hablarlas.
- Frontend: indicador de progreso con segundos transcurridos durante la ejecución.
- Frontend: KPI de tokens acumulados en el header, con color ámbar; footer de uso con tokens en ámbar y costo en verde.
- Frontend: botón para ocultar/mostrar el panel de transcripción.
- Frontend: badge de versión junto al nombre "J.A.R.V.I.S." en el header.

## v4.4 (histórico, pre-changelog)
- Motor de búsqueda enfocada con scope configurable y puente de voz a Claude Code CLI headless.
