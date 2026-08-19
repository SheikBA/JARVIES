// -------------------------------------------------------------
// J.A.R.V.I.S. — Esfera de partículas reactiva (Three.js).
//
// Reemplaza al antiguo "arc-core" (anillos CSS + canvas de barras 2D).
// Adaptado de una demo standalone estilo Perplexity: 30k partículas en
// forma de esfera hueca, deformadas por ruido Simplex 3D + reactividad de
// audio, envueltas en capas tipo "loto" (wireframes anidados rotando).
//
// Diferencias respecto a la demo original:
// - Vive en un contenedor fijo del HUD (220x220), no en pantalla completa:
//   el tamaño/aspecto se toma del contenedor vía ResizeObserver, no de
//   window.innerWidth/innerHeight.
// - Expone una API de estados (idle/listening/speaking) en vez de un solo
//   toggle on/off, para calzar con los 3 modos reales de Jarvis.
// - En 'listening' reacciona a la amplitud REAL del micrófono (un
//   AnalyserNode que app.js conecta con attachAnalyser), no a Math.random().
// - En 'speaking' no hay señal de amplitud real (la Web Speech API no la
//   expone), así que reacciona a pulsos discretos por límite de palabra
//   (utterance.onboundary en app.js llama a pulse()).
// - Paletas alineadas al lenguaje de color ya establecido en el resto del
//   HUD (verde = escuchando, cian/violeta = hablando/procesando, cian/azul
//   = espera), en vez de la paleta magenta/ámbar de la demo original.
// -------------------------------------------------------------
window.JarvisOrb = (function () {
    if (typeof THREE === 'undefined') {
        console.error('JarvisOrb: THREE no está cargado (revisa que three.min.js se cargue antes de orb.js).');
        return { mount() {}, setState() {}, attachAnalyser() {}, detachAnalyser() {}, pulse() {} };
    }

    // Paletas por estado: mismos tres colores que el resto del HUD usa para
    // cada modo (ver :root en style.css), más una velocidad base de
    // torbellino que le da a cada estado una "personalidad" de movimiento.
    const PALETTES = {
        idle:      { c1: 0x00f0ff, c2: 0x0088ff, c3: 0x7000ff, speed: 0.25 },
        // Verde bien alejado del cian de 'idle' en el círculo cromático
        // (cian tiene B alto y R nulo; este verde es R+G altos y B nulo):
        // con blending aditivo, dos tonos "cian-verdosos" cercanos como
        // #00ffaa terminan leyéndose casi iguales una vez saturados a
        // blanco. Verificado visualmente que este salto SÍ se distingue.
        listening: { c1: 0x39ff33, c2: 0x0a7a2e, c3: 0xccff66, speed: 1.4 },
        speaking:  { c1: 0x00f0ff, c2: 0x7000ff, c3: 0xffffff, speed: 2.0 },
    };

    const vertexShader = `
        uniform float uTime;
        uniform float uAudioLevel;
        uniform float uSpeed;
        uniform vec3 uMouseLocal;

        attribute float aSize;
        attribute float aPhase;

        varying float vDisplacement;
        varying float vDistance;

        vec4 permute(vec4 x){return mod(((x*34.0)+1.0)*x, 289.0);}
        vec4 taylorInvSqrt(vec4 r){return 1.79284291400159 - 0.85373472095314 * r;}

        float snoise(vec3 v){
            const vec2  C = vec2(1.0/6.0, 1.0/3.0);
            const vec4  D = vec4(0.0, 0.5, 1.0, 2.0);

            vec3 i  = floor(v + dot(v, C.yyy));
            vec3 x0 = v - i + dot(i, C.xxx);

            vec3 g = step(x0.yzx, x0.xyz);
            vec3 l = 1.0 - g;
            vec3 i1 = min(g.xyz, l.zxy);
            vec3 i2 = max(g.xyz, l.zxy);

            vec3 x1 = x0 - i1 + 1.0 * C.xxx;
            vec3 x2 = x0 - i2 + 2.0 * C.xxx;
            vec3 x3 = x0 - 1.0 + 3.0 * C.xxx;

            i = mod(i, 289.0);
            vec4 p = permute(permute(permute(
                        i.z + vec4(0.0, i1.z, i2.z, 1.0))
                    + i.y + vec4(0.0, i1.y, i2.y, 1.0))
                    + i.x + vec4(0.0, i1.x, i2.x, 1.0));

            float n_ = 1.0/7.0;
            vec3  ns = n_ * D.wyz - D.xzx;

            vec4 j = p - 49.0 * floor(p * ns.z * ns.z);

            vec4 x_ = floor(j * ns.z);
            vec4 y_ = floor(j - 7.0 * x_);

            vec4 x = x_ * ns.x + ns.yyyy;
            vec4 y = y_ * ns.x + ns.yyyy;
            vec4 h = 1.0 - abs(x) - abs(y);

            vec4 b0 = vec4(x.xy, y.xy);
            vec4 b1 = vec4(x.zw, y.zw);

            vec4 s0 = floor(b0)*2.0 + 1.0;
            vec4 s1 = floor(b1)*2.0 + 1.0;
            vec4 sh = -step(h, vec4(0.0));

            vec4 a0 = b0.xzyw + s0.xzyw*sh.xxyy;
            vec4 a1 = b1.xzyw + s1.xzyw*sh.zzww;

            vec3 p0 = vec3(a0.xy, h.x);
            vec3 p1 = vec3(a0.zw, h.y);
            vec3 p2 = vec3(a1.xy, h.z);
            vec3 p3 = vec3(a1.zw, h.w);

            vec4 norm = taylorInvSqrt(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
            p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;

            vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
            m = m * m;
            return 42.0 * dot(m*m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
        }

        void main() {
            vec3 pos = position;
            float time = uTime * uSpeed;

            float angle = time * 0.2;
            mat2 rotY = mat2(cos(angle), -sin(angle), sin(angle), cos(angle));
            pos.xz = rotY * pos.xz;

            float noiseFreq = 1.2;
            vec3 noisePos = vec3(pos.x * noiseFreq + time, pos.y * noiseFreq + time * 0.5, pos.z * noiseFreq);
            float noiseVal = snoise(noisePos);

            float displacement = noiseVal * (0.3 + uAudioLevel * 2.0);
            pos += normalize(pos) * displacement;

            float distToMouse = distance(pos, uMouseLocal);
            float decomposeStr = smoothstep(2.5, 0.0, distToMouse);
            float chaos = snoise(pos * 4.0 + time * 2.0);

            pos += normalize(pos - uMouseLocal) * (decomposeStr * 1.5);
            pos += normalize(pos) * (chaos * decomposeStr * 2.5);

            vDisplacement = noiseVal;
            vDistance = length(pos);

            vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
            gl_Position = projectionMatrix * mvPosition;
            gl_PointSize = aSize * (45.0 / -mvPosition.z) * (1.0 + uAudioLevel * 0.5 + aPhase * 0.5);
        }
    `;

    const fragmentShader = `
        uniform vec3 uColor1;
        uniform vec3 uColor2;
        uniform vec3 uColor3;
        uniform float uAudioLevel;

        varying float vDisplacement;
        varying float vDistance;

        void main() {
            vec2 xy = gl_PointCoord.xy - vec2(0.5);
            float ll = length(xy);
            if (ll > 0.5) discard;

            float alpha = smoothstep(0.5, 0.0, ll);
            alpha *= pow(1.0 - ll, 1.5);

            float mixVal1 = smoothstep(-1.0, 1.0, vDisplacement);
            float mixVal2 = smoothstep(1.5, 3.5, vDistance);

            vec3 finalColor = mix(uColor1, uColor2, mixVal1);
            finalColor = mix(finalColor, uColor3, mixVal2 * (1.0 + uAudioLevel));
            finalColor += vec3(0.2) * uAudioLevel;

            gl_FragColor = vec4(finalColor, alpha * 0.9);
        }
    `;

    let renderer, scene, camera, material, particlesMesh, lotusGroup;
    let midMatPoints, midMatLines, outerMatLines;
    let clock, container, raycaster, proxyMesh, resizeObserver;
    let mounted = false;

    let state = 'idle';
    let analyser = null, analyserData = null;
    let currentAudio = 0, targetAudio = 0;
    let currentSpeed = PALETTES.idle.speed, targetSpeed = PALETTES.idle.speed;
    let echoPulse = 0;

    const mouse = new THREE.Vector2(-1000, -1000);
    const targetLocalMouse = new THREE.Vector3(999, 999, 999);
    const currentLocalMouse = new THREE.Vector3(999, 999, 999);

    let currentColor1, currentColor2, currentColor3;

    function buildScene() {
        scene = new THREE.Scene();
        scene.fog = new THREE.FogExp2(0x030712, 0.05);

        camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
        camera.position.z = 7;

        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        container.appendChild(renderer.domElement);

        clock = new THREE.Clock();

        const particleCount = 18000;
        const geometry = new THREE.BufferGeometry();
        const positions = new Float32Array(particleCount * 3);
        const sizes = new Float32Array(particleCount);
        const phases = new Float32Array(particleCount);

        for (let i = 0; i < particleCount; i++) {
            const theta = Math.random() * Math.PI * 2;
            const phi = Math.acos((Math.random() * 2) - 1);
            const r = 2.0 + (Math.random() - 0.5) * 0.4;

            positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
            positions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
            positions[i * 3 + 2] = r * Math.cos(phi);

            sizes[i] = Math.random() * 1.5 + 0.5;
            phases[i] = Math.random();
        }

        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
        geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

        lotusGroup = new THREE.Group();
        scene.add(lotusGroup);

        const coreGeo = new THREE.IcosahedronGeometry(0.6, 2);
        const coreMatLines = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.2 });
        const coreLines = new THREE.LineSegments(new THREE.WireframeGeometry(coreGeo), coreMatLines);
        lotusGroup.add(coreLines);

        const midGeo = new THREE.IcosahedronGeometry(1.2, 3);
        midMatPoints = new THREE.PointsMaterial({ color: 0x00ffff, size: 0.04, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending });
        const midPoints = new THREE.Points(midGeo, midMatPoints);
        midMatLines = new THREE.LineBasicMaterial({ color: 0x00ffff, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending });
        const midLines = new THREE.LineSegments(new THREE.WireframeGeometry(midGeo), midMatLines);
        lotusGroup.add(midPoints);
        lotusGroup.add(midLines);

        const outerGeo = new THREE.SphereGeometry(1.7, 24, 24);
        outerMatLines = new THREE.LineBasicMaterial({ color: 0xff00ff, transparent: true, opacity: 0.15, blending: THREE.AdditiveBlending });
        const outerLines = new THREE.LineSegments(new THREE.WireframeGeometry(outerGeo), outerMatLines);
        lotusGroup.add(outerLines);

        const idlePalette = PALETTES.idle;
        currentColor1 = new THREE.Color(idlePalette.c1);
        currentColor2 = new THREE.Color(idlePalette.c2);
        currentColor3 = new THREE.Color(idlePalette.c3);

        material = new THREE.ShaderMaterial({
            vertexShader,
            fragmentShader,
            uniforms: {
                uTime: { value: 0 },
                uAudioLevel: { value: 0 },
                uSpeed: { value: idlePalette.speed },
                uMouseLocal: { value: new THREE.Vector3(999, 999, 999) },
                uColor1: { value: currentColor1.clone() },
                uColor2: { value: currentColor2.clone() },
                uColor3: { value: currentColor3.clone() },
            },
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
        });

        particlesMesh = new THREE.Points(geometry, material);
        scene.add(particlesMesh);

        const proxyGeo = new THREE.SphereGeometry(2.0, 32, 32);
        const proxyMat = new THREE.MeshBasicMaterial({ visible: false });
        proxyMesh = new THREE.Mesh(proxyGeo, proxyMat);
        scene.add(proxyMesh);

        raycaster = new THREE.Raycaster();
    }

    function onPointerMove(event) {
        const rect = container.getBoundingClientRect();
        let clientX, clientY;
        if (event.changedTouches) {
            clientX = event.changedTouches[0].clientX;
            clientY = event.changedTouches[0].clientY;
        } else {
            clientX = event.clientX;
            clientY = event.clientY;
        }
        mouse.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        mouse.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    }

    function onPointerLeave() {
        mouse.x = -1000;
        mouse.y = -1000;
    }

    function resizeToContainer() {
        const w = container.clientWidth || 1;
        const h = container.clientHeight || 1;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
    }

    // Calcula amplitud RMS (0..1) de la señal de audio time-domain de un
    // AnalyserNode, con una ganancia para que voz normal se note.
    function readAnalyserLevel() {
        analyser.getByteTimeDomainData(analyserData);
        let sum = 0;
        for (let i = 0; i < analyserData.length; i++) {
            const v = (analyserData[i] - 128) / 128;
            sum += v * v;
        }
        const rms = Math.sqrt(sum / analyserData.length);
        return Math.min(1, rms * 4.5);
    }

    function animate() {
        if (!mounted) return;
        requestAnimationFrame(animate);
        const elapsedTime = clock.getElapsedTime();

        if (state === 'listening' && analyser) {
            const level = readAnalyserLevel();
            targetAudio = level;
            if (level > 0.1) echoPulse = 1.0;
        } else {
            // 'speaking' e 'idle' no tienen señal continua real: decaen solos
            // entre pulsos discretos (pulse(), disparado por app.js en cada
            // límite de palabra del TTS).
            targetAudio *= 0.92;
        }

        echoPulse += (0.0 - echoPulse) * 0.1;

        currentAudio += (targetAudio - currentAudio) * 0.15;
        currentSpeed += (targetSpeed - currentSpeed) * 0.05;

        const palette = PALETTES[state] || PALETTES.idle;
        currentColor1.lerp(new THREE.Color(palette.c1), 0.05);
        currentColor2.lerp(new THREE.Color(palette.c2), 0.05);
        currentColor3.lerp(new THREE.Color(palette.c3), 0.05);

        raycaster.setFromCamera(mouse, camera);
        const intersects = raycaster.intersectObject(proxyMesh);
        if (intersects.length > 0) {
            targetLocalMouse.copy(intersects[0].point);
        } else {
            targetLocalMouse.set(999, 999, 999);
        }
        currentLocalMouse.lerp(targetLocalMouse, 0.1);

        material.uniforms.uTime.value = elapsedTime;
        material.uniforms.uAudioLevel.value = currentAudio;
        material.uniforms.uSpeed.value = currentSpeed;
        material.uniforms.uMouseLocal.value.copy(currentLocalMouse);
        material.uniforms.uColor1.value.copy(currentColor1);
        material.uniforms.uColor2.value.copy(currentColor2);
        material.uniforms.uColor3.value.copy(currentColor3);

        particlesMesh.rotation.y = elapsedTime * 0.1;
        particlesMesh.rotation.z = Math.sin(elapsedTime * 0.2) * 0.1;

        lotusGroup.children[0].rotation.y = elapsedTime * -0.3;
        lotusGroup.children[1].rotation.x = elapsedTime * 0.15;
        lotusGroup.children[2].rotation.y = elapsedTime * 0.15;
        lotusGroup.children[3].rotation.z = elapsedTime * -0.05;

        const echoScale1 = 1.0 + (currentAudio * 0.6) + (echoPulse * 0.3);
        const echoScale2 = 1.0 + (currentAudio * 0.3) + (echoPulse * 0.6);
        lotusGroup.children[0].scale.set(echoScale1, echoScale1, echoScale1);
        lotusGroup.children[1].scale.set(echoScale2, echoScale2, echoScale2);
        lotusGroup.children[2].scale.set(echoScale2, echoScale2, echoScale2);

        midMatPoints.color.copy(currentColor1);
        midMatLines.color.copy(currentColor1);
        outerMatLines.color.copy(currentColor3);

        renderer.render(scene, camera);
    }

    function mount(containerEl) {
        if (mounted || !containerEl) return;
        container = containerEl;
        buildScene();
        resizeToContainer();

        resizeObserver = new ResizeObserver(resizeToContainer);
        resizeObserver.observe(container);

        container.addEventListener('mousemove', onPointerMove);
        container.addEventListener('touchmove', onPointerMove, { passive: true });
        container.addEventListener('mouseleave', onPointerLeave);

        mounted = true;
        animate();
    }

    // 'idle' | 'listening' | 'speaking'
    function setState(newState) {
        if (!PALETTES[newState] || newState === state) {
            if (PALETTES[newState]) state = newState;
            return;
        }
        state = newState;
        targetSpeed = PALETTES[newState].speed;
        if (newState !== 'listening') targetAudio = 0;
    }

    // AnalyserNode ya conectado a la fuente del micrófono (ver app.js,
    // startMicAnalyser). Se llama al entrar en 'listening'.
    function attachAnalyser(analyserNode) {
        analyser = analyserNode;
        analyserData = new Uint8Array(analyserNode.frequencyBinCount);
    }

    function detachAnalyser() {
        analyser = null;
        analyserData = null;
    }

    // Pulso discreto (ej. límite de palabra del TTS): simula un "golpe" de
    // energía puntual en vez de una señal continua de amplitud real.
    function pulse(strength = 0.6) {
        echoPulse = 1.0;
        targetAudio = Math.min(1, targetAudio + strength);
    }

    return { mount, setState, attachAnalyser, detachAnalyser, pulse };
})();
