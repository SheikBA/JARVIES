// J.A.R.V.I.S. Core Engine - Local Agent with Focused Scope Engine
document.addEventListener('DOMContentLoaded', () => {
    // DOM Elements
    const btnStop = document.getElementById('btn-stop');
    const btnTest = document.getElementById('btn-test');
    const btnClear = document.getElementById('btn-clear');
    const bridgeText = document.getElementById('bridge-text');

    const btnTrack = document.getElementById('btn-track');
    const trackFabBadge = document.getElementById('track-fab-badge');
    const trackModalOverlay = document.getElementById('track-modal-overlay');
    const trackModalList = document.getElementById('track-modal-list');
    const trackFileList = document.getElementById('track-file-list');
    const trackModalStatusEl = document.getElementById('track-modal-status');
    const btnTrackClose = document.getElementById('btn-track-close');

    // Modal ESCUCHANDO: #current-state-tag y #speech-indicator ahora viven
    // acá adentro (ver index.html) en vez de en .status-strip, para que
    // actualizarlos con cada resultado del micrófono no reacomode el resto
    // del HUD ni empuje la esfera.
    const btnListening = document.getElementById('btn-listening');
    const listeningFabDot = document.getElementById('listening-fab-dot');
    const listeningModalOverlay = document.getElementById('listening-modal-overlay');
    const btnListeningClose = document.getElementById('btn-listening-close');

    const scopeInput = document.getElementById('scope-input');
    const btnUpdateScope = document.getElementById('btn-update-scope');
    const scopeDisplay = document.getElementById('scope-display');
    const footerScopePath = document.getElementById('footer-scope-path');
    const footerUsage = document.getElementById('footer-usage');
    const headerTokensKpi = document.getElementById('header-tokens-kpi');
    const versionBadge = document.getElementById('version-badge');

    // Versionado semántico (MAJOR.MINOR.PATCH) del proyecto completo
    // (front + back). Única fuente de verdad para el badge del header;
    // ver CHANGELOG.md para el criterio de cuándo subir cada número.
    const JARVIS_VERSION = 'v5.2.0';
    if (versionBadge) versionBadge.textContent = JARVIS_VERSION;

    // Token de sesión inyectado por server.py en el <meta> de index.html
    // (uno distinto cada vez que arranca el servidor). Se manda en cada
    // POST a /api/* como header X-Jarvis-Token; sin él, el backend rechaza
    // la petición aunque el Origin coincida — segunda capa contra CSRF.
    const JARVIS_TOKEN = document.querySelector('meta[name="jarvis-token"]')?.getAttribute('content') || '';

    function apiPostHeaders() {
        return { 'Content-Type': 'application/json', 'X-Jarvis-Token': JARVIS_TOKEN };
    }

    const voiceSelect = document.getElementById('voice-select');

    // Tono/velocidad del TTS: antes eran sliders configurables en el panel
    // de controles; se quitaron de la UI porque en el uso real nunca se
    // tocaban ("no suma para nada"). Quedan fijos en los valores neutros
    // que ya traían por defecto.
    const FIXED_PITCH = 1.0;
    const FIXED_RATE = 1.0;

    const orbContainer = document.getElementById('orb-container');
    const currentStateTag = document.getElementById('current-state-tag');
    const speechIndicator = document.getElementById('speech-indicator');
    const statusBanner = document.getElementById('status-banner');
    const sttStatus = document.getElementById('stt-status');
    const chatHistory = document.getElementById('chat-history');
    const clockDisplay = document.getElementById('clock-display');

    // Esfera de partículas 3D (Three.js, ver orb.js): reemplaza al antiguo
    // arc-core CSS + canvas de barras 2D. setOrbState() es el único punto
    // de entrada para cambiar su estado visual ('idle' | 'listening' | 'speaking').
    if (window.JarvisOrb && orbContainer) window.JarvisOrb.mount(orbContainer);
    function setOrbState(state) {
        if (window.JarvisOrb) window.JarvisOrb.setState(state);
        // Dot del fab ESCUCHANDO: único punto de entrada del estado visual,
        // así el dot queda sincronizado sin tocar cada lugar que llama a
        // setOrbState('listening').
        if (listeningFabDot) listeningFabDot.classList.toggle('active', state === 'listening');
    }

    // State Variables
    let isListening = false;
    let isSpeaking = false;
    let isProcessingAPI = false;
    let recognition = null;
    let synth = window.speechSynthesis;
    let voices = [];

    // Cola de comandos de voz: separa la captura de voz (UI, siempre activa)
    // de la ejecución de comandos (backend, uno a la vez) para no saturar.
    let commandQueue = [];
    let processingTimerId = null;
    let lastJarvisResponse = null;   // para el comando local "repite"
    let pendingConfirmation = null;  // comando destructivo esperando "confirmar"
    let lastSttError = null;         // último error de reconocimiento, para el backoff en onend
    let bannerFlashTimer = null;     // mensajes transitorios del banner de estado

    // Estado del job en curso en el backend (ver sección 5): permite
    // cancelarlo de verdad desde DETENER HABLA/MUTE y alimentar el modal
    // TRACK con el progreso en vivo.
    let currentJobId = null;
    let jobCancelRequested = false;
    let lastKnownPhases = [];
    let lastKnownFiles = [];
    let lastKnownJobStatus = 'idle';
    let trackModalOpen = false;

    // Umbral mínimo de confianza del STT para ejecutar un comando sin pedir
    // que se repita. 0 se trata como "sin dato" (no todos los navegadores
    // lo reportan), así que solo bloquea cuando el motor SÍ midió confianza baja.
    const MIN_CONFIDENCE = 0.6;

    // Verbos que tocan el disco de forma irreversible: antes de ejecutarlos
    // se pide confirmación explícita por voz.
    const DESTRUCTIVE_PATTERN = /\b(borra|borrar|elimina|eliminar|delete|remueve|remover|sobrescrib|formate|formatea|resetea|reset|drop)\b/i;
    const CONFIRM_WORDS = /\b(confirmar|confirmo|s[ií]|adelante|procede|hazlo)\b/i;
    const CANCEL_WORDS = /\b(cancela|cancelar|no lo hagas|olv[ií]dalo)\b/i;

    // Palabra de activación: se dice AL PRINCIPIO de la frase, seguida del
    // comando ("Rafael, busca la carpeta X"). \b...\b para exigir la
    // palabra completa y no confundirla con "iniciar", "inicial", etc.
    const WAKE_WORD = 'Rafael';
    const WAKE_WORD_PATTERN = new RegExp(`\\b${WAKE_WORD}\\b`, 'i');

    // Comandos de control que se resuelven localmente, sin invocar a Claude:
    // más rápidos (cero latencia de proceso) y no gastan tokens.
    const STOP_PATTERN = /\b(detente|detener|c[aá]llate|calla|silencio|stop)\b/i;
    const REPEAT_PATTERN = /^(repite|repite eso|qu[eé] dijiste|puedes repetir)\b/i;
    // Dos formas: "cambia/actualiza ... a X" (necesita conector "a"/"en") y
    // "enfócate en X" / "enfoca en X" (el "en" ya viene en el disparador).
    const SCOPE_CHANGE_PATTERN_A = /\b(?:cambia(?:r)?|actualiza|pon)\b.*?\b(?:a|en)\s+(.+)/i;
    const SCOPE_CHANGE_PATTERN_B = /\benf[oó]ca(?:te)? en\s+(.+)/i;

    // Verbos que indican que el comando le pide a Claude HACER/GENERAR algo
    // en la computadora (crear, mover, escribir, ejecutar, buscar en disco,
    // etc.). Si el comando dispara este patrón, se activa el "proceso de
    // TRACK" completo (fases narradas por voz + eventos en la transcripción
    // + timer de ejecución). Si NO lo dispara, se asume una consulta o
    // charla que no toca el disco y la interacción queda fluida: solo el
    // filler y la respuesta de Claude, sin ningún indicador de track.
    // Es una clasificación heurística por palabra clave (rápida, 100% en
    // el navegador, sin latencia extra ni gasto de tokens), no semántica.
    const ACTION_PATTERN = /\b(crea(me)?|crear|genera(me)?|generar|escrib(e|ir)|edita(r)?|modifica(r)?|borra(r)?|elimina(r)?|mueve|mover|copia(r)?|renombra(r)?|busca(r)?|encuentra|encontrar|lista(r)?|abre|abrir|ejecuta(r)?|corre(r)?|instala(r)?|revisa(r)?|analiza(r)?|organiza(r)?|descarga(r)?|sube|subir|actualiza(r)?|configura(r)?|guarda(r)?|duplica(r)?|comprime|comprimir|descomprime|descomprimir|invoca(r)?|aplica(r)?|usa la skill)\b/i;

    // Acuse de recibo inmediato mientras Claude procesa de verdad, para que
    // no se sienta un silencio vacío entre el comando y la respuesta.
    const QUICK_FILLERS = [
        'Enseguida, señor.',
        'Voy a revisarlo.',
        'Dame un momento.',
        'Procesando su solicitud.'
    ];

    // -------------------------------------------------------------
    // 1. Scope & Clock Initialization
    // -------------------------------------------------------------
    function updateClock() {
        const now = new Date();
        const timeString = now.toLocaleTimeString('es-ES', { hour12: false });
        if (clockDisplay) clockDisplay.textContent = timeString;
    }
    setInterval(updateClock, 1000);
    updateClock();

    async function loadActiveScope() {
        try {
            const res = await fetch('/api/scope');
            if (res.ok) {
                const data = await res.json();
                if (data.current_scope) {
                    updateScopeUI(data.current_scope);
                }
            }
        } catch (e) {
            console.error('Error fetching scope:', e);
        }
    }

    function updateScopeUI(path) {
        if (scopeInput) scopeInput.value = path;
        const basename = path.split(/[/\\]/).pop() || path;
        if (scopeDisplay) scopeDisplay.textContent = basename;
        if (footerScopePath) footerScopePath.textContent = `ENFOQUE ACTUAL: ${path}`;
    }

    // Compartida entre el botón "APLICAR" del panel y el comando de voz
    // "cambia el scope a...": antes solo el botón podía cambiar el scope,
    // por voz Claude no tenía forma real de tocar ACTIVE_SCOPE_DIR.
    async function requestScopeUpdate(newPath) {
        if (!newPath) return;
        try {
            const res = await fetch('/api/set-scope', {
                method: 'POST',
                headers: apiPostHeaders(),
                body: JSON.stringify({ scope: newPath })
            });
            const data = await res.json();
            if (data.current_scope) updateScopeUI(data.current_scope);

            const ok = typeof data.message === 'string' && data.message.startsWith('Éxito');
            speak(ok ? 'Scope actualizado.' : 'No encontré esa ruta, el scope no cambió.', 'J.A.R.V.I.S.');
        } catch (e) {
            console.error('Error setting scope:', e);
            speak('Ocurrió un error actualizando el scope, Señor.', 'J.A.R.V.I.S.');
        }
    }

    if (btnUpdateScope && scopeInput) {
        btnUpdateScope.addEventListener('click', () => {
            requestScopeUpdate(scopeInput.value.trim());
        });
    }

    loadActiveScope();

    // -------------------------------------------------------------
    // 1b. Uso acumulado (tokens / costo)
    // -------------------------------------------------------------
    function formatUsd(value) {
        const n = Number(value) || 0;
        return `$${n.toFixed(n < 0.01 ? 6 : 4)}`;
    }

    function formatInt(value) {
        return (Number(value) || 0).toLocaleString('es-ES');
    }

    function updateUsageUI(accumulated) {
        if (!accumulated) return;
        if (headerTokensKpi) headerTokensKpi.textContent = formatInt(accumulated.total_tokens);
        if (!footerUsage) return;
        footerUsage.innerHTML =
            `TOKENS ACUM: <span class="num-tokens">${formatInt(accumulated.total_tokens)}</span> (${formatInt(accumulated.queries)} consultas) · ` +
            `COSTO ACUM: <span class="num-cost">${formatUsd(accumulated.cost_usd)}</span> · (% de plan: ver claude.ai)`;
    }

    async function loadUsage() {
        try {
            const res = await fetch('/api/usage');
            if (res.ok) {
                const data = await res.json();
                updateUsageUI(data.accumulated);
            }
        } catch (e) {
            console.error('Error fetching usage:', e);
        }
    }

    loadUsage();

    // -------------------------------------------------------------
    // 1c. Banner de estado crítico (cola / confirmación / ignorados)
    // -------------------------------------------------------------
    // Persistente y visible en el panel central sin importar si el panel
    // de transcripción está oculto: la cola y la confirmación pendiente
    // son estado real que el usuario necesita ver siempre.
    function setStatusBanner(text, type = 'info') {
        if (!statusBanner) return;
        statusBanner.textContent = text;
        statusBanner.className = `status-banner status-banner-${type} visible`;
    }

    function clearStatusBanner() {
        if (!statusBanner) return;
        statusBanner.textContent = '';
        statusBanner.className = 'status-banner';
    }

    // Recalcula el banner a partir del estado persistente actual. Se llama
    // cada vez que pendingConfirmation o commandQueue cambian.
    function refreshStatusBanner() {
        clearTimeout(bannerFlashTimer);
        if (pendingConfirmation) {
            setStatusBanner(`Esperando confirmación: "${pendingConfirmation}" — di "confirmar" o "cancela"`, 'warning');
        } else if (commandQueue.length > 0) {
            setStatusBanner(`${commandQueue.length} comando${commandQueue.length > 1 ? 's' : ''} en cola`, 'info');
        } else {
            clearStatusBanner();
        }
    }

    // Mensaje transitorio (ej. "comando ignorado"): se ve unos segundos y
    // luego el banner vuelve a reflejar el estado persistente real.
    function flashStatusBanner(text, ms = 4000) {
        setStatusBanner(text, 'muted');
        clearTimeout(bannerFlashTimer);
        bannerFlashTimer = setTimeout(refreshStatusBanner, ms);
    }

    // -------------------------------------------------------------
    // 2. STOP / DETENER HABLA (MUTE)
    //
    // IMPORTANTE: esto YA NO apaga el micrófono. La escucha es permanente
    // (ver sección 4: arranca sola al cargar la página y se auto-reinicia
    // sola si el motor de reconocimiento se corta) porque ya está protegida
    // por la palabra de activación "Rafael" — no hace falta un botón manual
    // para prendarla/apagarla. Este botón solo calla la voz en curso y
    // cancela la acción que Claude estuviera ejecutando, el micrófono sigue
    // escuchando todo el tiempo.
    // -------------------------------------------------------------
    function stopAllSpeechAndListening() {
        if (synth) synth.cancel();
        isSpeaking = false;
        commandQueue = [];
        pendingConfirmation = null;
        clearTimeout(bannerFlashTimer);
        clearStatusBanner();

        // Si hay una acción en curso con Claude Code en el backend, se
        // cancela de verdad (mata el proceso) para no terminar ejecutando
        // algo que ya no se quiere.
        if (currentJobId && isProcessingAPI) {
            jobCancelRequested = true;
            fetch(`/api/job/${currentJobId}/cancel`, { method: 'POST', headers: apiPostHeaders() }).catch(() => {});
            addChatMessage('SYSTEM', 'Ejecución en curso cancelada en el backend.', 'system-msg');
        }

        if (isListening) {
            setOrbState('listening');
            currentStateTag.textContent = 'MODO: ESCUCHANDO';
            speechIndicator.textContent = 'Escuchando tu comando...';
        } else {
            // Caso raro: el mic nunca pudo arrancar (permiso denegado, sin
            // hardware). Ahí sí no hay nada escuchando.
            setOrbState('idle');
            currentStateTag.textContent = 'MODO: ESPERA';
            speechIndicator.textContent = 'Lectura detenida. Sin acceso al micrófono.';
        }
    }

    if (btnStop) {
        btnStop.addEventListener('click', stopAllSpeechAndListening);
    }

    // -------------------------------------------------------------
    // 3. Speech Synthesis (TTS)
    // -------------------------------------------------------------
    function populateVoices() {
        if (!synth) return;
        voices = synth.getVoices().filter(v => v.lang.startsWith('es') || v.lang.startsWith('en'));

        voiceSelect.innerHTML = '';
        if (voices.length === 0) {
            voiceSelect.innerHTML = '<option value="">No se detectaron voces</option>';
            return;
        }

        let defaultSelected = false;
        voices.forEach((voice, index) => {
            const option = document.createElement('option');
            option.value = index;
            option.textContent = `${voice.name} (${voice.lang})`;
            
            if (!defaultSelected && voice.lang.startsWith('es')) {
                option.selected = true;
                defaultSelected = true;
            }
            voiceSelect.appendChild(option);
        });
    }

    populateVoices();
    if (synth && synth.onvoiceschanged !== undefined) {
        synth.onvoiceschanged = populateVoices;
    }

    // Convierte URLs, rutas y símbolos técnicos a una forma hablada natural
    // para que el sintetizador no los deletree letra por letra.
    function sanitizeForSpeech(text) {
        if (!text) return text;
        let out = text;

        // http://localhost:8000/ -> "localhost, puerto 8000"
        out = out.replace(/https?:\/\/([\w.-]+)(?::(\d+))?(\/[\w\-./]*)?/gi, (match, host, port) => {
            let spoken = host.replace(/^www\./, '');
            if (port) spoken += `, puerto ${port}`;
            return spoken;
        });

        // Rutas Windows (C:\Users\...\carpeta) -> solo el último nombre
        out = out.replace(/[a-zA-Z]:\\[^\s]+/g, (match) => {
            const parts = match.split('\\').filter(Boolean);
            return parts[parts.length - 1] || match;
        });

        // Rutas tipo unix largas (/a/b/c) -> solo el último segmento
        out = out.replace(/(?:\/[\w.\-]+){2,}/g, (match) => {
            const parts = match.split('/').filter(Boolean);
            return parts[parts.length - 1] || match;
        });

        return out;
    }

    function speak(text, senderLabel = 'J.A.R.V.I.S.', onEndCallback = null, options = {}) {
        if (!synth) return;

        const { trackAsLastResponse = true } = options;
        if (senderLabel === 'J.A.R.V.I.S.' && trackAsLastResponse) lastJarvisResponse = text;

        synth.cancel();

        const utterance = new SpeechSynthesisUtterance(sanitizeForSpeech(text));
        
        const selectedIndex = voiceSelect.value;
        if (selectedIndex !== "" && voices[selectedIndex]) {
            utterance.voice = voices[selectedIndex];
        }

        utterance.pitch = FIXED_PITCH;
        utterance.rate = FIXED_RATE;
        utterance.lang = 'es-ES';

        // Cada límite de palabra (onboundary) dispara un pulso discreto en la
        // esfera: la Web Speech API no expone la amplitud real del audio de
        // síntesis, así que esto es lo más cercano a "reaccionar al habla"
        // sin inventar un patrón puramente aleatorio.
        utterance.onboundary = () => {
            if (window.JarvisOrb) window.JarvisOrb.pulse();
        };

        utterance.onstart = () => {
            isSpeaking = true;
            setOrbState('speaking');
            currentStateTag.textContent = 'MODO: HABLANDO';
            speechIndicator.textContent = text;
        };

        utterance.onend = () => {
            isSpeaking = false;

            if (isProcessingAPI) {
                // Esto era solo el acuse de recibo inmediato ("Enseguida...");
                // la consulta real a Claude sigue en curso, no pisar ese estado.
                setOrbState('speaking');
                currentStateTag.textContent = 'MODO: BÚSQUEDA ENFOCADA EN PROCESO...';
            } else if (isListening) {
                setOrbState('listening');
                currentStateTag.textContent = 'MODO: ESCUCHANDO';
                speechIndicator.textContent = 'Escuchando tu comando...';
            } else {
                setOrbState('idle');
                currentStateTag.textContent = 'MODO: ESPERA';
                speechIndicator.textContent = 'En espera...';
            }

            if (onEndCallback) onEndCallback();
        };

        utterance.onerror = (err) => {
            console.error('TTS Error:', err);
            isSpeaking = false;
            setOrbState('idle');
            currentStateTag.textContent = 'MODO: ESPERA';
        };

        addChatMessage(senderLabel, text, 'jarvis-msg');
        synth.speak(utterance);
    }

    // -------------------------------------------------------------
    // 4. Speech Recognition (STT) & Local Agent Integration
    // -------------------------------------------------------------
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognition) {
        sttStatus.textContent = 'NO SOPORTADO';
        sttStatus.style.color = '#ff3366';
        addChatMessage('SYSTEM', 'Atención: Tu navegador no soporta Web Speech Recognition.');
    } else {
        recognition = new SpeechRecognition();
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.lang = 'es-ES';

        recognition.onstart = () => {
            isListening = true;
            sttStatus.textContent = 'ACTIVO';
            sttStatus.className = 'widget-value active';

            if (!isSpeaking && !isProcessingAPI) {
                setOrbState('listening');
                currentStateTag.textContent = 'MODO: ESCUCHANDO';
                speechIndicator.textContent = 'Escuchando tu comando...';
            }
        };

        recognition.onresult = (event) => {
            let interimTranscript = '';
            let finalTranscript = '';
            let finalConfidence = 1; // se queda en 1 ("sin dato") si el navegador no la reporta

            for (let i = event.resultIndex; i < event.results.length; ++i) {
                if (event.results[i].isFinal) {
                    finalTranscript += event.results[i][0].transcript;
                    const c = event.results[i][0].confidence;
                    if (typeof c === 'number' && c > 0) finalConfidence = Math.min(finalConfidence, c);
                } else {
                    interimTranscript += event.results[i][0].transcript;
                }
            }

            if (interimTranscript) {
                speechIndicator.textContent = `"${interimTranscript}"`;
            }

            if (finalTranscript) {
                const rawCommand = finalTranscript.trim();
                speechIndicator.textContent = `"${rawCommand}"`;
                bridgeText.textContent = `"${rawCommand}"`;
                addChatMessage('USTED', rawCommand, 'user-msg');

                // 1) Audio de baja confianza: no se ejecuta a ciegas, se pide repetir.
                if (finalConfidence < MIN_CONFIDENCE) {
                    addChatMessage('SYSTEM', 'Audio poco claro, no se ejecutó nada.', 'system-msg');
                    flashStatusBanner('Audio poco claro, no se ejecutó nada.');
                    speak('No te escuché bien, repite el comando por favor.', 'J.A.R.V.I.S.');
                    return;
                }

                // 2) Palabra de activación: modelo "Rafael + comando" en UNA
                //    sola frase. Es obligatoria siempre (ya no hay toggle
                //    para desactivarla): filtra ruido/conversación de fondo
                //    sin gastar backend en ella, y es justamente lo que
                //    permite que la escucha esté siempre activa sin
                //    disparar comandos por accidente.
                const stripped = stripWakeWord(rawCommand);

                if (stripped === null) {
                    // Descarte intencional (falta la palabra de activación),
                    // pero visible: sin esto parece que Jarvis "no responde".
                    addChatMessage('SYSTEM', 'Ignorado: falta decir "Rafael" en la misma frase.', 'system-msg');
                    flashStatusBanner('Ignorado: falta decir "Rafael" en la misma frase.');
                    speechIndicator.textContent = 'Esperando comando (di "Ra" seguido del comando)...';
                    return;
                }
                if (!stripped) {
                    addChatMessage('SYSTEM', 'Dijiste solo "Rafael": incluye el comando en la misma frase.', 'system-msg');
                    flashStatusBanner('Dijiste solo "Rafael": incluye el comando en la misma frase.');
                    speechIndicator.textContent = 'Di "Rafael" seguido del comando en una sola frase...';
                    return;
                }

                handleVoiceCommand(stripped);
            }
        };

        recognition.onerror = (event) => {
            console.warn('STT Error:', event.error);
            lastSttError = event.error;
            if (event.error === 'not-allowed') {
                addChatMessage('SYSTEM', 'Permiso de micrófono denegado.', 'system-msg');
                stopListening();
            } else if (event.error === 'audio-capture') {
                addChatMessage('SYSTEM', 'No se detectó micrófono disponible.', 'system-msg');
                stopListening();
            } else if (event.error === 'network') {
                addChatMessage('SYSTEM', 'Problema de red en el reconocimiento de voz, reintentando...', 'system-msg');
            }
            // 'no-speech' no se reporta: es silencio normal, onend reintenta solo.
        };

        // La escucha es permanente: mientras no haya un motivo real para
        // detenerla (permiso denegado, sin micrófono — ver onerror, que ahí
        // sí llama a stopListening() y pone isListening=false), cualquier
        // corte del motor de reconocimiento (silencio prolongado, límite
        // interno del navegador, etc.) se resuelve reiniciándolo solo.
        recognition.onend = () => {
            if (!isListening) return;
            const delay = lastSttError === 'network' ? 2000 : 0;
            lastSttError = null;
            setTimeout(() => {
                try { recognition.start(); } catch (e) { stopListening(); }
            }, delay);
        };

        // Escucha siempre activa desde que carga la página: ya no depende
        // de que el usuario presione un botón. Queda protegida por la
        // palabra de activación "Rafael" (obligatoria, ver
        // recognition.onresult), así que dejarla siempre encendida no
        // dispara comandos por accidente con ruido de fondo o conversación.
        startListening();
    }

    // Pide el micrófono con mejoras de audio (cancelación de eco, reducción
    // de ruido, ganancia automática) y lo deja abierto para dos cosas: 1)
    // que el navegador/SO aplique ese procesamiento a la captura que usa el
    // Web Speech API por debajo (que no acepta un stream propio inyectado),
    // y 2) alimentar un AnalyserNode con la amplitud REAL de la voz, para
    // que la esfera de partículas reaccione a lo que de verdad se dice y
    // no a un patrón aleatorio simulado (ver JarvisOrb.attachAnalyser).
    let micStream = null;
    let micAudioCtx = null;

    async function startMicAnalyser() {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
        try {
            micStream = await navigator.mediaDevices.getUserMedia({
                audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
            });
            const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
            if (!AudioContextCtor || !window.JarvisOrb) return;
            micAudioCtx = new AudioContextCtor();
            const source = micAudioCtx.createMediaStreamSource(micStream);
            const analyserNode = micAudioCtx.createAnalyser();
            analyserNode.fftSize = 256;
            source.connect(analyserNode);
            window.JarvisOrb.attachAnalyser(analyserNode);
        } catch (e) {
            console.warn('No se pudo iniciar el analizador de audio del micrófono:', e);
        }
    }

    // Libera el stream y el AudioContext al dejar de escuchar: el micrófono
    // no debe quedar activo (indicador del navegador encendido) más tiempo
    // del necesario, ni dejar un AudioContext huérfano consumiendo CPU.
    function stopMicAnalyser() {
        if (window.JarvisOrb) window.JarvisOrb.detachAnalyser();
        if (micStream) {
            micStream.getTracks().forEach(track => track.stop());
            micStream = null;
        }
        if (micAudioCtx) {
            micAudioCtx.close().catch(() => {});
            micAudioCtx = null;
        }
    }

    async function startListening() {
        if (!recognition) return;
        await startMicAnalyser();
        try { recognition.start(); } catch (e) {}
    }

    // Quita el prefijo hasta (e incluyendo) la palabra de activación
    // ("Rafael"), exigiendo que sea la palabra completa (\b...\b) para no
    // confundirla con "iniciar", "inicial", "reiniciar", etc.
    // - null  -> no se encontró la palabra de activación en la frase.
    // - ''    -> se dijo "Rafael" solo, sin comando después.
    // - resto -> el comando ya limpio, sin la palabra de activación.
    function stripWakeWord(text) {
        const match = text.match(WAKE_WORD_PATTERN);
        if (!match) return null;
        return text.slice(match.index + match[0].length).replace(/^[\s,.:]+/, '');
    }

    // Comandos que se resuelven localmente (sin invocar a Claude). Devuelve
    // true si ya quedó resuelto y no hay que seguir procesando.
    function handleLocalCommand(command) {
        if (STOP_PATTERN.test(command)) {
            stopAllSpeechAndListening();
            return true;
        }

        if (REPEAT_PATTERN.test(command)) {
            speak(lastJarvisResponse || 'Aún no tengo nada que repetir, Señor.', 'J.A.R.V.I.S.');
            return true;
        }

        const scopeMatch = command.match(SCOPE_CHANGE_PATTERN_B) || command.match(SCOPE_CHANGE_PATTERN_A);
        if (scopeMatch && scopeMatch[1] && scopeMatch[1].trim()) {
            requestScopeUpdate(scopeMatch[1].trim());
            return true;
        }

        return false;
    }

    // "confirmed" viaja hasta el backend (ver sendToLocalAgent): el server
    // vuelve a validar que un comando destructivo venga con este flag en
    // true, así que hay que propagarlo también a través de la cola.
    function dispatchCommand(command, confirmed = false) {
        // Si ya hay una ejecución de comando en curso, se encola en vez de
        // dispararla en paralelo: evita saturar el backend (una sola sesión
        // de Claude Code a la vez) con peticiones solapadas mientras la
        // escucha continua sigue captando voz.
        if (isProcessingAPI) {
            commandQueue.push({ command, confirmed });
            addChatMessage('SYSTEM', `Comando en cola (${commandQueue.length} pendiente${commandQueue.length > 1 ? 's' : ''})...`, 'system-msg');
            refreshStatusBanner();
        } else {
            sendToLocalAgent(command, confirmed);
        }
    }

    // Punto único de entrada para un comando de voz ya limpio (sin palabra
    // de activación): resuelve control local, exige confirmación para
    // acciones destructivas y por último lo despacha a Claude.
    function handleVoiceCommand(command) {
        if (pendingConfirmation) {
            if (CONFIRM_WORDS.test(command)) {
                const confirmedCommand = pendingConfirmation;
                pendingConfirmation = null;
                refreshStatusBanner();
                dispatchCommand(confirmedCommand, true);
                return;
            }
            if (CANCEL_WORDS.test(command)) {
                pendingConfirmation = null;
                refreshStatusBanner();
                addChatMessage('SYSTEM', 'Acción cancelada.', 'system-msg');
                speak('Cancelado, Señor.', 'J.A.R.V.I.S.');
                return;
            }
            // No confirmó ni canceló: se descarta la pendiente y se evalúa
            // el nuevo comando desde cero.
            pendingConfirmation = null;
            refreshStatusBanner();
        }

        if (handleLocalCommand(command)) return;

        if (DESTRUCTIVE_PATTERN.test(command)) {
            pendingConfirmation = command;
            refreshStatusBanner();
            addChatMessage('SYSTEM', `Acción sensible detectada. Di "confirmar" para ejecutar: "${command}"`, 'system-msg');
            speak('Esa acción modifica o borra archivos. Di confirmar para ejecutarla, Señor.', 'J.A.R.V.I.S.');
            return;
        }

        dispatchCommand(command);
    }

    // Detención "dura": solo se llama ante un motivo real por el que ya no
    // se puede escuchar (permiso de micrófono denegado, sin hardware — ver
    // recognition.onerror). No hay botón manual que la dispare: la escucha
    // ya no es una opción que el usuario prenda/apague.
    function stopListening() {
        isListening = false;
        stopMicAnalyser();
        sttStatus.textContent = 'STANDBY';
        sttStatus.className = 'widget-value';

        if (!isSpeaking && !isProcessingAPI) {
            setOrbState('idle');
            currentStateTag.textContent = 'MODO: ESPERA';
            speechIndicator.textContent = 'Sin acceso al micrófono.';
        }

        if (recognition) {
            try { recognition.stop(); } catch (e) {}
        }
    }

    btnTest.addEventListener('click', () => {
        speak('Sistemas de búsqueda enfocada activos y listos para procesar sus instrucciones.');
    });

    btnClear.addEventListener('click', () => {
        chatHistory.innerHTML = '';
        addChatMessage('SYSTEM', 'Historial de transcripción limpiado.');
    });

    // -------------------------------------------------------------
    // 4b. Mostrar / Ocultar paneles laterales (transcripción y controles)
    // -------------------------------------------------------------
    const btnToggleTranscript = document.getElementById('btn-toggle-transcript');
    const toggleTranscriptText = document.getElementById('toggle-transcript-text');
    const hudMain = document.getElementById('hud-main');
    const rightPanel = document.getElementById('right-panel');

    if (btnToggleTranscript && hudMain && rightPanel) {
        btnToggleTranscript.addEventListener('click', () => {
            const hidden = rightPanel.classList.toggle('panel-hidden');
            hudMain.classList.toggle('right-hidden', hidden);
            toggleTranscriptText.textContent = hidden ? 'MOSTRAR TRANSCRIPCIÓN' : 'OCULTAR TRANSCRIPCIÓN';
        });
    }

    // Panel de ENFOQUE & CONTROLES: nace colapsado (panel-hidden ya viene
    // marcado en el HTML) para dejarle todo el ancho posible a la esfera;
    // este botón lo abre/cierra igual que el de la transcripción.
    const btnToggleControls = document.getElementById('btn-toggle-controls');
    const toggleControlsText = document.getElementById('toggle-controls-text');
    const leftPanel = document.getElementById('left-panel');

    if (btnToggleControls && hudMain && leftPanel) {
        btnToggleControls.addEventListener('click', () => {
            const hidden = leftPanel.classList.toggle('panel-hidden');
            hudMain.classList.toggle('left-hidden', hidden);
            toggleControlsText.textContent = hidden ? 'MOSTRAR CONTROLES' : 'OCULTAR CONTROLES';
        });
    }

    // -------------------------------------------------------------
    // 5. Send Prompt to Local Agent Backend
    // -------------------------------------------------------------
    // Última acción reportada por el backend mientras un job corre, para
    // mostrarla junto a los segundos transcurridos (feedback en vivo de
    // "en qué paso va" sin necesidad de hablarlo por voz).
    let lastActionLabel = '';

    function startProcessingTimer(trackMode) {
        let seconds = 0;
        lastActionLabel = '';
        const baseText = trackMode
            ? 'Ejecutando consulta optimizada dentro de la ruta enfocada...'
            : 'Conversando con Claude...';
        speechIndicator.textContent = `${baseText} (0s)`;
        processingTimerId = setInterval(() => {
            seconds += 1;
            const suffix = (trackMode && lastActionLabel) ? ` · ${lastActionLabel}` : '';
            speechIndicator.textContent = `${baseText} (${seconds}s)${suffix}`;
        }, 1000);
    }

    function stopProcessingTimer() {
        if (processingTimerId) clearInterval(processingTimerId);
        processingTimerId = null;
    }

    // Al terminar una ejecución, si quedaron comandos en cola se procesa
    // el siguiente automáticamente (uno a la vez, nunca en paralelo).
    function processNextQueuedCommand() {
        if (commandQueue.length > 0) {
            const next = commandQueue.shift();
            refreshStatusBanner();
            sendToLocalAgent(next.command, next.confirmed);
        } else {
            refreshStatusBanner();
        }
    }

    function sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    // Narración de fase: NO cancela el habla en curso (a diferencia de
    // speak()), así los avisos de avance se encolan y se escuchan en orden
    // en vez de cortarse entre sí. Además queda en la transcripción.
    function speakProgress(text) {
        addChatMessage('J.A.R.V.I.S.', text, 'jarvis-msg');
        if (!synth) return;
        const utterance = new SpeechSynthesisUtterance(sanitizeForSpeech(text));
        const selectedIndex = voiceSelect.value;
        if (selectedIndex !== "" && voices[selectedIndex]) utterance.voice = voices[selectedIndex];
        utterance.pitch = FIXED_PITCH;
        utterance.rate = FIXED_RATE;
        utterance.lang = 'es-ES';
        synth.speak(utterance);
    }

    function trackStatusLabel(status) {
        switch (status) {
            case 'queued': return 'En cola...';
            case 'running': return 'En ejecución...';
            case 'done': return 'Completada';
            case 'error': return 'Con errores';
            case 'cancelled': return 'Cancelada';
            default: return 'Sin actividad';
        }
    }

    // Reconstruye el checklist del modal TRACK a partir del último estado
    // conocido (lastKnownPhases/lastKnownJobStatus). Se llama tanto al abrir
    // el modal como en cada tick de polling mientras está abierto, así que
    // los hitos se van palomeando solos sin que el usuario tenga que cerrar
    // y volver a abrir el modal.
    function renderTrackModal() {
        if (!trackModalList) return;
        trackModalList.innerHTML = '';

        if (!lastKnownPhases || lastKnownPhases.length === 0) {
            trackModalList.innerHTML = '<div class="track-modal-empty">Sin actividad registrada todavía.</div>';
        } else {
            lastKnownPhases.forEach(p => {
                const li = document.createElement('li');
                let cls = 'track-phase-item';
                let icon = '';
                if (!p.ok) {
                    cls += ' error';
                    icon = '✕';
                } else if (p.active) {
                    cls += ' active';
                } else if (p.done) {
                    cls += ' done';
                    icon = '✓';
                }
                li.className = cls;
                li.innerHTML = `<span class="track-phase-icon">${icon}</span><span class="track-phase-label"></span>`;
                li.querySelector('.track-phase-label').textContent = p.label;
                trackModalList.appendChild(li);
            });
        }

        if (trackModalStatusEl) trackModalStatusEl.textContent = trackStatusLabel(lastKnownJobStatus);

        renderTrackFiles();
    }

    // Icono por tipo de acción sobre el documento, para distinguir de un
    // vistazo si Claude está escribiendo, editando o solo leyendo un archivo.
    const FILE_ACTION_ICONS = { 'Escribiendo': '📝', 'Editando': '✏️', 'Leyendo': '👁️' };

    // Lista de "qué documento se está editando" dentro del modal TRACK.
    // Se reconstruye igual que renderTrackModal: al abrir el modal y en
    // cada tick de polling, así el archivo activo se ve en vivo y pasa a
    // "completado" solo cuando el job realmente termina.
    function renderTrackFiles() {
        if (!trackFileList) return;
        trackFileList.innerHTML = '';

        if (!lastKnownFiles || lastKnownFiles.length === 0) {
            trackFileList.innerHTML = '<div class="track-modal-empty">Ningún documento tocado todavía.</div>';
            return;
        }

        lastKnownFiles.forEach(f => {
            const li = document.createElement('li');
            li.className = 'track-file-item' + (f.active ? ' active' : '');

            const icon = document.createElement('span');
            icon.className = 'track-file-icon';
            icon.textContent = FILE_ACTION_ICONS[f.action] || '📄';

            const action = document.createElement('span');
            action.className = 'track-file-action';
            action.textContent = f.action;

            const name = document.createElement('span');
            name.className = 'track-file-name';
            name.textContent = f.name;

            const status = document.createElement('span');
            status.className = 'track-file-status';
            status.textContent = f.active ? 'EDITANDO AHORA' : 'COMPLETADO';

            li.appendChild(icon);
            li.appendChild(action);
            li.appendChild(name);
            li.appendChild(status);
            trackFileList.appendChild(li);
        });
    }

    // Badge rojo en el botón flotante TRACK: número de documentos siendo
    // editados AHORA MISMO, visible sin tener que abrir el modal.
    function updateTrackFabBadge() {
        if (!trackFabBadge) return;
        const activeCount = (lastKnownFiles || []).filter(f => f.active).length;
        if (activeCount > 0) {
            trackFabBadge.textContent = String(activeCount);
            trackFabBadge.classList.remove('hidden');
        } else {
            trackFabBadge.classList.add('hidden');
        }
    }

    function openTrackModal() {
        trackModalOpen = true;
        if (trackModalOverlay) trackModalOverlay.classList.remove('hidden');
        renderTrackModal();
    }

    function closeTrackModal() {
        trackModalOpen = false;
        if (trackModalOverlay) trackModalOverlay.classList.add('hidden');
    }

    if (btnTrack) btnTrack.addEventListener('click', openTrackModal);
    if (btnTrackClose) btnTrackClose.addEventListener('click', closeTrackModal);
    if (trackModalOverlay) {
        trackModalOverlay.addEventListener('click', (e) => {
            if (e.target === trackModalOverlay) closeTrackModal();
        });
    }

    function openListeningModal() {
        if (listeningModalOverlay) listeningModalOverlay.classList.remove('hidden');
    }

    function closeListeningModal() {
        if (listeningModalOverlay) listeningModalOverlay.classList.add('hidden');
    }

    if (btnListening) btnListening.addEventListener('click', openListeningModal);
    if (btnListeningClose) btnListeningClose.addEventListener('click', closeListeningModal);
    if (listeningModalOverlay) {
        listeningModalOverlay.addEventListener('click', (e) => {
            if (e.target === listeningModalOverlay) closeListeningModal();
        });
    }

    const JOB_POLL_INTERVAL_MS = 1500;

    // Sondea el estado del job en el backend hasta que termine (o falle).
    // Esto es lo que da la persistencia real: el proceso de Claude Code
    // sigue corriendo en el servidor pase lo que pase con esta espera —
    // si el navegador se queda pollingeando 3 minutos porque la tarea real
    // tomó 3 minutos, no se corta nada a los 30s como antes.
    //
    // El feedback en vivo tiene dos niveles:
    // - Técnico, en la transcripción: una línea por cada herramienta que
    //   Claude ejecuta (`events`).
    // - Funcional, por voz Y en el modal TRACK: cada vez que el backend
    //   detecta un HITO nuevo ("Creando carpetas", "Moviendo archivos"...)
    //   se narra una sola vez, sin esperar a que termine toda la tarea.
    async function pollJob(jobId, trackMode) {
        let seenEvents = 0;
        let seenPhaseCount = 0;

        while (true) {
            if (jobCancelRequested) {
                jobCancelRequested = false;
                currentJobId = null;
                return;
            }

            let data;
            try {
                const res = await fetch(`/api/job/${jobId}?after=${seenEvents}`);
                if (!res.ok) throw new Error(`Error HTTP: ${res.status}`);
                data = await res.json();
            } catch (e) {
                console.error('Error consultando estado del job:', e);
                await sleep(JOB_POLL_INTERVAL_MS);
                continue;
            }

            if (jobCancelRequested) {
                jobCancelRequested = false;
                currentJobId = null;
                return;
            }

            // El "proceso de TRACK" (eventos técnicos en la transcripción +
            // fases narradas por voz) solo se muestra cuando el comando se
            // clasificó como una ACCIÓN sobre la computadora (ver
            // ACTION_PATTERN). Si es una consulta/charla que no toca el
            // disco, se ignoran events/phases por completo y la interacción
            // queda fluida: solo el filler y la respuesta final de Claude.
            if (data.events && data.events.length > 0) {
                if (trackMode) {
                    data.events.forEach(ev => addChatMessage('ACCIÓN ENFOCADA', ev, 'system-msg'));
                    lastActionLabel = data.events[data.events.length - 1];
                }
                seenEvents = data.event_count;
            }

            lastKnownJobStatus = data.status;
            lastKnownPhases = data.phases || [];
            // Documentos tocados (Write/Edit/Read) se registran siempre, sin
            // importar si el comando se clasificó como "acción" o como
            // charla: es información pasiva que solo se ve si el usuario
            // abre el modal TRACK, así que no rompe la interacción fluida.
            lastKnownFiles = data.files || [];
            updateTrackFabBadge();
            if (trackModalOpen) renderTrackModal();

            if (trackMode && lastKnownPhases.length > seenPhaseCount) {
                const newPhases = lastKnownPhases.slice(seenPhaseCount);
                // Dentro de un comando ya clasificado como acción, solo se
                // narran por voz las fases que son una ACCIÓN REAL concreta
                // (crear carpetas, mover, escribir, editar, ejecutar, buscar);
                // las fases administrativas ("Procesando con Claude",
                // "Analizando...", "Verificando...") quedan solo en el
                // checklist visual del modal TRACK, no se anuncian por voz.
                newPhases
                    .filter(p => p.voice && p.ok)
                    .forEach(p => speakProgress(p.label));
            }
            if (lastKnownPhases.length > seenPhaseCount) {
                seenPhaseCount = lastKnownPhases.length;
            }

            if (data.status === 'done') {
                if (data.current_scope) updateScopeUI(data.current_scope);

                if (data.usage) {
                    const q = data.usage.query;
                    if (q) {
                        addChatMessage(
                            'USO',
                            `Tokens: ${formatInt(q.total_tokens)} (entrada ${formatInt(q.input_tokens)}, salida ${formatInt(q.output_tokens)}, caché ${formatInt(q.cache_creation_input_tokens + q.cache_read_input_tokens)}) · Costo: ${formatUsd(q.cost_usd)}`,
                            'system-msg'
                        );
                    }
                    updateUsageUI(data.usage.accumulated);
                }

                const replyText = data.result || 'Búsqueda completada, Señor.';
                speak(replyText, 'J.A.R.V.I.S.');
                currentJobId = null;
                return;
            }

            if (data.status === 'error') {
                speak(data.error || 'Ocurrió un error procesando la instrucción, Señor.', 'J.A.R.V.I.S.');
                currentJobId = null;
                return;
            }

            if (data.status === 'cancelled') {
                // El usuario ya pidió silencio (DETENER HABLA/MUTE): solo se
                // deja constancia visual, no se habla nada más.
                addChatMessage('SYSTEM', data.error || 'Tarea cancelada.', 'system-msg');
                currentJobId = null;
                return;
            }

            await sleep(JOB_POLL_INTERVAL_MS);
        }
    }

    async function sendToLocalAgent(promptText, confirmed = false) {
        if (!promptText) return;

        const lower = promptText.toLowerCase();
        if (lower.includes('detener') || lower.includes('cállate') || lower.includes('silencio') || lower.includes('stop')) {
            stopAllSpeechAndListening();
            commandQueue = [];
            return;
        }

        // Clasificación de intención: ¿el comando le pide a Claude hacer algo
        // en la computadora (crear, mover, escribir, ejecutar, buscar en
        // disco...) o es una consulta/charla que no tiene nada que ver con
        // el disco? Solo en el primer caso se activa el proceso de TRACK.
        const trackMode = ACTION_PATTERN.test(promptText);

        isProcessingAPI = true;
        currentStateTag.textContent = trackMode
            ? 'MODO: BÚSQUEDA ENFOCADA EN PROCESO...'
            : 'MODO: CONVERSANDO CON CLAUDE...';
        setOrbState('speaking');
        startProcessingTimer(trackMode);

        // Acuse de recibo inmediato: el arranque del proceso de Claude Code
        // + la llamada a la API tardan varios segundos aunque el comando sea
        // simple. Sin esto, esos segundos se sienten como un silencio vacío.
        // No cuenta como "última respuesta" (trackAsLastResponse: false) para
        // no romper el comando local "repite".
        const filler = QUICK_FILLERS[Math.floor(Math.random() * QUICK_FILLERS.length)];
        speak(filler, 'J.A.R.V.I.S.', null, { trackAsLastResponse: false });

        try {
            const startRes = await fetch('/api/chat', {
                method: 'POST',
                headers: apiPostHeaders(),
                // "confirmed" repite del lado del servidor la misma confirmación
                // que ya se pidió por voz (ver DESTRUCTIVE_PATTERN en server.py):
                // el backend no confía en que el frontend haya preguntado de verdad.
                body: JSON.stringify({ message: promptText, confirmed })
            });

            if (startRes.status === 412) {
                // El backend detectó un verbo destructivo sin el flag de
                // confirmación (no debería pasar en el flujo normal, ya que
                // handleVoiceCommand ya pide "confirmar" antes de llegar acá,
                // pero si pasa, no hay que fingir que se ejecutó algo).
                addChatMessage('SYSTEM', 'El servidor rechazó el comando: requiere confirmación explícita.', 'system-msg');
                speak('Esa acción necesita confirmación explícita antes de ejecutarse, Señor.', 'J.A.R.V.I.S.');
                return;
            }
            if (!startRes.ok) throw new Error(`Error HTTP: ${startRes.status}`);
            const { job_id } = await startRes.json();

            currentJobId = job_id;
            lastKnownJobStatus = 'queued';
            lastKnownPhases = [];
            lastKnownFiles = [];
            updateTrackFabBadge();
            if (trackModalOpen) renderTrackModal();

            await pollJob(job_id, trackMode);

        } catch (err) {
            console.error('Error comunicando con Agente Local:', err);
            speak("Ocurrió un inconveniente al procesar la búsqueda en la ruta enfocar, Señor.");
        } finally {
            isProcessingAPI = false;
            stopProcessingTimer();
            processNextQueuedCommand();
        }
    }

    // -------------------------------------------------------------
    // 6. UI Helpers & Equalizer
    // -------------------------------------------------------------
    function addChatMessage(sender, text, cssClass = 'system-msg') {
        const msgDiv = document.createElement('div');
        msgDiv.className = `message ${cssClass}`;

        const senderSpan = document.createElement('span');
        senderSpan.className = 'msg-sender';
        senderSpan.textContent = sender;

        const pText = document.createElement('p');
        pText.textContent = text;

        const timeSpan = document.createElement('span');
        timeSpan.className = 'msg-time';
        timeSpan.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        msgDiv.appendChild(senderSpan);
        msgDiv.appendChild(pText);
        msgDiv.appendChild(timeSpan);

        chatHistory.appendChild(msgDiv);
        chatHistory.scrollTop = chatHistory.scrollHeight;
    }

});
