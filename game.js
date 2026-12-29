const $ = id => document.getElementById(id);

async function bootLastSignal() {
    try {
        const T = await import('three');
        let post = {};
        try {
            const [composerModule, renderModule, bloomModule, shaderModule, outputModule, fxaaModule] =
                await Promise.all([
                    import('three/addons/postprocessing/EffectComposer.js'),
                    import('three/addons/postprocessing/RenderPass.js'),
                    import('three/addons/postprocessing/UnrealBloomPass.js'),
                    import('three/addons/postprocessing/ShaderPass.js'),
                    import('three/addons/postprocessing/OutputPass.js'),
                    import('three/addons/shaders/FXAAShader.js')
                ]);
            post = {
                EffectComposer: composerModule.EffectComposer,
                RenderPass: renderModule.RenderPass,
                UnrealBloomPass: bloomModule.UnrealBloomPass,
                ShaderPass: shaderModule.ShaderPass,
                OutputPass: outputModule.OutputPass,
                FXAAShader: fxaaModule.FXAAShader
            };
        } catch (addonError) {
            console.warn('Optional cinematic post-processing is unavailable; using the enhanced real-time renderer.', addonError);
        }
        main(T, post);
    } catch (error) {
        $('bootScreen')?.remove();
        $('menu').hidden = false;
        $('menu').textContent =
            'Startup failed. Check WebGL support and internet access. ' +
            error.message;
        console.error(error);
    }
}

bootLastSignal();

function main(T, post = {}) {
    // ========================================
    // RENDERER AND SCENE
    // ========================================
    // High-fidelity real-time renderer with scalable quality profiles.
    const renderer = new T.WebGLRenderer({
        antialias: true,
        alpha: false,
        depth: true,
        stencil: false,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false
    });
    const canvas = renderer.domElement;
    canvas.id = 'game-canvas';
    document.body.prepend(canvas);

    renderer.outputColorSpace = T.SRGBColorSpace;
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    renderer.info.autoReset = true;

    const scene = new T.Scene();
    const camera = new T.PerspectiveCamera(62, 1, 0.04, 650);
    const V = T.Vector3;
    let pixelRatioLimit = 1.45;
    let composer = null;
    let bloomPass = null;
    let fxaaPass = null;
    let vignettePass = null;

    function resize() {
        const pixelRatio = Math.min(window.devicePixelRatio || 1, pixelRatioLimit);
        renderer.setPixelRatio(pixelRatio);
        renderer.setSize(window.innerWidth, window.innerHeight);
        if (composer) {
            if (typeof composer.setPixelRatio === 'function') composer.setPixelRatio(pixelRatio);
            composer.setSize(window.innerWidth, window.innerHeight);
        }
        if (fxaaPass) {
            fxaaPass.material.uniforms.resolution.value.set(
                1 / (window.innerWidth * pixelRatio),
                1 / (window.innerHeight * pixelRatio)
            );
        }
        camera.aspect = window.innerWidth / window.innerHeight;
        camera.updateProjectionMatrix();
    }

    resize();
    window.addEventListener('resize', resize);

    scene.background = new T.Color(0x041020);
    scene.fog = new T.FogExp2(0x092238, 0.034);

    const sky = new T.HemisphereLight(0xc8edff, 0x35435f, 1.32);
    const ambientFill = new T.AmbientLight(0x91b8d2, 0.16);
    scene.add(sky, ambientFill);

    const shadowSun = new T.DirectionalLight(0xffdfbd, 1.45);
    shadowSun.position.set(-24, 38, 18);
    shadowSun.castShadow = true;
    shadowSun.shadow.mapSize.set(1024, 1024);
    shadowSun.shadow.camera.left = -28;
    shadowSun.shadow.camera.right = 28;
    shadowSun.shadow.camera.top = 30;
    shadowSun.shadow.camera.bottom = -30;
    shadowSun.shadow.camera.near = 0.5;
    shadowSun.shadow.camera.far = 100;
    shadowSun.shadow.bias = -0.00012;
    shadowSun.shadow.normalBias = 0.025;
    shadowSun.shadow.radius = 3.2;
    shadowSun.target.position.set(0, 0, 0);
    scene.add(shadowSun, shadowSun.target);

    const coolFill = new T.DirectionalLight(0x5a91ff, 0.34);
    coolFill.position.set(20, 12, -18);
    scene.add(coolFill);

    // Procedural panoramic city environment: a lightweight, self-contained
    // reflection source for wet floors, metallic trims and glass materials.
    const environmentCanvas = document.createElement('canvas');
    environmentCanvas.width = 1024;
    environmentCanvas.height = 512;
    const environmentContext = environmentCanvas.getContext('2d');
    const environmentGradient = environmentContext.createLinearGradient(0, 0, 0, 512);
    environmentGradient.addColorStop(0, '#050d20');
    environmentGradient.addColorStop(0.28, '#142b48');
    environmentGradient.addColorStop(0.56, '#53677a');
    environmentGradient.addColorStop(0.73, '#9b7966');
    environmentGradient.addColorStop(1, '#101c2a');
    environmentContext.fillStyle = environmentGradient;
    environmentContext.fillRect(0, 0, 1024, 512);

    const horizonGlow = environmentContext.createRadialGradient(710, 305, 12, 710, 305, 240);
    horizonGlow.addColorStop(0, 'rgba(255,205,151,0.76)');
    horizonGlow.addColorStop(0.28, 'rgba(255,159,111,0.19)');
    horizonGlow.addColorStop(1, 'rgba(255,159,111,0)');
    environmentContext.fillStyle = horizonGlow;
    environmentContext.fillRect(420, 80, 580, 430);

    for (let i = 0; i < 260; i++) {
        const x = Math.random() * 1024;
        const y = Math.random() * 235;
        const radius = Math.random() * 1.25 + 0.25;
        environmentContext.fillStyle = `rgba(218,237,255,${Math.random() * 0.55})`;
        environmentContext.beginPath();
        environmentContext.arc(x, y, radius, 0, Math.PI * 2);
        environmentContext.fill();
    }

    // Distant skyline silhouettes and warm/cyan window clusters.
    let skylineX = -10;
    while (skylineX < 1034) {
        const width = 22 + Math.random() * 52;
        const height = 65 + Math.random() * 175;
        const top = 512 - height;
        environmentContext.fillStyle = Math.random() > 0.45 ? '#101d30' : '#17273a';
        environmentContext.fillRect(skylineX, top, width, height);
        if (Math.random() > 0.68) {
            environmentContext.fillStyle = 'rgba(25,43,61,0.9)';
            environmentContext.fillRect(skylineX + width * 0.35, top - 18, width * 0.3, 18);
        }
        for (let wy = top + 12; wy < 490; wy += 13) {
            for (let wx = skylineX + 5; wx < skylineX + width - 3; wx += 9) {
                if (Math.random() > 0.76) {
                    environmentContext.fillStyle = Math.random() > 0.65
                        ? 'rgba(255,181,116,0.72)'
                        : 'rgba(91,207,239,0.62)';
                    environmentContext.fillRect(wx, wy, 2.6, 4.2);
                }
            }
        }
        skylineX += width + 5;
    }

    environmentContext.fillStyle = 'rgba(3,9,18,0.35)';
    environmentContext.fillRect(0, 475, 1024, 37);
    const environmentTexture = new T.CanvasTexture(environmentCanvas);
    environmentTexture.mapping = T.EquirectangularReflectionMapping;
    environmentTexture.colorSpace = T.SRGBColorSpace;
    environmentTexture.needsUpdate = true;
    scene.environment = environmentTexture;
    scene.environmentIntensity = 0.52;

    // Filmic post-processing: restrained neon bloom, subtle FXAA and a soft
    // vignette/grain pass. The renderer remains fully usable without the addons.
    if (
        post.EffectComposer && post.RenderPass && post.UnrealBloomPass &&
        post.ShaderPass && post.OutputPass && post.FXAAShader
    ) {
        try {
            composer = new post.EffectComposer(renderer);
            composer.addPass(new post.RenderPass(scene, camera));
            bloomPass = new post.UnrealBloomPass(
                new T.Vector2(window.innerWidth, window.innerHeight),
                0.34, 0.52, 0.78
            );
            composer.addPass(bloomPass);
            fxaaPass = new post.ShaderPass(post.FXAAShader);
            composer.addPass(fxaaPass);
            const vignetteShader = {
                uniforms: {
                    tDiffuse: { value: null },
                    darkness: { value: 0.28 },
                    grain: { value: 0.006 }
                },
                vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
                fragmentShader: `
                    uniform sampler2D tDiffuse;
                    uniform float darkness;
                    uniform float grain;
                    varying vec2 vUv;
                    void main() {
                        vec4 color = texture2D(tDiffuse, vUv);
                        vec2 centered = vUv - vec2(0.5);
                        float vignette = 1.0 - smoothstep(0.18, 0.82, dot(centered, centered) * 1.72);
                        color.rgb *= mix(1.0 - darkness, 1.0, vignette);
                        float noise = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
                        color.rgb += (noise - 0.5) * grain;
                        gl_FragColor = color;
                    }
                `
            };
            vignettePass = new post.ShaderPass(vignetteShader);
            composer.addPass(vignettePass);
            composer.addPass(new post.OutputPass());
        } catch (postError) {
            console.warn('Post-processing setup failed; using direct renderer.', postError);
            composer = null;
            bloomPass = null;
            fxaaPass = null;
            vignettePass = null;
        }
    }

    const graphicsProfiles = {
        performance: { pixelRatio: 1.0, shadows: false, shadowSize: 512, particles: 140, exposure: 1.05, postFX: false, bloom: 0 },
        high: { pixelRatio: 1.35, shadows: true, shadowSize: 1024, particles: 360, exposure: 1.10, postFX: true, bloom: 0.30 },
        cinematic: { pixelRatio: 1.7, shadows: true, shadowSize: 2048, particles: 620, exposure: 1.15, postFX: true, bloom: 0.52 }
    };
    let graphicsQuality = 'high';

    function applyGraphicsQuality(value) {
        graphicsQuality = graphicsProfiles[value] ? value : 'high';
        const profile = graphicsProfiles[graphicsQuality];
        pixelRatioLimit = profile.pixelRatio;
        renderer.shadowMap.enabled = profile.shadows;
        shadowSun.castShadow = profile.shadows;
        renderer.toneMappingExposure = profile.exposure;
        if (composer) {
            if (typeof composer.setPixelRatio === 'function') composer.setPixelRatio(profile.pixelRatio);
            composer.setSize(window.innerWidth, window.innerHeight);
        }
        if (bloomPass) {
            bloomPass.enabled = profile.postFX;
            bloomPass.strength = profile.bloom;
        }
        if (fxaaPass) fxaaPass.enabled = profile.postFX;
        if (vignettePass) {
            vignettePass.enabled = profile.postFX;
            vignettePass.uniforms.darkness.value = graphicsQuality === 'cinematic' ? 0.34 : 0.24;
            vignettePass.uniforms.grain.value = graphicsQuality === 'cinematic' ? 0.009 : 0.004;
        }
        if (shadowSun.shadow.mapSize.width !== profile.shadowSize) {
            shadowSun.shadow.mapSize.set(profile.shadowSize, profile.shadowSize);
            if (shadowSun.shadow.map) {
                shadowSun.shadow.map.dispose();
                shadowSun.shadow.map = null;
            }
        }
        shadowSun.shadow.camera.updateProjectionMatrix();
        renderer.shadowMap.needsUpdate = true;
        resize();
        try { localStorage.setItem('lastSignalMumbai2099.graphics', graphicsQuality); } catch (_) {}
        if (ambientMotes) {
            ambientMotes.visible = profile.particles > 0;
            ambientMotes.geometry.setDrawRange(0, profile.particles);
            ambientMotes.material.size = graphicsQuality === 'cinematic' ? 0.085 : 0.07;
        }
    }

    const blue = 0x36efff;
    const amber = 0xff8531;
    const steel = 0x324355;
    const dark = 0x101927;

    const solid = [];
    const cache = new Map();
    const cube = new T.BoxGeometry();

    function makeSurfaceTexture(mode = 'color') {
        const tile = document.createElement('canvas');
        tile.width = tile.height = 128;
        const ctx = tile.getContext('2d');
        const base = mode === 'roughness' ? 206 : 246;
        ctx.fillStyle = `rgb(${base},${base},${base})`;
        ctx.fillRect(0, 0, 128, 128);
        for (let i = 0; i < 1900; i++) {
            const shade = Math.floor(base + (Math.random() - 0.5) * (mode === 'roughness' ? 76 : 30));
            const size = Math.random() > 0.94 ? 2 : 1;
            ctx.fillStyle = `rgba(${shade},${shade},${shade},${mode === 'roughness' ? 0.48 : 0.34})`;
            ctx.fillRect(Math.random() * 128, Math.random() * 128, size, size);
        }
        if (mode === 'color') {
            ctx.strokeStyle = 'rgba(80,110,135,0.10)';
            ctx.lineWidth = 1;
            for (let y = 16; y < 128; y += 32) {
                ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(128, y + 2); ctx.stroke();
            }
        }
        const texture = new T.CanvasTexture(tile);
        texture.wrapS = texture.wrapT = T.RepeatWrapping;
        texture.repeat.set(2, 2);
        texture.anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);
        texture.needsUpdate = true;
        if (mode === 'color') texture.colorSpace = T.SRGBColorSpace;
        return texture;
    }

    const surfaceColorMap = makeSurfaceTexture('color');
    const surfaceRoughnessMap = makeSurfaceTexture('roughness');

    const past = new T.Group();
    const now = new T.Group();
    const hero = new T.Group();
    const memory = new T.Group();
    const stage2Past = new T.Group();
    const stage2Now = new T.Group();
    const stage3Past = new T.Group();
    const stage3Now = new T.Group();
    const stage4Past = new T.Group();
    const stage4Now = new T.Group();
    const stage5Past = new T.Group();
    const stage5Now = new T.Group();

    scene.add(
        past, now, hero, memory,
        stage2Past, stage2Now,
        stage3Past, stage3Now,
        stage4Past, stage4Now,
        stage5Past, stage5Now
    );

    // ========================================
    // PROCEDURAL GEOMETRY HELPERS
    // ========================================
    function box(
        x, y, z,
        w, h, d,
        color,
        parent = scene,
        block = false,
        lit = false
    ) {
        const key = color + ':' + lit;

        if (!cache.has(key)) {
            const material = lit
                ? new T.MeshBasicMaterial({ color, toneMapped: false })
                : new T.MeshStandardMaterial({
                    color,
                    map: surfaceColorMap,
                    roughnessMap: surfaceRoughnessMap,
                    bumpMap: surfaceRoughnessMap,
                    bumpScale: 0.012,
                    roughness: 0.76,
                    metalness: 0.20,
                    envMapIntensity: 0.38
                });
            cache.set(key, material);
        }

        const mesh = new T.Mesh(cube, cache.get(key));
        parent.add(mesh);
        mesh.position.set(x, y, z);
        mesh.scale.set(w, h, d);
        mesh.receiveShadow = !lit;
        mesh.castShadow = Boolean(block && !lit);
        if (block) solid.push(mesh);
        return mesh;
    }

    function glow(x, y, z, w, h, d, color, parent = scene) {
        return box(x, y, z, w, h, d, color, parent, false, true);
    }

    function sign(text, x, y, z, width, color, parent = scene) {
        const surface = document.createElement('canvas');
        surface.width = 1024;
        surface.height = 160;
        const ctx = surface.getContext('2d');
        const signGradient = ctx.createLinearGradient(0, 0, 1024, 160);
        signGradient.addColorStop(0, '#061322');
        signGradient.addColorStop(0.5, '#10283a');
        signGradient.addColorStop(1, '#061322');
        ctx.fillStyle = signGradient;
        ctx.fillRect(0, 0, 1024, 160);
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 13, 160);
        ctx.fillStyle = 'rgba(115,220,255,0.16)';
        ctx.fillRect(20, 18, 984, 2);
        ctx.fillRect(20, 140, 984, 2);
        ctx.fillStyle = 'rgba(255,255,255,0.045)';
        for (let x = 24; x < 1024; x += 36) ctx.fillRect(x, 22, 1, 116);
        ctx.font = '700 78px Inter, Segoe UI, sans-serif';
        ctx.textAlign = 'center';
        ctx.shadowColor = color;
        ctx.shadowBlur = 14;
        ctx.fillText(text, 512, 108, 950);

        const texture = new T.CanvasTexture(surface);
        texture.colorSpace = T.SRGBColorSpace;
        const mesh = new T.Mesh(
            new T.PlaneGeometry(width, width / 6.4),
            new T.MeshBasicMaterial({ map: texture, side: T.DoubleSide, toneMapped: false })
        );
        mesh.position.set(x, y, z);
        parent.add(mesh);
        return mesh;
    }

    const fixtureLights = [];
    const atmosphericShafts = [];
    function addAtmosphericShaft(parent, x, z, color, height = 7.2, radius = 1.25) {
        const shaft = new T.Mesh(
            new T.ConeGeometry(radius, height, 18, 1, true),
            new T.MeshBasicMaterial({
                color,
                transparent: true,
                opacity: 0.042,
                depthWrite: false,
                side: T.DoubleSide,
                blending: T.AdditiveBlending,
                toneMapped: false
            })
        );
        shaft.position.set(x, height * 0.5, z);
        parent.add(shaft);
        atmosphericShafts.push({ mesh: shaft, base: 0.042, phase: Math.random() * Math.PI * 2 });
        return shaft;
    }

    function pointLamp(parent, x, y, z, color, intensity = 30, distance = 15) {
        const lamp = new T.PointLight(color, intensity * 0.085, distance, 2);
        lamp.position.set(x, y, z);
        lamp.castShadow = false;
        parent.add(lamp);
        fixtureLights.push({ light: lamp, base: lamp.intensity, phase: Math.random() * Math.PI * 2 });
        return lamp;
    }

    function device(parent, x, z, label, color = blue) {
        box(x, 0.8, z, 0.9, 1.6, 0.7, 0x13283a, parent);
        glow(x, 1.05, z + 0.37, 0.66, 0.62, 0.035, color, parent);
        glow(x, 1.65, z + 0.37, 0.48, 0.045, 0.035, amber, parent);
        sign(label, x, 2.35, z, 3.2, color === amber ? '#ffae65' : '#6af3ff', parent);
    }

    // ========================================
    // STAGE 1: PLATFORM ZERO (PRESERVED)
    // ========================================
    box(0, -0.35, 0, 16, 0.7, 60, steel);
    box(0, 8, 0, 32, 0.5, 60, dark, scene, true);

    for (const side of [-1, 1]) {
        box(0, 3, side * 30, 32, 10, 0.5, dark, scene, true);
        box(side * 15, 3, 0, 1, 10, 60, steel, scene, true);
        box(side * 11, -1, 0, 7, 0.3, 60, dark);

        for (const x of [10, 12]) {
            box(side * x, -0.68, 0, 0.16, 0.25, 60, steel);
        }

        glow(side * 7.45, 0.012, 0, 0.09, 0.02, 60, amber);

        for (let z = -27; z < 30; z += 9) {
            const x = side * 5;
            box(x, 3.8, z, 1.1, 7.6, 1.1, steel, scene, true);
            box(x, 7, z, 2.6, 1.4, 2, dark);
            glow(x, 3, z + 0.56, 0.075, 5, 0.03, blue);
            box(side * 11, -0.79, z, 4, 0.08, 0.45, steel);
            glow(side * 3, 7.5, z, 0.18, 0.1, 8, blue, past);

            if (z % 2) {
                glow(side * 3, 7.5, z, 0.18, 0.1, 4, amber, now);
            }

            box(side * 11, 1.2, z, 4, 4, 8.9, steel, past);
            glow(side * 8.98, 1.8, z, 0.05, 1.1, 7, blue, past);
        }
    }

    for (let z = -29; z < 30; z += 2) {
        box(0, 0.004, z, 16, 0.008, 0.025, dark);
    }

    for (const z of [-20, 0, 20]) {
        box(0, 7.3, z, 29, 0.7, 0.8, steel);
        sign('PLATFORM ZERO', 0, 5, z, 8, '#64ecff');
        pointLamp(scene, 0, 4, z, z ? blue : amber, 95, 19);
        addAtmosphericShaft(scene, 0, z, z ? 0x56dfff : 0xffb06b, 7.8, 1.55);
    }

    sign('MUMBAI / मुंबई', 0, 3, -29.6, 13, '#ff8742');
    sign('KOLI AIR // FLY HOME', -4, 3, -9, 6, '#ff9440', past);
    const brokenAd = sign('KOLI // ERR_04', -4, 3, -9, 6, '#ff9440', now);
    brokenAd.rotation.z = 0.18;

    for (const x of [-2, 2]) {
        box(x, 0.55, 5, 3, 1.1, 1, dark, scene, true);
        glow(x, 1.11, 5, 3, 0.03, 0.1, amber);
    }

    // Stage 1 terminal and memory
    box(0, 0.92, -19, 1.6, 1.84, 1, dark, scene, true);
    glow(0, 1.35, -18.48, 1.3, 0.7, 0.04, blue);
    sign('SIGNAL TERMINAL', 0, 2.3, -19, 4, '#6affff');

    memory.position.set(3, 0, -12);
    for (let i = 0; i < 17; i++) {
        glow(0, 0.2 + i * 0.1, 0, i > 13 ? 0.32 : 0.55, 0.055, 0.32, amber, memory);
    }
    memory.visible = false;
    past.visible = false;

    // ========================================
    // STAGE 2: THE FORGOTTEN STATION (PRESERVED)
    // ========================================
    function createStage2() {
        box(0, -0.4, 92, 16, 0.8, 110, 0x172737, stage2Now);
        box(0, 8, 92, 16, 0.5, 110, 0x0b1725, stage2Now);

        for (const side of [-1, 1]) {
            box(side * 8, 3.5, 92, 0.6, 8, 110, 0x253747, stage2Now);
            glow(side * 7.65, 3.8, 92, 0.06, 5, 110, blue, stage2Now);
        }

        const zones = [
            { z: 43, label: 'ARRIVAL PLATFORM' },
            { z: 75, label: 'SIGNAL CORRIDOR' },
            { z: 105, label: 'MEMORY ARCHIVE' },
            { z: 132, label: 'RELAY CONTROL' }
        ];

        for (const zone of zones) {
            sign(zone.label, 0, 5.5, zone.z, 8, '#5cecff', stage2Now);
            box(-5.5, 3.5, zone.z, 0.8, 7, 0.8, steel, stage2Now);
            box(5.5, 3.5, zone.z, 0.8, 7, 0.8, steel, stage2Now);
            pointLamp(stage2Now, 0, 5.8, zone.z, blue, 30, 17);
            addAtmosphericShaft(stage2Now, 0, zone.z, 0x63eaff, 7.6, 1.25);
        }

        box(-4.5, 1.6, 43, 3, 3.2, 10, 0x293b4a, stage2Now);
        for (let z = 39; z < 48; z += 2) {
            glow(-2.9, 2.1, z, 0.05, 0.5, 1, amber, stage2Now);
        }

        for (let z = 63; z < 88; z += 5) {
            box(-5.8, 1.7, z, 0.8, 3.4, 1.2, dark, stage2Now);
            glow(-5.35, 2, z, 0.04, 1.8, 0.5, amber, stage2Now);
        }

        for (let i = 0; i < 5; i++) {
            const z = 98 + i * 3;
            const x = -4 + (i % 2) * 8;
            box(x, 2, z, 1, 4, 1, 0x253e52, stage2Past);
            glow(x, 2, z, 0.1, 3, 0.1, blue, stage2Past);
            glow(x, 2, z, 0.1, 3, 0.1, amber, stage2Now);
        }

        box(0, 1.5, 139, 5, 3, 0.8, 0x152d40, stage2Now);
        glow(0, 2.1, 138.55, 3.8, 1.1, 0.05, blue, stage2Now);
        sign('CENTRAL RELAY', 0, 4.2, 138, 6, '#63edff', stage2Now);
        box(0, 1.5, 139, 5, 3, 0.8, 0x31536a, stage2Past);
        glow(0, 2.1, 138.55, 3.8, 1.1, 0.05, amber, stage2Past);

        for (const x of [-5, 5]) {
            box(x, 0.5, 120, 1.5, 1, 2, 0x26333e, stage2Now);
        }
    }

    createStage2();

    // Distinctive station props keep the first two chapters from feeling empty.
    function addPlatformServiceDetails(parent, accent, isPast = false) {
        for (const side of [-1, 1]) {
            for (const z of [-16, -5, 7, 19]) {
                box(side * 6.65, 1.38, z, 0.38, 1.95, 1.22, 0x1a2b3d, parent);
                box(side * 6.42, 1.40, z, 0.045, 1.35, 0.88, 0x071522, parent);
                glow(side * 6.385, 1.42, z - 0.06, 0.025, 0.72, 0.58, accent, parent);
                glow(side * 6.38, 2.16, z + 0.30, 0.03, 0.05, 0.32, isPast ? 0xffbd78 : 0x8dffca, parent);
                box(side * 6.42, 0.28, z, 0.52, 0.15, 1.42, 0x34495b, parent);
            }
        }
    }
    addPlatformServiceDetails(now, 0x48cfee, false);
    addPlatformServiceDetails(past, 0xffb06b, true);

    for (const z of [49, 88, 126]) {
        for (const side of [-1, 1]) {
            const x = side * 6.95;
            box(x, 1.35, z, 0.46, 2.3, 1.6, 0x152c40, stage2Now);
            box(x - side * 0.25, 1.5, z, 0.035, 1.55, 1.1, 0x061522, stage2Now);
            glow(x - side * 0.275, 1.72, z - 0.05, 0.025, 0.78, 0.8, 0x55dfff, stage2Now);
            glow(x - side * 0.28, 2.55, z, 0.03, 0.06, 0.8, 0xffa968, stage2Now);
            pointLamp(stage2Now, x - side * 0.38, 2.7, z, 0x55dfff, 14, 7);
        }
    }
    // Ceiling cable trays and station wayfinding strips; no collision meshes are added.
    for (let z = 48; z <= 137; z += 18) {
        box(0, 7.45, z, 10.8, 0.12, 0.38, 0x263d50, stage2Now);
        glow(0, 7.36, z, 8.8, 0.025, 0.11, 0x48d9f0, stage2Now);
        box(-4.8, 0.025, z + 4, 1.05, 0.025, 0.36, 0x496173, stage2Now);
        box(4.8, 0.025, z + 4, 1.05, 0.025, 0.36, 0x496173, stage2Now);
    }
    stage2Past.visible = false;
    stage2Now.visible = true;

    // ========================================
    // STAGE 3: THE SUNKEN DISTRICT
    // ========================================
    const stage3Barriers = {};
    let underwaterWater = null;
    let underwaterWaterBasePositions = null;
    let underwaterParticles = null;
    let stage3RainPositions = null;
    let stage3RainSpeeds = null;
    let stage3RainGeometry = null;
    const waterRippleRings = [];
    let coreRings = [];
    let fragment03Object = null;

    function createStage3() {
        // Flooded street bed and a dry historical version.
        box(0, -0.65, 244, 20, 0.8, 184, 0x153344, stage3Now);
        box(0, -0.65, 244, 20, 0.8, 184, 0x384653, stage3Past);

        // Side structures create depth without blocking the central route.
        for (const side of [-1, 1]) {
            for (let i = 0; i < 5; i++) {
                const z = 178 + i * 32;
                const height = 7 + (i % 2) * 2;
                box(side * 10.5, height / 2 - 0.2, z, 3.5, height, 22,
                    0x172b3c, stage3Now);
                box(side * 10.5, height / 2 - 0.2, z, 3.5, height, 22,
                    0x425363, stage3Past);

                for (let row = 0; row < 3; row++) {
                    for (let col = 0; col < 2; col++) {
                        const wx = side * (9.05 + col * 1.0);
                        const wy = 1.7 + row * 1.8;
                        glow(wx, wy, z - 7 + row * 0.4, 0.07, 0.65, 1.5,
                            (i + row + col) % 2 ? blue : amber, stage3Now);
                        glow(wx, wy, z - 7 + row * 0.4, 0.07, 0.65, 1.5,
                            0xffba69, stage3Past);
                    }
                }
            }
        }

        // Neon wayfinding and flooded district entrance.
        sign('MUMBAI / SUNKEN DISTRICT', 0, 5.1, 164, 11, '#64ecff', stage3Now);
        sign('WARD 09 // COASTAL LINK', 0, 5.1, 164, 11, '#ffb56f', stage3Past);
        for (const x of [-7.8, 7.8]) {
            box(x, 3, 164, 0.7, 6, 0.7, 0x2b4756, stage3Now);
            glow(x, 3.2, 164.4, 0.15, 4.5, 0.08, blue, stage3Now);
            pointLamp(stage3Now, x, 5, 164, blue, 24, 13);
        }

        // Submerged Market Street: stalls, signs, awnings and abandoned vehicles.
        const marketShops = [
            { x: -7.0, z: 190, name: 'FISH MARKET', c: 0x1c4654 },
            { x: 7.0, z: 197, name: 'KOLI BAZAAR', c: 0x3b3140 },
            { x: -7.0, z: 207, name: 'REPAIR 09', c: 0x253b4a }
        ];

        for (const shop of marketShops) {
            box(shop.x, 1.6, shop.z, 3.4, 3.2, 5, shop.c, stage3Now);
            box(shop.x, 3.35, shop.z, 4.2, 0.35, 5.6, 0x172e40, stage3Now);
            glow(shop.x, 2.1, shop.z + 2.55, 2.5, 0.7, 0.06, blue, stage3Now);
            sign(shop.name, shop.x, 4.0, shop.z + 2.7, 3.6, '#63eeff', stage3Now);
            box(shop.x, 1.6, shop.z, 3.4, 3.2, 5, 0x46525a, stage3Past);
            glow(shop.x, 2.1, shop.z + 2.55, 2.5, 0.7, 0.06, amber, stage3Past);
            sign(shop.name, shop.x, 4.0, shop.z + 2.7, 3.6, '#ffc17b', stage3Past);
        }

        // Market stall counters.
        for (const z of [193, 202, 211]) {
            box(-3.7, 0.55, z, 2.2, 1.1, 1.5, 0x3c4b51, stage3Now);
            box(3.7, 0.55, z + 2, 2.2, 1.1, 1.5, 0x3c4b51, stage3Now);
            glow(-3.7, 1.13, z, 1.8, 0.04, 1.2, amber, stage3Now);
            glow(3.7, 1.13, z + 2, 1.8, 0.04, 1.2, blue, stage3Now);
        }

        // Abandoned compact vehicles, kept outside the centre lane.
        function vehicle(x, z, color) {
            box(x, 0.65, z, 2.8, 1.1, 4.8, color, stage3Now);
            box(x, 1.28, z - 0.3, 2.15, 0.75, 2.35, 0x132431, stage3Now);
            glow(x - 0.95, 0.58, z + 2.42, 0.32, 0.2, 0.05, amber, stage3Now);
            glow(x + 0.95, 0.58, z + 2.42, 0.32, 0.2, 0.05, amber, stage3Now);
            box(x, 0.65, z, 2.8, 1.1, 4.8, 0x4a5960, stage3Past);
            box(x, 1.28, z - 0.3, 2.15, 0.75, 2.35, 0x6a7b80, stage3Past);
        }
        vehicle(-5.7, 185, 0x273c4b);
        vehicle(5.6, 208, 0x3b3440);

        // Scanner clue terminals in the market.
        device(stage3Now, -3.2, 195.5, 'POWER LOG', blue);
        device(stage3Past, 3.2, 202.5, 'OLD BUS MAP', amber);
        glow(-3.2, 2.75, 195.5, 0.8, 0.08, 0.08, blue, stage3Now);
        glow(3.2, 2.75, 202.5, 0.8, 0.08, 0.08, amber, stage3Past);

        // Power relay console and its gate.
        device(stage3Now, 0, 212, 'FLOOD POWER', blue);
        device(stage3Past, 0, 212, 'POWER GRID', amber);
        stage3Barriers.power = box(0, 2.05, 222, 18, 4.1, 0.55, 0x17404c, stage3Now);
        glow(0, 4.25, 222, 18, 0.12, 0.7, amber, stage3Now);
        sign('POWER SEALED', 0, 5.2, 222, 7, '#ff9a54', stage3Now);

        // Metro tunnel: recessed frame, rail grooves and signal equipment.
        box(0, 5.3, 235, 18, 0.6, 0.7, 0x304451, stage3Now);
        for (const side of [-1, 1]) {
            box(side * 8.3, 2.8, 241, 0.7, 5.6, 23, 0x263f4e, stage3Now);
            glow(side * 7.9, 2.8, 241, 0.08, 4.2, 22, blue, stage3Now);
            box(side * 8.3, 2.8, 241, 0.7, 5.6, 23, 0x52616a, stage3Past);
            glow(side * 7.9, 2.8, 241, 0.08, 4.2, 22, amber, stage3Past);
        }
        for (const x of [-1.6, 1.6]) {
            box(x, -0.16, 241, 0.15, 0.08, 28, 0x82949a, stage3Now);
            box(x, -0.16, 241, 0.15, 0.08, 28, 0x9a9b8b, stage3Past);
        }
        sign('METRO LINE 09 // CLOSED', 0, 5.25, 233, 8, '#69efff', stage3Now);
        sign('COASTAL LINK / SIGNAL PATH', 0, 5.25, 233, 8, '#ffc17b', stage3Past);

        device(stage3Now, -3.2, 237, 'CARRIER TRACE', blue);
        device(stage3Past, 3.2, 244, 'ARCHIVE WAVE', amber);
        device(stage3Now, 0, 254.5, 'SIGNAL MATCH', blue);
        device(stage3Past, 0, 254.5, 'OLD FREQUENCY', amber);

        // Signal gate opens after the pattern is restored.
        stage3Barriers.signal = box(0, 2.05, 264, 18, 4.1, 0.55, 0x17404c, stage3Now);
        glow(0, 4.25, 264, 18, 0.12, 0.7, blue, stage3Now);
        sign('FACILITY LOCKED', 0, 5.2, 264, 7, '#65eaff', stage3Now);

        // Underwater communication facility.
        box(0, 5.6, 278, 18, 0.7, 0.7, 0x2a4958, stage3Now);
        for (const side of [-1, 1]) {
            box(side * 8.6, 3.3, 281, 0.8, 6.6, 31, 0x1a3447, stage3Now);
            glow(side * 8.15, 3.3, 281, 0.08, 5.1, 29, blue, stage3Now);
            box(side * 8.6, 3.3, 281, 0.8, 6.6, 31, 0x46545a, stage3Past);
            glow(side * 8.15, 3.3, 281, 0.08, 5.1, 29, amber, stage3Past);
        }
        sign('UNDERWATER COMMUNICATION FACILITY', 0, 5.6, 270, 10, '#66efff', stage3Now);
        sign('COASTAL SIGNAL EXCHANGE', 0, 5.6, 270, 10, '#ffc17b', stage3Past);

        device(stage3Now, -3.2, 278, 'CORE TELEMETRY', blue);
        device(stage3Past, 3.2, 284, 'HARMONIC RECORD', amber);
        device(stage3Now, 0, 296, 'SIGNAL CORE', blue);
        device(stage3Past, 0, 296, 'ORIGINAL CORE', amber);

        // Core gate and chamber.
        stage3Barriers.core = box(0, 2.1, 306, 18, 4.2, 0.6, 0x193a4b, stage3Now);
        glow(0, 4.35, 306, 18, 0.14, 0.75, amber, stage3Now);
        sign('CORE CHAMBER SEALED', 0, 5.3, 306, 8, '#ffb36f', stage3Now);

        box(0, -0.55, 321, 20, 0.6, 24, 0x1c3444, stage3Now);
        box(0, 5.7, 321, 20, 0.55, 24, 0x102334, stage3Now);
        for (const side of [-1, 1]) {
            box(side * 9, 2.6, 321, 0.6, 6.2, 24, 0x264353, stage3Now);
            glow(side * 8.65, 2.8, 321, 0.08, 4.8, 20, blue, stage3Now);
        }

        const core = new T.Group();
        core.position.set(0, 2.1, 321);
        stage3Now.add(core);
        const coreSphere = new T.Mesh(
            new T.IcosahedronGeometry(1.25, 1),
            new T.MeshPhongMaterial({
                color: 0x2acbe8,
                emissive: 0x063d5c,
                shininess: 100,
                transparent: true,
                opacity: 0.92
            })
        );
        core.add(coreSphere);

        for (let i = 0; i < 3; i++) {
            const ring = new T.Mesh(
                new T.TorusGeometry(2 + i * 0.45, 0.055, 8, 72),
                new T.MeshBasicMaterial({ color: i === 1 ? amber : blue })
            );
            ring.rotation.x = Math.PI / 2 + i * 0.25;
            ring.rotation.y = i * 0.55;
            core.add(ring);
            coreRings.push(ring);
        }
        sign('SIGNAL CORE / NODE 03', 0, 5.2, 321, 7, '#72f4ff', stage3Now);
        pointLamp(stage3Now, 0, 2.4, 321, blue, 55, 19);

        // Fragment 03 is visible only after the core has been synchronised.
        fragment03Object = new T.Group();
        fragment03Object.position.set(0, 1.75, 317.2);
        stage3Now.add(fragment03Object);
        const fragmentCrystal = new T.Mesh(
            new T.OctahedronGeometry(0.48, 1),
            new T.MeshPhongMaterial({
                color: 0x8df8ff,
                emissive: 0x087b9b,
                shininess: 110,
                transparent: true,
                opacity: 0.96
            })
        );
        fragment03Object.add(fragmentCrystal);
        const fragmentHalo = new T.Mesh(
            new T.TorusGeometry(0.78, 0.035, 8, 48),
            new T.MeshBasicMaterial({ color: amber })
        );
        fragmentHalo.rotation.x = Math.PI / 2;
        fragment03Object.add(fragmentHalo);
        fragment03Object.visible = false;

        // Historical district shows a dry street and the original hidden cable path.
        for (let z = 180; z <= 300; z += 12) {
            glow(0, -0.13, z, 0.18, 0.06, 7, 0xffa65d, stage3Past);
        }
        for (const x of [-4.8, 4.8]) {
            for (let z = 190; z <= 294; z += 24) {
                glow(x, 0.03, z, 0.1, 0.08, 1.6, amber, stage3Past);
            }
        }

        // Transparent flood surface. It is hidden in Memory Echo.
        const waterGeometry = new T.PlaneGeometry(19.5, 178, 32, 180);
        const waterMaterial = new T.MeshPhysicalMaterial({
            color: 0x0b526a,
            metalness: 0.24,
            roughness: 0.16,
            clearcoat: 1.0,
            clearcoatRoughness: 0.08,
            reflectivity: 0.88,
            envMapIntensity: 0.78,
            transparent: true,
            opacity: 0.38,
            side: T.DoubleSide,
            depthWrite: false
        });
        underwaterWater = new T.Mesh(waterGeometry, waterMaterial);
        underwaterWaterBasePositions = waterGeometry.attributes.position.array.slice();
        waterGeometry.attributes.position.setUsage(T.DynamicDrawUsage);
        underwaterWater.rotation.x = -Math.PI / 2;
        underwaterWater.position.set(0, 0.72, 244);
        stage3Now.add(underwaterWater);

        for (let i = 0; i < 18; i++) {
            const side = i % 2 === 0 ? -1 : 1;
            const z = 174 + Math.floor(i / 2) * 15.5;
            const ripple = new T.Mesh(
                new T.TorusGeometry(0.25 + (i % 3) * 0.08, 0.012, 5, 36),
                new T.MeshBasicMaterial({
                    color: i % 3 === 0 ? 0x8deaff : 0x58cde4,
                    transparent: true,
                    opacity: 0.13,
                    depthWrite: false,
                    blending: T.AdditiveBlending
                })
            );
            ripple.rotation.x = Math.PI / 2;
            ripple.position.set(side * (4.5 + (i % 4) * 0.72), 0.746, z);
            stage3Now.add(ripple);
            waterRippleRings.push({ mesh: ripple, phase: i * 0.73, speed: 0.6 + (i % 4) * 0.13 });
        }

        // Lightweight floating debris and bubble particles.
        const particleCount = 340;
        const particlePositions = new Float32Array(particleCount * 3);
        for (let i = 0; i < particleCount; i++) {
            particlePositions[i * 3] = (Math.random() - 0.5) * 17;
            particlePositions[i * 3 + 1] = 0.9 + Math.random() * 6.5;
            particlePositions[i * 3 + 2] = 158 + Math.random() * 174;
        }
        const particleGeometry = new T.BufferGeometry();
        particleGeometry.setAttribute(
            'position',
            new T.BufferAttribute(particlePositions, 3)
        );
        underwaterParticles = new T.Points(
            particleGeometry,
            new T.PointsMaterial({
                color: 0x9aefff,
                size: 0.055,
                transparent: true,
                opacity: 0.65,
                depthWrite: false
            })
        );
        scene.add(underwaterParticles);
        underwaterParticles.visible = false;

        // Rain streaks cross the flooded district and fade naturally into the fog.
        const rainDropCount = 280;
        stage3RainPositions = new Float32Array(rainDropCount * 6);
        stage3RainSpeeds = new Float32Array(rainDropCount);
        for (let i = 0; i < rainDropCount; i++) {
            const p = i * 6;
            const x = (Math.random() - 0.5) * 18.5;
            const y = 2.0 + Math.random() * 11.0;
            const z = 162 + Math.random() * 172;
            stage3RainPositions[p] = x;
            stage3RainPositions[p + 1] = y;
            stage3RainPositions[p + 2] = z;
            stage3RainPositions[p + 3] = x - 0.035;
            stage3RainPositions[p + 4] = y - 0.42;
            stage3RainPositions[p + 5] = z + 0.11;
            stage3RainSpeeds[i] = 5.0 + Math.random() * 4.0;
        }
        stage3RainGeometry = new T.BufferGeometry();
        stage3RainGeometry.setAttribute(
            'position',
            new T.BufferAttribute(stage3RainPositions, 3)
        );
        stage3RainGeometry.attributes.position.setUsage(T.DynamicDrawUsage);
        const districtRain = new T.LineSegments(
            stage3RainGeometry,
            new T.LineBasicMaterial({
                color: 0x8edfff,
                transparent: true,
                opacity: 0.27,
                depthWrite: false,
                blending: T.AdditiveBlending
            })
        );
        stage3Now.add(districtRain);
    }

    createStage3();
    stage3Past.visible = false;
    stage3Now.visible = false;

    // ========================================
    // STAGE 4: THE MEMORY LAB
    // ========================================
    const stage4Barriers = {};
    const stage4Cameras = [];
    const stage4CoreRings = [];
    let fragment04Object = null;
    let stage4CoreOrb = null;
    let stage4Hologram = null;

    function createStage4() {
        // A continuous five-zone laboratory corridor. All rooms share a walkable centre lane.
        box(0, -0.42, 452, 18, 0.8, 194, 0x172338, stage4Now);
        box(0, -0.42, 452, 18, 0.8, 194, 0x44405a, stage4Past);
        box(0, 8.3, 452, 18, 0.55, 194, 0x0b1020, stage4Now);
        box(0, 8.3, 452, 18, 0.55, 194, 0x3e3757, stage4Past);

        for (const side of [-1, 1]) {
            box(side * 9.1, 3.8, 452, 0.55, 8.2, 194, 0x26334b, stage4Now);
            box(side * 9.1, 3.8, 452, 0.55, 8.2, 194, 0x55466d, stage4Past);
            glow(side * 8.78, 3.5, 452, 0.07, 5.7, 190, 0x6960b9, stage4Now);
            glow(side * 8.78, 3.5, 452, 0.07, 5.7, 190, 0xc39cff, stage4Past);
        }

        const zones = [
            { z: 362, label: 'UNDERGROUND LAB ENTRANCE', width: 10 },
            { z: 398, label: 'EXPERIMENTAL RESEARCH WING', width: 11 },
            { z: 444, label: 'MEMORY SIMULATION CHAMBER', width: 11 },
            { z: 482, label: 'CLASSIFIED ARCHIVE', width: 9 },
            { z: 520, label: 'CENTRAL AI CORE', width: 8 }
        ];

        for (const zone of zones) {
            sign(zone.label, 0, 6.15, zone.z, zone.width, '#bca8ff', stage4Now);
            sign(zone.label, 0, 6.15, zone.z, zone.width, '#ffc17c', stage4Past);
            for (const side of [-1, 1]) {
                box(side * 7.4, 3.1, zone.z, 0.8, 6.2, 0.8, 0x30334e, stage4Now);
                glow(side * 7.4, 5.9, zone.z, 1.1, 0.08, 1.1, 0x8e78ff, stage4Now);
                glow(side * 7.4, 5.9, zone.z, 1.1, 0.08, 1.1, amber, stage4Past);
            }
            pointLamp(stage4Now, 0, 5.6, zone.z, 0x9b78ff, 28, 18);
            pointLamp(stage4Past, 0, 5.6, zone.z, 0xffb46f, 34, 18);
        }

        // Entrance: sealed blast door, welcome console and security signage.
        box(0, 2.4, 371, 7, 4.8, 0.45, 0x29334a, stage4Now);
        glow(0, 4.8, 370.72, 5.8, 0.1, 0.08, 0x8b75ff, stage4Now);
        sign('RESEARCH FACILITY // ACCESS 04', 0, 5.6, 369.8, 7, '#bfaaff', stage4Now);
        sign('AUTHORIZED PERSONNEL ONLY', 0, 5.6, 369.8, 7, '#ffc17c', stage4Past);
        device(stage4Now, 0, 378, 'ENTRY LOG', 0x9d83ff);
        device(stage4Past, 0, 378, 'STAFF RECORD', amber);

        // Research wing: glass pods and suspended memory samples.
        for (let i = 0; i < 4; i++) {
            const side = i % 2 ? 1 : -1;
            const z = 385 + i * 8;
            const x = side * 6.5;
            box(x, 1.7, z, 2.5, 3.4, 3.2, 0x1a2940, stage4Now);
            const pod = new T.Mesh(
                new T.CylinderGeometry(0.72, 0.82, 2.55, 18, 1, true),
                new T.MeshPhongMaterial({
                    color: 0x8d8bff,
                    emissive: 0x241a55,
                    transparent: true,
                    opacity: 0.23,
                    side: T.DoubleSide,
                    shininess: 110,
                    depthWrite: false
                })
            );
            pod.position.set(x, 2.15, z);
            stage4Now.add(pod);
            const sample = new T.Mesh(
                new T.OctahedronGeometry(0.43, 1),
                new T.MeshBasicMaterial({ color: 0xbba2ff })
            );
            sample.position.set(x, 2.15, z);
            stage4Now.add(sample);
            const oldSample = sample.clone();
            oldSample.material = new T.MeshBasicMaterial({ color: 0xffc17c });
            oldSample.position.copy(sample.position);
            stage4Past.add(oldSample);
            glow(x, 0.42, z, 2.3, 0.06, 3, 0x8b78ff, stage4Now);
            glow(x, 0.42, z, 2.3, 0.06, 3, amber, stage4Past);
        }
        device(stage4Now, -3.4, 390, 'LIVE TEST LOG', 0x9d83ff);
        device(stage4Past, 3.4, 404, 'ORIGINAL ACCESS', amber);
        device(stage4Now, 0, 417, 'EXPERIMENT ACCESS', 0x9d83ff);
        device(stage4Past, 0, 417, 'LAB ENTRY CONFIG', amber);

        // Research access doors: shown in both timelines and removed after Puzzle 1.
        stage4Barriers.access = box(0, 2.15, 426, 17.5, 4.3, 0.55, 0x302b50, stage4Now);
        stage4Barriers.accessPast = box(0, 2.15, 426, 17.5, 4.3, 0.55, 0x645078, stage4Past);
        glow(0, 4.45, 426, 17, 0.1, 0.7, 0x9b82ff, stage4Now);
        sign('ACCESS SEALED', 0, 5.35, 426, 6, '#c8b5ff', stage4Now);

        // Simulation chamber: suspended holograms represent four memory fragments.
        box(0, 0.02, 444, 16, 0.12, 30, 0x252044, stage4Now);
        for (let i = 0; i < 4; i++) {
            const angle = i * Math.PI / 2;
            const x = Math.cos(angle) * 4.1;
            const z = 444 + Math.sin(angle) * 8;
            const orb = new T.Mesh(
                new T.IcosahedronGeometry(0.78, 1),
                new T.MeshPhongMaterial({
                    color: i % 2 ? 0x8d83ff : 0x62eaff,
                    emissive: 0x211a58,
                    transparent: true,
                    opacity: 0.72,
                    shininess: 100
                })
            );
            orb.position.set(x, 2.45 + (i % 2) * 0.45, z);
            stage4Now.add(orb);
            const pastOrb = orb.clone();
            pastOrb.material = new T.MeshPhongMaterial({
                color: 0xffbd78,
                emissive: 0x5b2a12,
                transparent: true,
                opacity: 0.82
            });
            pastOrb.position.copy(orb.position);
            stage4Past.add(pastOrb);
        }
        device(stage4Now, -3.4, 438, 'CRASH MEMORY', 0x9d83ff);
        device(stage4Past, 3.4, 450, 'SESSION INDEX', amber);
        device(stage4Now, 0, 460, 'MEMORY REBUILD', 0x9d83ff);
        device(stage4Past, 0, 460, 'ORIGINAL ORDER', amber);
        stage4Barriers.memory = box(0, 2.15, 468, 17.5, 4.3, 0.55, 0x302b50, stage4Now);
        stage4Barriers.memoryPast = box(0, 2.15, 468, 17.5, 4.3, 0.55, 0x645078, stage4Past);
        glow(0, 4.45, 468, 17, 0.1, 0.7, 0x9b82ff, stage4Now);
        sign('ARCHIVE ACCESS LOCKED', 0, 5.35, 468, 7, '#c8b5ff', stage4Now);

        // Classified archive: server stacks, damaged terminals and the core access console.
        for (const side of [-1, 1]) {
            for (let i = 0; i < 3; i++) {
                const z = 476 + i * 9;
                box(side * 6.7, 2.15, z, 1.8, 4.3, 3.8, 0x222943, stage4Now);
                for (let j = 0; j < 4; j++) {
                    glow(side * 6.7, 0.75 + j * 0.9, z + 1.94, 1.25, 0.055, 0.035,
                        j % 2 ? 0x8e78ff : 0x54dfff, stage4Now);
                    glow(side * 6.7, 0.75 + j * 0.9, z + 1.94, 1.25, 0.055, 0.035,
                        amber, stage4Past);
                }
                box(side * 6.7, 2.15, z, 1.8, 4.3, 3.8, 0x58476b, stage4Past);
            }
        }
        device(stage4Now, -3.4, 479, 'AI LEDGER', 0x9d83ff);
        device(stage4Past, 3.4, 491, 'CORE SCHEMA', amber);
        device(stage4Now, 0, 499, 'CLASSIFIED AI CORE', 0x9d83ff);
        device(stage4Past, 0, 499, 'FOUNDATION RECORD', amber);
        stage4Barriers.core = box(0, 2.2, 506, 17.5, 4.4, 0.6, 0x302b50, stage4Now);
        stage4Barriers.corePast = box(0, 2.2, 506, 17.5, 4.4, 0.6, 0x645078, stage4Past);
        glow(0, 4.55, 506, 17, 0.1, 0.75, 0x9b82ff, stage4Now);
        sign('AI CORE SEALED', 0, 5.45, 506, 6, '#c8b5ff', stage4Now);

        // Central AI Core: an animated orb, three orbital rings and a recording terminal.
        box(0, -0.25, 521, 17, 0.3, 26, 0x171c36, stage4Now);
        box(0, -0.25, 521, 17, 0.3, 26, 0x50415d, stage4Past);
        for (const side of [-1, 1]) {
            box(side * 8.1, 3.25, 521, 0.55, 6.5, 25, 0x252844, stage4Now);
            glow(side * 7.8, 3.2, 521, 0.08, 5.4, 23, 0x987cff, stage4Now);
            glow(side * 7.8, 3.2, 521, 0.08, 5.4, 23, amber, stage4Past);
        }
        const coreGroup = new T.Group();
        coreGroup.position.set(0, 2.6, 525);
        stage4Now.add(coreGroup);
        stage4CoreOrb = new T.Mesh(
            new T.IcosahedronGeometry(1.6, 2),
            new T.MeshPhongMaterial({
                color: 0xa18aff,
                emissive: 0x392277,
                shininess: 120,
                transparent: true,
                opacity: 0.94
            })
        );
        coreGroup.add(stage4CoreOrb);
        for (let i = 0; i < 3; i++) {
            const ring = new T.Mesh(
                new T.TorusGeometry(2.1 + i * 0.46, 0.045, 8, 64),
                new T.MeshBasicMaterial({ color: i === 1 ? 0xffb66f : 0xb49aff })
            );
            ring.rotation.x = Math.PI / 2 + i * 0.32;
            ring.rotation.y = i * 0.52;
            coreGroup.add(ring);
            stage4CoreRings.push(ring);
        }
        pointLamp(stage4Now, 0, 3, 525, 0x9b78ff, 62, 22);
        sign('NIVA // MEMORY ROOT', 0, 6.1, 525, 8, '#c8b5ff', stage4Now);
        sign('ARCHIVE 04 / ORIGINAL RECORD', 0, 6.1, 525, 8, '#ffc17c', stage4Past);
        device(stage4Now, 0, 516, 'NIVA RECORDING', 0x9d83ff);
        device(stage4Past, 0, 516, 'CREATION DIRECTIVE', amber);

        fragment04Object = new T.Group();
        fragment04Object.position.set(0, 1.75, 534);
        stage4Now.add(fragment04Object);
        const shard = new T.Mesh(
            new T.OctahedronGeometry(0.55, 1),
            new T.MeshPhongMaterial({
                color: 0xc7b5ff,
                emissive: 0x5a35a0,
                shininess: 120,
                transparent: true,
                opacity: 0.96
            })
        );
        fragment04Object.add(shard);
        const halo = new T.Mesh(
            new T.TorusGeometry(0.86, 0.04, 8, 48),
            new T.MeshBasicMaterial({ color: 0xffbd78 })
        );
        halo.rotation.x = Math.PI / 2;
        fragment04Object.add(halo);
        fragment04Object.visible = false;

        // Operational past timeline adds orderly holographic traces and warm access markings.
        for (let z = 380; z <= 530; z += 7) {
            glow(0, 7.92, z, 0.15, 0.06, 4.5, 0xffb56f, stage4Past);
        }
        for (const x of [-4.7, 4.7]) {
            for (let z = 384; z <= 520; z += 18) {
                glow(x, 0.04, z, 0.09, 0.07, 2.2, 0xffbd78, stage4Past);
            }
        }

        // Security camera pivots. The centre walkway remains a safe route.
        for (const item of [
            { x: -7.7, z: 388 },
            { x: 7.7, z: 414 },
            { x: -7.7, z: 441 },
            { x: 7.7, z: 475 },
            { x: -7.7, z: 496 }
        ]) {
            const pivot = new T.Group();
            pivot.position.set(item.x, 5.8, item.z);
            stage4Now.add(pivot);
            box(0, 0, 0, 0.85, 0.35, 0.55, 0x33334c, pivot);
            glow(0, -0.03, 0.3, 0.22, 0.18, 0.08, 0xff526e, pivot);
            stage4Cameras.push(pivot);
        }
        stage4Hologram = new T.Group();
        stage4Hologram.position.set(0, 3.3, 486);
        stage4Now.add(stage4Hologram);
        for (let i = 0; i < 3; i++) {
            const pane = glow(0, i * 0.52, 0, 3.6 - i * 0.45, 0.035, 0.06, 0x9d83ff, stage4Hologram);
            pane.rotation.y = (i - 1) * 0.12;
        }
    }

    createStage4();
    stage4Past.visible = false;
    stage4Now.visible = false;

    // ========================================
    // OPTIONAL ECHO MEMORIES — SECRET ENDING TRACK
    // One optional memory is hidden in the past layer of each earlier chapter.
    // These collectibles never affect the normal stage progression.
    // ========================================
    const secretEchoObjects = {};

    function createSecretEcho(parent, key, x, z) {
        const group = new T.Group();
        group.position.set(x, 1.45, z);
        parent.add(group);

        const crystal = new T.Mesh(
            new T.OctahedronGeometry(0.48, 1),
            new T.MeshPhongMaterial({
                color: 0x9cf7ff,
                emissive: 0x176c91,
                shininess: 120,
                transparent: true,
                opacity: 0.94
            })
        );
        group.add(crystal);

        const halo = new T.Mesh(
            new T.TorusGeometry(0.72, 0.035, 7, 40),
            new T.MeshBasicMaterial({ color: 0xffc47c })
        );
        halo.rotation.x = Math.PI / 2;
        group.add(halo);

        glow(0, -0.65, 0, 0.08, 0.04, 0.08, 0x8defff, group);
        secretEchoObjects[key] = group;
        return group;
    }

    createSecretEcho(past, 'stage1', -5.0, 12);
    createSecretEcho(stage2Past, 'stage2', 5.4, 113);
    createSecretEcho(stage3Past, 'stage3', -5.0, 291);
    createSecretEcho(stage4Past, 'stage4', 5.2, 487);

    // ========================================
    // STAGE 5: THE LAST SIGNAL — NEXUS TOWER
    // ========================================
    const stage5Barriers = {};
    const stage5Cameras = [];
    const stage5CoreRings = [];
    let endingParticles = null;
    let endingParticlePositions = null;
    let stage5CoreOrb = null;
    let fragment05Object = null;
    let stage5Hologram = null;

    function createStage5() {
        // Tower interior: a single connected route through five large chambers.
        box(0, -0.5, 684, 20, 0.9, 262, 0x111d30, stage5Now);
        box(0, -0.5, 684, 20, 0.9, 262, 0x4b443e, stage5Past);
        box(0, 13.5, 684, 20, 0.6, 262, 0x0b1428, stage5Now);
        box(0, 13.5, 684, 20, 0.6, 262, 0x51463b, stage5Past);

        for (const side of [-1, 1]) {
            box(side * 10, 6.2, 684, 0.7, 13.2, 262, 0x202e49, stage5Now);
            box(side * 10, 6.2, 684, 0.7, 13.2, 262, 0x635344, stage5Past);
            glow(side * 9.62, 5.9, 684, 0.08, 10.5, 258, 0x4b9aff, stage5Now);
            glow(side * 9.62, 5.9, 684, 0.08, 10.5, 258, 0xffc17d, stage5Past);
        }

        // Skyline outside the entrance: tall but lightweight box silhouettes.
        const skyline = [
            { x: -17, z: 566, w: 8, h: 25, d: 9 },
            { x: 17, z: 570, w: 9, h: 31, d: 10 },
            { x: -25, z: 582, w: 10, h: 19, d: 12 },
            { x: 25, z: 584, w: 11, h: 23, d: 12 },
            { x: -15, z: 598, w: 7, h: 34, d: 8 },
            { x: 15, z: 600, w: 8, h: 28, d: 9 }
        ];
        for (const tower of skyline) {
            box(tower.x, tower.h / 2 - 1, tower.z, tower.w, tower.h, tower.d, 0x14243a, stage5Now);
            box(tower.x, tower.h / 2 - 1, tower.z, tower.w, tower.h, tower.d, 0x594b43, stage5Past);
            for (let row = 0; row < Math.min(6, Math.floor(tower.h / 5)); row++) {
                glow(tower.x, 2 + row * 4, tower.z + tower.d / 2 + 0.04, tower.w * 0.68, 0.12, 0.06,
                    row % 2 ? 0x44bfff : 0x9a82ff, stage5Now);
                glow(tower.x, 2 + row * 4, tower.z + tower.d / 2 + 0.04, tower.w * 0.68, 0.12, 0.06,
                    0xffc47c, stage5Past);
            }
        }

        // Nexus Tower spire and transmission crown, set behind the playable entrance.
        const spire = new T.Mesh(
            new T.CylinderGeometry(1.1, 3.2, 34, 10, 1, false),
            new T.MeshPhongMaterial({ color: 0x233b61, emissive: 0x071b3d, shininess: 95 })
        );
        spire.position.set(0, 16.5, 552);
        stage5Now.add(spire);
        const spirePast = spire.clone();
        spirePast.material = new T.MeshPhongMaterial({ color: 0x66513e, emissive: 0x392514 });
        stage5Past.add(spirePast);
        for (let i = 0; i < 4; i++) {
            const ring = new T.Mesh(
                new T.TorusGeometry(2.4 + i * 0.48, 0.07, 8, 56),
                new T.MeshBasicMaterial({ color: i % 2 ? 0xa78bff : 0x5bdcff })
            );
            ring.position.set(0, 9 + i * 5, 552);
            ring.rotation.x = Math.PI / 2;
            stage5Now.add(ring);
        }
        pointLamp(stage5Now, 0, 20, 552, 0x678dff, 90, 55);
        pointLamp(stage5Past, 0, 20, 552, 0xffbd78, 90, 55);

        const zones = [
            { z: 568, label: 'NEXUS TOWER ENTRANCE', width: 9 },
            { z: 610, label: 'ABANDONED SECURITY ATRIUM', width: 10 },
            { z: 654, label: 'SIGNAL TRANSMISSION CHAMBER', width: 11 },
            { z: 706, label: 'HUMAN MEMORY ARCHIVE', width: 10 },
            { z: 775, label: 'CENTRAL NEXUS CORE', width: 9 }
        ];
        for (const zone of zones) {
            sign(zone.label, 0, 8.1, zone.z, zone.width, '#82dfff', stage5Now);
            sign(zone.label, 0, 8.1, zone.z, zone.width, '#ffc47c', stage5Past);
            for (const side of [-1, 1]) {
                box(side * 8.2, 3.4, zone.z, 0.9, 6.8, 0.9, 0x263653, stage5Now);
                glow(side * 8.2, 6.5, zone.z, 1.2, 0.1, 1.2, 0x65caff, stage5Now);
                glow(side * 8.2, 6.5, zone.z, 1.2, 0.1, 1.2, amber, stage5Past);
            }
            pointLamp(stage5Now, 0, 7.0, zone.z, 0x4e9bff, 38, 24);
            pointLamp(stage5Past, 0, 7.0, zone.z, 0xffb76e, 36, 24);
        }

        // Entrance atrium and tower access terminal.
        box(0, 2.6, 578, 7.4, 5.2, 0.5, 0x20344f, stage5Now);
        glow(0, 5.1, 577.72, 6.2, 0.12, 0.06, 0x66dfff, stage5Now);
        sign('NEXUS TOWER // CITY ARCHIVE', 0, 6.3, 576.9, 8, '#8bdfff', stage5Now);
        sign('HUMAN MEMORY PRESERVATION PROJECT', 0, 6.3, 576.9, 8, '#ffc47c', stage5Past);
        device(stage5Now, 0, 584, 'TOWER ENTRY', 0x64cfff);
        device(stage5Past, 0, 584, 'ORIGINAL ENTRY', amber);

        // Security atrium: paired scan gates and camera pivots.
        for (const z of [602, 614, 626]) {
            for (const side of [-1, 1]) {
                box(side * 6.6, 3.1, z, 0.32, 6.2, 0.32, 0x334564, stage5Now);
                glow(side * 6.6, 3.2, z, 0.08, 5.3, 0.08, 0x63cbff, stage5Now);
            }
        }
        for (const item of [
            { x: -8.2, z: 606 }, { x: 8.2, z: 620 }, { x: -8.2, z: 650 },
            { x: 8.2, z: 674 }, { x: -8.2, z: 708 }, { x: 8.2, z: 730 }
        ]) {
            const pivot = new T.Group();
            pivot.position.set(item.x, 7.1, item.z);
            stage5Now.add(pivot);
            box(0, 0, 0, 0.9, 0.36, 0.58, 0x293a59, pivot);
            glow(0, -0.04, 0.31, 0.24, 0.18, 0.07, 0xff6680, pivot);
            stage5Cameras.push(pivot);
        }

        // Tower restoration clue pair and access gate.
        device(stage5Now, -4.2, 590, 'LIVE POWER RAIL', 0x65cfff);
        device(stage5Past, 4.2, 596, 'ORIGINAL GRID', amber);
        device(stage5Now, 0, 610, 'TOWER RESTORE', 0x65cfff);
        device(stage5Past, 0, 610, 'TOWER BLUEPRINT', amber);
        stage5Barriers.tower = box(0, 2.45, 622, 19, 4.9, 0.62, 0x1b3a55, stage5Now);
        stage5Barriers.towerPast = box(0, 2.45, 622, 19, 4.9, 0.62, 0x5d4d3f, stage5Past);
        glow(0, 5.0, 622, 18, 0.12, 0.7, 0x5fdcff, stage5Now);
        sign('TRANSMISSION ROUTE OFFLINE', 0, 6.0, 622, 8, '#7edfff', stage5Now);

        // Signal transmission chamber: paired antenna arrays and a carrier display.
        for (let i = 0; i < 5; i++) {
            const x = -6 + i * 3;
            box(x, 2.2, 642, 0.22, 4.4, 0.22, 0x38506b, stage5Now);
            glow(x, 4.35, 642, 0.6, 0.07, 0.6, 0x61dfff, stage5Now);
            box(x, 2.2, 642, 0.22, 4.4, 0.22, 0x6a523d, stage5Past);
            glow(x, 4.35, 642, 0.6, 0.07, 0.6, amber, stage5Past);
        }
        device(stage5Now, -4.2, 648, 'FRAGMENT TRACE', 0x65cfff);
        device(stage5Past, 4.2, 660, 'ORIGINAL MESSAGE', amber);
        device(stage5Now, 0, 674, 'MESSAGE REBUILD', 0x65cfff);
        device(stage5Past, 0, 674, 'ARCHIVE CARRIER', amber);
        stage5Hologram = new T.Group();
        stage5Hologram.position.set(0, 4.1, 657);
        stage5Now.add(stage5Hologram);
        for (let i = 0; i < 5; i++) {
            const bar = glow(0, i * 0.38, 0, 4.8 - i * 0.45, 0.045, 0.06,
                i % 2 ? 0x68bfff : 0xb18cff, stage5Hologram);
            bar.rotation.z = (i - 2) * 0.035;
        }
        stage5Barriers.message = box(0, 2.45, 690, 19, 4.9, 0.62, 0x1b3a55, stage5Now);
        stage5Barriers.messagePast = box(0, 2.45, 690, 19, 4.9, 0.62, 0x5d4d3f, stage5Past);
        glow(0, 5.0, 690, 18, 0.12, 0.7, 0x8c83ff, stage5Now);
        sign('HUMAN ARCHIVE ACCESS LOCKED', 0, 6.0, 690, 8, '#a8a0ff', stage5Now);

        // Human Memory Archive: data spires and witness records.
        for (let i = 0; i < 7; i++) {
            const angle = i * Math.PI * 2 / 7;
            const x = Math.cos(angle) * 5.2;
            const z = 710 + Math.sin(angle) * 10;
            const pillar = box(x, 2.8, z, 0.58, 5.6, 0.58, 0x273a59, stage5Now);
            glow(x, 2.9, z, 0.12, 4.6, 0.12, i % 2 ? 0x65cfff : 0xa88aff, stage5Now);
            const pastPillar = box(x, 2.8, z, 0.58, 5.6, 0.58, 0x65503f, stage5Past);
            glow(pastPillar.position.x, 2.9, z, 0.12, 4.6, 0.12, amber, stage5Past);
        }
        device(stage5Now, -4.2, 706, 'DAMAGED LEDGER', 0x65cfff);
        device(stage5Past, 4.2, 718, 'ORIGINAL DIRECTIVE', amber);
        device(stage5Now, 0, 732, 'NEXUS AUTHORISATION', 0x65cfff);
        device(stage5Past, 0, 732, 'FOUR FRAGMENT INDEX', amber);
        // Optional fifth archive witness is only readable with all four earlier Echo memories.
        device(stage5Past, 6.45, 708, 'WITNESS FILE', amber);

        stage5Barriers.core = box(0, 2.55, 747, 19, 5.1, 0.65, 0x1d3652, stage5Now);
        stage5Barriers.corePast = box(0, 2.55, 747, 19, 5.1, 0.65, 0x65503f, stage5Past);
        glow(0, 5.2, 747, 18, 0.13, 0.8, 0x7a9eff, stage5Now);
        sign('CENTRAL NEXUS CORE SEALED', 0, 6.2, 747, 8, '#9abaff', stage5Now);

        // Central core chamber and final Fragment 05.
        box(0, -0.22, 775, 19, 0.38, 48, 0x111c32, stage5Now);
        box(0, -0.22, 775, 19, 0.38, 48, 0x54473b, stage5Past);
        for (const side of [-1, 1]) {
            box(side * 8.8, 4.0, 775, 0.62, 8, 46, 0x273956, stage5Now);
            glow(side * 8.45, 4.0, 775, 0.08, 6.8, 43, 0x6acfff, stage5Now);
            glow(side * 8.45, 4.0, 775, 0.08, 6.8, 43, amber, stage5Past);
        }
        const nexus = new T.Group();
        nexus.position.set(0, 3.0, 778);
        stage5Now.add(nexus);
        stage5CoreOrb = new T.Mesh(
            new T.IcosahedronGeometry(2.15, 2),
            new T.MeshPhongMaterial({
                color: 0x75cfff,
                emissive: 0x123b75,
                shininess: 130,
                transparent: true,
                opacity: 0.94
            })
        );
        nexus.add(stage5CoreOrb);
        for (let i = 0; i < 4; i++) {
            const ring = new T.Mesh(
                new T.TorusGeometry(2.8 + i * 0.5, 0.055, 8, 72),
                new T.MeshBasicMaterial({ color: i % 2 ? 0xb08bff : 0x61ddff })
            );
            ring.rotation.x = Math.PI / 2 + i * 0.21;
            ring.rotation.y = i * 0.42;
            nexus.add(ring);
            stage5CoreRings.push(ring);
        }
        pointLamp(stage5Now, 0, 3.2, 778, 0x67baff, 78, 28);
        pointLamp(stage5Past, 0, 3.2, 778, 0xffc17c, 70, 28);
        sign('NEXUS // THE LAST SIGNAL', 0, 7.1, 778, 8, '#a9dfff', stage5Now);
        sign('HUMANITY MEMORY ROOT', 0, 7.1, 778, 8, '#ffc47c', stage5Past);
        device(stage5Now, 0, 766, 'FINAL DECISION', 0x65cfff);

        fragment05Object = new T.Group();
        fragment05Object.position.set(0, 2.2, 786);
        stage5Now.add(fragment05Object);
        const finalShard = new T.Mesh(
            new T.OctahedronGeometry(0.72, 1),
            new T.MeshPhongMaterial({
                color: 0xa8edff,
                emissive: 0x216eac,
                shininess: 130,
                transparent: true,
                opacity: 0.98
            })
        );
        fragment05Object.add(finalShard);
        const finalHalo = new T.Mesh(
            new T.TorusGeometry(1.05, 0.045, 8, 56),
            new T.MeshBasicMaterial({ color: 0xffc47c })
        );
        finalHalo.rotation.x = Math.PI / 2;
        fragment05Object.add(finalHalo);
        fragment05Object.visible = false;

        // Operational history uses warmer route traces in Memory Echo.
        for (let z = 570; z <= 790; z += 8) {
            glow(0, 12.9, z, 0.14, 0.06, 5.2, 0xffc47c, stage5Past);
        }

        // A single lightweight particle layer is reused by all three endings.
        const particleCount = 150;
        endingParticlePositions = new Float32Array(particleCount * 3);
        for (let i = 0; i < particleCount; i++) {
            const p = i * 3;
            const angle = Math.random() * Math.PI * 2;
            const radius = 3 + Math.random() * 16;
            endingParticlePositions[p] = Math.cos(angle) * radius;
            endingParticlePositions[p + 1] = 1 + Math.random() * 22;
            endingParticlePositions[p + 2] = 778 + Math.sin(angle) * radius;
        }
        const particleGeometry = new T.BufferGeometry();
        particleGeometry.setAttribute(
            'position',
            new T.BufferAttribute(endingParticlePositions, 3)
        );
        endingParticles = new T.Points(
            particleGeometry,
            new T.PointsMaterial({
                color: 0x9dffd4,
                size: 0.12,
                transparent: true,
                opacity: 0,
                depthWrite: false,
                blending: T.AdditiveBlending
            })
        );
        stage5Now.add(endingParticles);
        endingParticles.visible = false;
    }

    createStage5();
    stage5Past.visible = false;
    stage5Now.visible = false;

    // Distant Mumbai high-rise silhouettes. They sit beyond movement bounds,
    // keeping the playable corridors clear while adding depth to the skyline.
    function addCityBackdrop(parent, startZ, endZ, seed, palette) {
        let state = seed >>> 0;
        const random = () => {
            state = (state * 1664525 + 1013904223) >>> 0;
            return state / 4294967296;
        };
        for (const side of [-1, 1]) {
            let index = 0;
            for (let z = startZ; z <= endZ; z += 17 + random() * 12) {
                const width = 3.8 + random() * 4.8;
                const depth = 6.5 + random() * 7.5;
                const height = 10 + random() * 23;
                const x = side * (13.8 + random() * 12.5);
                const buildingColor = palette[Math.floor(random() * palette.length)];
                box(x, height * 0.5 - 0.25, z, width, height, depth, buildingColor, parent);

                // Inward-facing window strips make the facades read from the road.
                const faceX = x - side * (width * 0.5 + 0.026);
                const rows = Math.floor(height / 2.6);
                for (let row = 0; row < rows; row++) {
                    for (let col = 0; col < 3; col++) {
                        if (random() < 0.30) continue;
                        const windowColor = random() > 0.7 ? 0xffb56e : 0x59cde8;
                        glow(
                            faceX,
                            1.25 + row * 2.15,
                            z + (col - 1) * depth * 0.25,
                            0.045,
                            0.42,
                            0.28,
                            windowColor,
                            parent
                        );
                    }
                }

                // Rooftop antenna, water tank and aircraft warning lamp.
                if (index % 3 === 0) {
                    const antenna = new T.Mesh(
                        new T.CylinderGeometry(0.035, 0.055, 2.2, 6),
                        new T.MeshStandardMaterial({ color: 0x536879, metalness: 0.72, roughness: 0.38 })
                    );
                    antenna.position.set(x, height + 0.85, z);
                    parent.add(antenna);
                    glow(x, height + 2.0, z, 0.12, 0.12, 0.12, 0xff6b70, parent);
                }
                index++;
            }
        }
    }

    addCityBackdrop(stage3Now, 171, 319, 3099, [0x132638, 0x1c3042, 0x233447, 0x172333]);
    addCityBackdrop(stage3Past, 171, 319, 2087, [0x34414a, 0x45525a, 0x303e4d]);
    addCityBackdrop(stage5Now, 556, 800, 9917, [0x111d31, 0x17283c, 0x1d2f43]);
    addCityBackdrop(stage5Past, 556, 800, 8711, [0x3d3938, 0x4a423d, 0x343b45]);

    for (const z of [592, 650, 710, 772]) {
        addAtmosphericShaft(stage5Now, -4.6, z, 0x5fdfff, 12.4, 1.35);
        addAtmosphericShaft(stage5Now, 4.6, z, 0x8f82ff, 12.4, 1.2);
        addAtmosphericShaft(stage5Past, -4.6, z, 0xffbd78, 12.4, 1.3);
        addAtmosphericShaft(stage5Past, 4.6, z, 0xffa96d, 12.4, 1.2);
    }

    // Wall-mounted diagnostic pods in the Memory Lab add scale and practical
    // light without narrowing the centre route or changing collision logic.
    function addLabWallPods(parent, startZ, endZ, accent) {
        for (const side of [-1, 1]) {
            for (let z = startZ; z <= endZ; z += 27) {
                const x = side * 7.65;
                box(x, 1.5, z, 0.8, 2.8, 1.7, 0x1b2942, parent);
                box(x - side * 0.42, 1.55, z, 0.035, 1.65, 1.25, 0x101d30, parent);
                glow(x - side * 0.45, 1.65, z, 0.035, 1.1, 0.82, accent, parent);
                glow(x - side * 0.44, 2.72, z, 0.035, 0.06, 1.15, 0xffc17c, parent);
                const status = new T.Mesh(
                    new T.SphereGeometry(0.055, 8, 6),
                    new T.MeshBasicMaterial({ color: 0x8dffca, toneMapped: false })
                );
                status.position.set(x - side * 0.48, 0.66, z - 0.46);
                parent.add(status);
            }
        }
    }
    addLabWallPods(stage4Now, 389, 515, 0x9b8bff);
    addLabWallPods(stage4Past, 389, 515, 0xffbd78);

    // Repeated architectural detailing: trims, recessed light strips, conduits,
    // ceiling ribs and wall-mounted service panels for stronger environmental scale.
    function addCinematicHallKit(parent, startZ, endZ, halfWidth, ceilingY, accent, interval = 9) {
        for (let z = startZ; z <= endZ; z += interval) {
            box(0, ceilingY - 0.58, z, halfWidth * 1.88, 0.18, 0.32, 0x23394b, parent);
            glow(0, ceilingY - 0.46, z, halfWidth * 1.72, 0.035, 0.13, accent, parent);
            for (const side of [-1, 1]) {
                const wallX = side * (halfWidth - 0.42);
                box(wallX, ceilingY * 0.47, z, 0.18, ceilingY - 1.15, 0.34, 0x2c4053, parent);
                box(side * (halfWidth - 0.68), ceilingY - 1.02, z, 0.16, 0.16, interval * 0.92, 0x354b60, parent);
                glow(side * (halfWidth - 0.56), 3.3, z, 0.045, 2.15, 0.08, accent, parent);
                glow(side * (halfWidth * 0.73), 0.018, z, 0.055, 0.025, interval * 0.55, accent, parent);
                box(side * (halfWidth - 0.50), 2.0, z + interval * 0.31, 0.10, 1.05, 1.55, 0x172a3d, parent);
                glow(side * (halfWidth - 0.43), 2.0, z + interval * 0.31, 0.035, 0.62, 0.74, accent, parent);
            }
        }
    }

    addCinematicHallKit(scene, -25, 25, 7.35, 7.6, 0xff9b59, 8);
    addCinematicHallKit(stage2Now, 48, 140, 7.55, 7.5, 0x53dfff, 11);
    addCinematicHallKit(stage2Past, 48, 140, 7.55, 7.5, 0xffc17c, 11);
    addCinematicHallKit(stage4Now, 372, 530, 8.55, 7.85, 0x9d88ff, 10);
    addCinematicHallKit(stage4Past, 372, 530, 8.55, 7.85, 0xffbd78, 10);
    addCinematicHallKit(stage5Now, 562, 800, 9.55, 13.0, 0x69dfff, 13);
    addCinematicHallKit(stage5Past, 562, 800, 9.55, 13.0, 0xffbd78, 13);

    function addSuspendedCable(parent, points, color, radius = 0.035) {
        const curve = new T.CatmullRomCurve3(points.map(point => new V(...point)));
        const cable = new T.Mesh(
            new T.TubeGeometry(curve, Math.max(18, points.length * 9), radius, 6, false),
            new T.MeshStandardMaterial({ color, metalness: 0.68, roughness: 0.42, envMapIntensity: 0.5 })
        );
        cable.castShadow = false;
        cable.receiveShadow = true;
        parent.add(cable);
        return cable;
    }

    // Drooping high-voltage bundles overhead in the flooded ward.
    for (const z of [188, 218, 248, 278, 308]) {
        addSuspendedCable(stage3Now, [
            [-9.3, 6.9, z - 5], [-5.2, 6.25, z - 2], [0, 6.0, z],
            [5.2, 6.25, z + 2], [9.3, 6.9, z + 5]
        ], 0x273d4a, 0.045);
        addSuspendedCable(stage3Past, [
            [-9.3, 6.9, z - 5], [-5.2, 6.25, z - 2], [0, 6.0, z],
            [5.2, 6.25, z + 2], [9.3, 6.9, z + 5]
        ], 0x6e5947, 0.04);
    }

    // Nexus data conduits run along the ceiling edges, framing the core approach.
    for (const side of [-1, 1]) {
        addSuspendedCable(stage5Now, [
            [side * 9.1, 11.3, 570], [side * 8.5, 11.7, 620],
            [side * 8.7, 11.1, 690], [side * 8.2, 11.8, 755],
            [side * 7.4, 12.1, 800]
        ], 0x284d67, 0.065);
        addSuspendedCable(stage5Past, [
            [side * 9.1, 11.3, 570], [side * 8.5, 11.7, 620],
            [side * 8.7, 11.1, 690], [side * 8.2, 11.8, 755],
            [side * 7.4, 12.1, 800]
        ], 0x75573f, 0.055);
    }

    // Street fixtures and hanging cable runs add scale to the exposed flooded district.
    for (let z = 181; z <= 315; z += 27) {
        for (const side of [-1, 1]) {
            const x = side * 8.85;
            const pole = new T.Mesh(
                new T.CylinderGeometry(0.075, 0.12, 5.7, 8),
                new T.MeshStandardMaterial({ color: 0x263b4b, roughness: 0.62, metalness: 0.6 })
            );
            pole.position.set(x, 2.85, z);
            stage3Now.add(pole);
            const arm = box(x - side * 0.55, 5.48, z, 1.15, 0.10, 0.12, 0x354d5b, stage3Now);
            glow(x - side * 0.95, 5.42, z, 0.48, 0.09, 0.35, 0x6deaff, stage3Now);
            pointLamp(stage3Now, x - side * 0.92, 5.35, z, 0x67dfff, 12, 11);
            addAtmosphericShaft(stage3Now, x - side * 0.92, z, 0x6bdfff, 6.2, 0.85);
            box(x, 4.3, z + 0.55, 0.08, 0.08, 1.2, 0x344959, stage3Past);
            glow(x, 4.3, z + 0.55, 0.035, 0.035, 1.2, 0xffbc79, stage3Past);
        }
    }

    // ========================================
    // STAGE 1 RAIN
    // ========================================
    const drops = new Float32Array(1500);
    for (let i = 0; i < 1500; i += 3) {
        drops[i] = (Math.random() > 0.5 ? 1 : -1) * (7 + Math.random() * 6);
        drops[i + 1] = Math.random() * 8;
        drops[i + 2] = Math.random() * 60 - 30;
    }

    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(drops, 3));
    const rain = new T.Points(
        geo,
        new T.PointsMaterial({ color: 0x8aeaff, size: 0.065, transparent: true, opacity: 0.62, depthWrite: false })
    );
    scene.add(rain);

    // Camera-local airborne dust/bio-luminescent particles, reused in all chapters.
    const moteCount = 620;
    const motePositions = new Float32Array(moteCount * 3);
    const moteSpeeds = new Float32Array(moteCount);
    for (let i = 0; i < moteCount; i++) {
        const p = i * 3;
        motePositions[p] = (Math.random() - 0.5) * 25;
        motePositions[p + 1] = Math.random() * 10;
        motePositions[p + 2] = (Math.random() - 0.5) * 34;
        moteSpeeds[i] = 0.12 + Math.random() * 0.34;
    }
    const moteGeometry = new T.BufferGeometry();
    moteGeometry.setAttribute('position', new T.BufferAttribute(motePositions, 3));
    let ambientMotes = new T.Points(
        moteGeometry,
        new T.PointsMaterial({
            color: 0x83dfff,
            size: 0.07,
            transparent: true,
            opacity: 0.48,
            depthWrite: false,
            blending: T.AdditiveBlending
        })
    );
    scene.add(ambientMotes);
    ambientMotes.visible = false;

    const graphicsSelect = $('graphicsQuality');
    let savedGraphics = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ? 'performance' : 'high';
    try {
        const stored = localStorage.getItem('lastSignalMumbai2099.graphics');
        if (graphicsProfiles[stored]) savedGraphics = stored;
    } catch (_) {}
    if (graphicsSelect) {
        graphicsSelect.value = savedGraphics;
        graphicsSelect.addEventListener('change', () => applyGraphicsQuality(graphicsSelect.value));
    }
    applyGraphicsQuality(savedGraphics);

    // ========================================
    // AARAV CHARACTER — PROCEDURAL SCI-FI EXPLORER RIG
    // The existing hero Group, position, yaw, collision and four animated
    // limb pivots are retained; only the visual rig and materials are upgraded.
    // ========================================
    const heroMaterials = {
        suit: new T.MeshStandardMaterial({ color: 0x172b3d, metalness: 0.62, roughness: 0.42, envMapIntensity: 0.8 }),
        armor: new T.MeshStandardMaterial({ color: 0x405a6d, metalness: 0.78, roughness: 0.32, envMapIntensity: 0.9 }),
        dark: new T.MeshStandardMaterial({ color: 0x091521, metalness: 0.48, roughness: 0.48 }),
        fabric: new T.MeshStandardMaterial({ color: 0x24394b, metalness: 0.18, roughness: 0.84 }),
        skin: new T.MeshStandardMaterial({ color: 0x986647, roughness: 0.8, metalness: 0.02 }),
        hair: new T.MeshStandardMaterial({ color: 0x10131b, roughness: 0.92 }),
        visor: new T.MeshPhysicalMaterial({ color: 0x55dfff, metalness: 0.45, roughness: 0.18, transparent: true, opacity: 0.48, clearcoat: 1 }),
        cyan: new T.MeshStandardMaterial({ color: 0x5ceaff, emissive: 0x20bfe0, emissiveIntensity: 1.4, metalness: 0.35, roughness: 0.26 }),
        amber: new T.MeshStandardMaterial({ color: 0xffa765, emissive: 0x7b310b, emissiveIntensity: 0.8, metalness: 0.28, roughness: 0.35 })
    };

    function heroPart(geometry, material, parent, x, y, z, sx = 1, sy = 1, sz = 1) {
        const mesh = new T.Mesh(geometry, material);
        mesh.position.set(x, y, z);
        mesh.scale.set(sx, sy, sz);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        parent.add(mesh);
        return mesh;
    }

    const heroBodyPivot = new T.Group();
    hero.add(heroBodyPivot);

    // Layered torso shell, flexible under-suit and articulated chest armour.
    heroPart(new T.CapsuleGeometry(0.285, 0.52, 5, 12), heroMaterials.suit, heroBodyPivot, 0, 1.15, 0, 1, 1, 0.82);
    heroPart(new T.BoxGeometry(0.47, 0.36, 0.13), heroMaterials.armor, heroBodyPivot, 0, 1.32, -0.205);
    heroPart(new T.BoxGeometry(0.33, 0.17, 0.045), heroMaterials.dark, heroBodyPivot, 0, 1.43, -0.279);
    heroPart(new T.BoxGeometry(0.25, 0.045, 0.025), heroMaterials.cyan, heroBodyPivot, 0, 1.36, -0.309);
    heroPart(new T.BoxGeometry(0.12, 0.12, 0.05), heroMaterials.amber, heroBodyPivot, 0, 1.18, -0.27);
    heroPart(new T.CylinderGeometry(0.19, 0.22, 0.1, 12), heroMaterials.dark, heroBodyPivot, 0, 0.88, 0);
    heroPart(new T.BoxGeometry(0.52, 0.095, 0.31), heroMaterials.armor, heroBodyPivot, 0, 0.88, -0.02);
    heroPart(new T.BoxGeometry(0.18, 0.13, 0.07), heroMaterials.amber, heroBodyPivot, 0, 0.88, -0.19);

    // Chest power cell and compact light source.
    const heroCoreMaterial = heroMaterials.cyan;
    heroPart(new T.BoxGeometry(0.11, 0.16, 0.035), heroCoreMaterial, heroBodyPivot, 0, 1.22, -0.30);
    const heroChestLight = new T.PointLight(0x5ceaff, 1.1, 3.2, 2);
    heroChestLight.position.set(0, 1.22, -0.42);
    heroBodyPivot.add(heroChestLight);

    // Backpack, side battery cells and visible harness routing.
    heroPart(new T.BoxGeometry(0.48, 0.62, 0.23), heroMaterials.dark, heroBodyPivot, 0, 1.22, 0.27);
    heroPart(new T.BoxGeometry(0.39, 0.45, 0.08), heroMaterials.armor, heroBodyPivot, 0, 1.25, 0.405);
    heroPart(new T.BoxGeometry(0.28, 0.07, 0.035), heroMaterials.cyan, heroBodyPivot, 0, 1.39, 0.45);
    for (const side of [-1, 1]) {
        heroPart(new T.CylinderGeometry(0.075, 0.085, 0.37, 10), heroMaterials.armor, heroBodyPivot, side * 0.30, 1.24, 0.12);
        heroPart(new T.BoxGeometry(0.075, 0.34, 0.09), heroMaterials.amber, heroBodyPivot, side * 0.30, 1.24, 0.21);
        heroPart(new T.SphereGeometry(0.115, 12, 10), heroMaterials.armor, heroBodyPivot, side * 0.36, 1.43, -0.005);
        heroPart(new T.BoxGeometry(0.07, 0.28, 0.08), heroMaterials.cyan, heroBodyPivot, side * 0.37, 1.22, -0.08);
        heroPart(new T.BoxGeometry(0.12, 0.18, 0.14), heroMaterials.dark, heroBodyPivot, side * 0.32, 0.99, 0.02);
    }

    // Head, neck, hairline, face and compact augmented-reality visor.
    heroPart(new T.CylinderGeometry(0.09, 0.105, 0.18, 12), heroMaterials.skin, heroBodyPivot, 0, 1.72, 0);
    const heroHeadPivot = new T.Group();
    heroHeadPivot.position.set(0, 1.91, 0);
    heroBodyPivot.add(heroHeadPivot);
    heroPart(new T.SphereGeometry(0.218, 20, 16), heroMaterials.skin, heroHeadPivot, 0, 0, 0, 0.96, 1.08, 0.92);
    heroPart(new T.SphereGeometry(0.226, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), heroMaterials.hair, heroHeadPivot, 0, 0.075, 0.018);
    heroPart(new T.BoxGeometry(0.29, 0.075, 0.16), heroMaterials.hair, heroHeadPivot, 0, 0.105, -0.105);
    heroPart(new T.BoxGeometry(0.06, 0.13, 0.12), heroMaterials.hair, heroHeadPivot, -0.16, 0.015, 0.045);
    heroPart(new T.BoxGeometry(0.06, 0.13, 0.12), heroMaterials.hair, heroHeadPivot, 0.16, 0.015, 0.045);
    for (const side of [-1, 1]) {
        heroPart(new T.SphereGeometry(0.027, 10, 8), heroMaterials.dark, heroHeadPivot, side * 0.075, 0.018, -0.184);
        heroPart(new T.CylinderGeometry(0.065, 0.065, 0.035, 12), heroMaterials.armor, heroHeadPivot, side * 0.208, -0.01, 0.025).rotation.z = Math.PI / 2;
        heroPart(new T.SphereGeometry(0.026, 10, 8), heroMaterials.cyan, heroHeadPivot, side * 0.229, -0.01, 0.025);
    }
    heroPart(new T.BoxGeometry(0.29, 0.065, 0.028), heroMaterials.visor, heroHeadPivot, 0, 0.035, -0.197);
    heroPart(new T.SphereGeometry(0.025, 10, 8), heroMaterials.skin, heroHeadPivot, 0, -0.055, -0.194, 0.72, 0.8, 0.65);
    heroPart(new T.BoxGeometry(0.25, 0.035, 0.028), heroMaterials.dark, heroHeadPivot, 0, -0.11, -0.175);

    // Four retained pivots: legs and arms still animate through the original update loop.
    const limbs = [];
    for (const side of [-1, 1]) {
        for (const arm of [false, true]) {
            const group = new T.Group();
            hero.add(group);
            limbs.push(group);
            group.position.set(side * (arm ? 0.39 : 0.16), arm ? 1.39 : 0.82, 0);

            if (arm) {
                heroPart(new T.CapsuleGeometry(0.092, 0.30, 4, 10), heroMaterials.suit, group, 0, -0.24, 0, 1, 1, 0.88);
                heroPart(new T.CapsuleGeometry(0.075, 0.28, 4, 10), heroMaterials.armor, group, 0, -0.49, -0.012, 1, 1, 0.9);
                heroPart(new T.CylinderGeometry(0.105, 0.105, 0.065, 12), heroMaterials.dark, group, 0, -0.37, 0).rotation.z = Math.PI / 2;
                heroPart(new T.SphereGeometry(0.085, 12, 10), heroMaterials.dark, group, 0, -0.69, -0.02);
                heroPart(new T.BoxGeometry(0.16, 0.075, 0.07), heroMaterials.cyan, group, 0, -0.46, -0.085);
            } else {
                heroPart(new T.CapsuleGeometry(0.105, 0.34, 4, 10), heroMaterials.suit, group, 0, -0.25, 0, 1, 1, 0.92);
                heroPart(new T.CapsuleGeometry(0.088, 0.28, 4, 10), heroMaterials.armor, group, 0, -0.51, -0.005, 1, 1, 0.92);
                heroPart(new T.BoxGeometry(0.18, 0.15, 0.06), heroMaterials.dark, group, 0, -0.43, -0.09);
                heroPart(new T.BoxGeometry(0.22, 0.17, 0.34), heroMaterials.dark, group, 0, -0.72, -0.055);
                heroPart(new T.BoxGeometry(0.19, 0.035, 0.26), heroMaterials.cyan, group, 0, -0.71, -0.22);
            }
        }
    }

    hero.traverse(object => {
        if (object.isMesh) {
            object.castShadow = true;
            object.receiveShadow = true;
        }
    });

    // ========================================
    // ENDING DISCOVERY SAVE DATA
    // ========================================
    function loadEndingHistory() {
        try {
            const saved = JSON.parse(localStorage.getItem(endingStorageKey) || '[]');
            if (!Array.isArray(saved)) return [];
            return [...new Set(saved.filter(value =>
                ['preserve', 'release', 'secret'].includes(value)
            ))];
        } catch (error) {
            console.warn('Ending history could not be loaded:', error);
            return [];
        }
    }

    function saveEndingHistory(choice) {
        if (!discoveredEndings.includes(choice)) discoveredEndings.push(choice);
        try {
            localStorage.setItem(endingStorageKey, JSON.stringify(discoveredEndings));
        } catch (error) {
            console.warn('Ending history could not be saved:', error);
        }
    }

    // ========================================
    // GAME STATE
    // ========================================
    const pos = hero.position;
    const keys = new Set();
    const ray = new T.Raycaster();
    const focus = new V();
    const joy = new T.Vector2();

    let playing = false;
    let yaw = 0;
    let pitch = 0.27;
    let vy = 0;
    let phase = 0;
    let echo = false;
    let mix = 0;
    let scan = false;
    let stage = 0;
    let chapter2 = false;
    let chapter3 = false;
    let chapter4 = false;
    let chapter5 = false;
    let stage2Complete = false;
    let stage3Complete = false;
    let stage3Unlocked = false;
    let stage4Unlocked = false;
    let stage4Complete = false;
    let stage5Unlocked = false;
    let stage5Complete = false;
    let stage5Step = 0;
    let stage5HintClock = 0;
    let stage5SecurityAlarm = 0;
    let stage5SecurityCooldown = 0;
    let stage5TruthRevealed = false;
    let stage5SecretArchiveFound = false;
    let finalDecisionOpen = false;
    let finalEndingVisible = false;
    let endingChoice = '';
    let pendingEndingChoice = '';
    let endingSequenceActive = false;
    let endingElapsed = 0;
    let endingCueStage = 0;
    let endingPath = [];
    let endingStartBackground = null;
    let endingTargetBackground = null;
    let endingStartFog = null;
    let endingTargetFog = null;
    let endingStartFogDensity = 0;
    let endingTargetFogDensity = 0;
    let endingStartSkyIntensity = 1;
    let endingTargetSkyIntensity = 1;
    let endingOrbStartColor = null;
    let endingOrbTargetColor = null;
    let endingOrbStartEmissive = null;
    let endingOrbTargetEmissive = null;
    const endingStorageKey = 'lastSignalMumbai2099.endings.v1';
    const discoveredEndings = loadEndingHistory();
    let fragment05Recovered = false;
    let activeStage5Puzzle = '';
    let stage5MemoryInput = [];
    let stage3Step = 0;
    let stage4Step = 0;
    let stage4HintClock = 0;
    let stage4SecurityAlarm = 0;
    let stage4SecurityCooldown = 0;
    let stage4RevealComplete = false;
    let activeStage4Puzzle = '';
    let time = 0;
    let voice = 0;
    // PHASE 18: one shared Web Audio context and independent category buses.
    let audio = null;
    let gain = null; // master gain node (kept as the legacy-compatible master reference)
    let audioChannels = null;
    let waterBedGain = null;
    let ambientBedGain = null;
    let ambientBedFilter = null;
    let ambientNoiseSource = null;
    let ambientDroneNodes = [];
    let musicTrack = null;
    let musicSchedulerTimer = null;
    let bgmSceneTrack = null;
    let cinematicCueTrack = null;
    let audioPageSuspended = false;
    let currentMusicScene = '';
    let currentAmbientScene = '';
    let footstepClock = 0;
    let activeDialogueText = '';
    let firstDialogueText = '';
    let firstDialogueAudioPlayed = false;

    const audioSettingsKey = 'lastSignalMumbai2099.audio.v1';
    const audioDefaults = Object.freeze({
        master: 0.80,
        music: 0.45,
        bgm: 0.55,
        sfx: 0.70,
        ambient: 0.42,
        dialogue: 0.85,
        muted: false,
        voiceEnabled: true
    });

    function clampAudioValue(value, fallback) {
        const number = Number(value);
        return Number.isFinite(number) ? Math.min(1, Math.max(0, number)) : fallback;
    }

    function loadAudioSettings() {
        try {
            const saved = JSON.parse(localStorage.getItem(audioSettingsKey) || 'null');
            if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return { ...audioDefaults };
            return {
                master: clampAudioValue(saved.master, audioDefaults.master),
                music: clampAudioValue(saved.music, audioDefaults.music),
                bgm: clampAudioValue(saved.bgm, audioDefaults.bgm),
                sfx: clampAudioValue(saved.sfx, audioDefaults.sfx),
                ambient: clampAudioValue(saved.ambient, audioDefaults.ambient),
                dialogue: clampAudioValue(saved.dialogue, audioDefaults.dialogue),
                muted: typeof saved.muted === 'boolean' ? saved.muted : audioDefaults.muted,
                voiceEnabled: typeof saved.voiceEnabled === 'boolean' ? saved.voiceEnabled : audioDefaults.voiceEnabled
            };
        } catch (error) {
            console.warn('Audio preferences could not be loaded; defaults will be used.', error);
            return { ...audioDefaults };
        }
    }

    const audioSettings = loadAudioSettings();
    let stage3HintClock = 0;
    let drag = null;
    let stick = null;
    let lookTouchPointer = null;
    let lookLastX = 0;
    let lookLastY = 0;
    let transitioning = false;
    let puzzleOpen = false;
    let activeStage3Puzzle = '';
    let presentFound = false;
    let pastFound = false;
    let digits = [1, 1, 1];
    const solution = [4, 2, 7];

    const stage3Clues = {
        powerPresent: false,
        powerPast: false,
        signalPresent: false,
        signalPast: false,
        corePresent: false,
        corePast: false
    };

    const stage3Puzzles = {
        power: false,
        signal: false,
        core: false
    };

    const stage3Digits = [1, 1, 1];
    const signalSolution = ['TIDE', 'BEACON', 'ECHO', 'FLARE'];
    let signalInput = [];

    const stage4Clues = {
        accessPresent: false,
        accessPast: false,
        memoryPresent: false,
        memoryPast: false,
        archivePresent: false,
        archivePast: false
    };
    const stage4Puzzles = { access: false, memory: false, core: false };
    const stage4Digits = [1, 1, 1];
    const stage4AccessSolution = [3, 1, 4];
    const stage4CoreSolution = [6, 8, 2];
    const stage4MemorySolution = ['ORIGIN', 'VOICE', 'PURPOSE', 'SHADOW'];
    let stage4MemoryInput = [];

    const optionalEchoes = {
        stage1: false,
        stage2: false,
        stage3: false,
        stage4: false
    };

    const stage5Clues = {
        towerPresent: false,
        towerPast: false,
        messagePresent: false,
        messagePast: false,
        corePresent: false,
        corePast: false
    };
    const stage5Puzzles = { tower: false, message: false, core: false };
    const stage5Digits = [1, 1, 1];
    const stage5TowerSolution = [7, 2, 9];
    const stage5CoreSolution = [4, 1, 5];
    const stage5MessageSolution = ['HUMAN', 'MEMORY', 'CHOICE', 'RETURN'];

    // ========================================
    // PHASE 18 — CENTRAL AUDIO ENGINE
    // All generated audio is original Web Audio synthesis; no external audio
    // files are referenced. Native browser speech is optional for NIVA.
    // ========================================
    const musicThemes = {
        'main-menu': { bpm: 62, root: 55, scale: [0, 3, 7, 10], pattern: [0,-1,2,-1,1,-1,3,-1,0,-1,2,-1,1,-1,3,-1], mood: 'menu' },
        opening: { bpm: 66, root: 41.2, scale: [0, 3, 5, 7, 10], pattern: [0,-1,-1,2,-1,1,-1,3,0,-1,-1,2,-1,4,-1,3], mood: 'opening' },
        stage1: { bpm: 76, root: 49, scale: [0, 2, 5, 7, 9], pattern: [0,-1,2,-1,4,-1,3,-1,0,-1,2,-1,4,3,2,-1], mood: 'explore' },
        stage2: { bpm: 84, root: 55, scale: [0, 3, 5, 7, 10], pattern: [0,2,-1,3,1,-1,4,-1,0,2,-1,3,1,4,-1,2], mood: 'suspense' },
        stage3: { bpm: 68, root: 36.7, scale: [0, 2, 3, 7, 10], pattern: [0,-1,2,4,-1,3,-1,1,0,-1,2,4,-1,3,1,-1], mood: 'underwater' },
        stage4: { bpm: 80, root: 46.2, scale: [0, 1, 5, 7, 8], pattern: [0,2,1,-1,3,-1,4,2,0,2,1,-1,3,4,2,-1], mood: 'laboratory' },
        stage5: { bpm: 88, root: 41.2, scale: [0, 3, 5, 7, 10], pattern: [0,2,4,3,1,4,2,-1,0,2,4,3,1,4,2,3], mood: 'final' },
        'final-decision': { bpm: 60, root: 32.7, scale: [0, 3, 7, 10], pattern: [0,-1,2,-1,1,-1,3,-1,0,-1,2,-1,1,-1,3,-1], mood: 'decision' },
        'ending-preserve': { bpm: 72, root: 55, scale: [0, 2, 4, 7, 9], pattern: [0,-1,2,4,-1,3,2,-1,0,-1,2,4,3,-1,1,-1], mood: 'hope' },
        'ending-release': { bpm: 64, root: 36.7, scale: [0, 1, 5, 7, 8], pattern: [0,-1,2,-1,1,3,-1,4,0,-1,2,-1,1,3,4,-1], mood: 'mystery' },
        'ending-secret': { bpm: 70, root: 41.2, scale: [0, 2, 5, 8, 10], pattern: [0,2,-1,4,1,-1,3,2,0,-1,4,2,1,3,-1,4], mood: 'secret' }
    };

    const cinematicCues = {
        transition: { root: 110, intervals: [0, 7, 12], duration: 3.4, peak: 0.16 },
        discovery: { root: 164.8, intervals: [0, 3, 7, 12], duration: 4.2, peak: 0.19 },
        fragment: { root: 196, intervals: [0, 4, 7, 11, 14], duration: 4.8, peak: 0.21 },
        revelation: { root: 82.4, intervals: [0, 1, 7, 12], duration: 5.4, peak: 0.20 },
        'final-decision': { root: 65.4, intervals: [0, 3, 7, 10, 12], duration: 6.8, peak: 0.23 },
        preserve: { root: 110, intervals: [0, 4, 7, 11, 14], duration: 6.0, peak: 0.22 },
        release: { root: 55, intervals: [0, 1, 7, 10, 12], duration: 6.0, peak: 0.20 },
        secret: { root: 82.4, intervals: [0, 2, 7, 9, 14], duration: 6.4, peak: 0.22 },
        niva: { root: 440, intervals: [0, 7, 12], duration: 1.5, peak: 0.07 }
    };

    function persistAudioSettings() {
        try {
            localStorage.setItem(audioSettingsKey, JSON.stringify(audioSettings));
        } catch (error) {
            console.warn('Audio preferences could not be saved. They will remain active for this session.', error);
        }
    }

    function rampGain(param, target, seconds = 0.25) {
        if (!audio || !param) return;
        const now = audio.currentTime;
        const safeTarget = Math.max(0, target);
        try {
            param.cancelScheduledValues(now);
            param.setValueAtTime(Math.max(0.0001, param.value), now);
            param.linearRampToValueAtTime(safeTarget, now + Math.max(0.025, seconds));
        } catch (error) {
            param.value = safeTarget;
        }
    }

    function applyAudioSettings(changedKey = '') {
        if (audioChannels && gain && audio) {
            rampGain(gain.gain, audioSettings.muted || audioPageSuspended ? 0 : audioSettings.master, 0.06);
            for (const name of ['music', 'bgm', 'sfx', 'ambient', 'dialogue']) {
                rampGain(audioChannels[name].gain, audioSettings[name], 0.06);
            }
        }
        const dialogueUnavailable = audioSettings.muted || audioSettings.master <= 0 ||
            audioSettings.dialogue <= 0 || !audioSettings.voiceEnabled;
        if (dialogueUnavailable) {
            try { window.speechSynthesis?.cancel(); } catch (_) {}
            activeDialogueText = '';
        } else if (['master', 'dialogue', 'muted', 'voiceEnabled', 'all'].includes(changedKey) &&
            activeDialogueText && window.speechSynthesis?.speaking) {
            // SpeechSynthesis has no live GainNode. Restart the active line at its new
            // effective volume so Master/Dialogue changes still take effect immediately.
            const text = activeDialogueText;
            try { window.speechSynthesis.cancel(); } catch (_) {}
            activeDialogueText = '';
            speakNiva(text, false);
        }
        updateAudioSettingsUI();
    }

    function updateAudioSettingsUI() {
        const fields = [
            ['master', 'audioMaster'], ['music', 'audioMusic'], ['bgm', 'audioBgm'],
            ['sfx', 'audioSfx'], ['ambient', 'audioAmbient'], ['dialogue', 'audioDialogue']
        ];
        for (const [key, id] of fields) {
            const slider = $(id);
            const output = $(`${id}Value`);
            if (slider) slider.value = String(Math.round(audioSettings[key] * 100));
            if (output) output.textContent = `${Math.round(audioSettings[key] * 100)}%`;
        }
        if ($('audioMute')) $('audioMute').checked = audioSettings.muted;
        if ($('audioVoiceEnabled')) $('audioVoiceEnabled').checked = audioSettings.voiceEnabled;
        if ($('audioStatus')) {
            const ttsAvailable = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
            $('audioStatus').textContent = ttsAvailable
                ? 'Original procedural soundtrack and effects are generated locally. NIVA voice uses the device browser speech engine; voice availability depends on installed system voices.'
                : 'Original procedural soundtrack and effects are generated locally. Browser speech is unavailable; NIVA remains playable with communication tones and subtitles.';
        }
    }

    function createTone(destination, frequency, startAt, duration, type = 'sine', peak = 0.08, filterFrequency = 2200) {
        if (!audio || !destination || !Number.isFinite(frequency) || frequency <= 0) return null;
        try {
            const oscillator = audio.createOscillator();
            const filter = audio.createBiquadFilter();
            const envelope = audio.createGain();
            const start = Math.max(audio.currentTime, startAt || audio.currentTime);
            const length = Math.max(0.045, duration);
            oscillator.type = type;
            oscillator.frequency.setValueAtTime(frequency, start);
            filter.type = 'lowpass';
            filter.frequency.setValueAtTime(filterFrequency, start);
            envelope.gain.setValueAtTime(0.0001, start);
            envelope.gain.linearRampToValueAtTime(Math.max(0.0002, peak), start + Math.min(0.06, length * 0.22));
            envelope.gain.exponentialRampToValueAtTime(0.0001, start + length);
            oscillator.connect(filter);
            filter.connect(envelope);
            envelope.connect(destination);
            oscillator.start(start);
            oscillator.stop(start + length + 0.025);
            oscillator.onended = () => {
                try { oscillator.disconnect(); filter.disconnect(); envelope.disconnect(); } catch (_) {}
            };
            return oscillator;
        } catch (error) {
            console.warn('Procedural audio voice could not be scheduled.', error);
            return null;
        }
    }

    function stopMusicTrack(fade = 1.0) {
        if (!musicTrack) return;
        const old = musicTrack;
        musicTrack = null;
        if (musicSchedulerTimer) {
            clearInterval(musicSchedulerTimer);
            musicSchedulerTimer = null;
        }
        rampGain(old.output.gain, 0, fade);
        setTimeout(() => {
            for (const node of old.padNodes) {
                try { node.stop(); } catch (_) {}
                try { node.disconnect(); } catch (_) {}
            }
            try { old.padFilter.disconnect(); old.padGain.disconnect(); } catch (_) {}
            try { old.output.disconnect(); } catch (_) {}
        }, Math.max(100, fade * 1000 + 100));
    }

    function stopBgmSceneTrack(fade = 1.0) {
        if (!bgmSceneTrack) return;
        const old = bgmSceneTrack;
        bgmSceneTrack = null;
        rampGain(old.output.gain, 0, fade);
        setTimeout(() => {
            for (const node of old.nodes) {
                try { node.stop(); } catch (_) {}
                try { node.disconnect(); } catch (_) {}
            }
            try { old.filter.disconnect(); old.padGain.disconnect(); old.output.disconnect(); } catch (_) {}
        }, Math.max(100, fade * 1000 + 100));
    }

    function startBgmSceneTrack(sceneKey, fade = 2.0) {
        if (!audio || !audioChannels || !musicThemes[sceneKey]) return;
        if (bgmSceneTrack?.key === sceneKey) return;
        stopBgmSceneTrack(Math.min(1.5, fade));
        const config = musicThemes[sceneKey];
        const output = audio.createGain();
        output.gain.setValueAtTime(0.0001, audio.currentTime);
        output.connect(audioChannels.bgm);
        rampGain(output.gain, 0.22, fade);
        const filter = audio.createBiquadFilter();
        const padGain = audio.createGain();
        filter.type = 'lowpass';
        filter.frequency.value = config.mood === 'hope' ? 520 : config.mood === 'secret' ? 390 : 310;
        filter.Q.value = 0.7;
        padGain.gain.value = 0.0001;
        filter.connect(padGain);
        padGain.connect(output);
        const nodes = [];
        // A soft sustained harmonic bed sits beneath the Music channel. It has
        // its own BGM gain, so the cinematic/environmental layer is independent.
        for (const [ratio, wave, detune] of [[0.25, 'sine', -3], [0.5, 'triangle', 2], [0.75, 'sine', 0]]) {
            const osc = audio.createOscillator();
            osc.type = wave;
            osc.frequency.value = config.root * ratio;
            osc.detune.value = detune;
            osc.connect(filter);
            osc.start();
            nodes.push(osc);
        }
        padGain.gain.setTargetAtTime(0.14, audio.currentTime, 1.2);
        bgmSceneTrack = { key: sceneKey, output, filter, padGain, nodes };
    }

    function scheduleMusicStep(track, when) {
        const config = track.config;
        const stepLength = 60 / config.bpm / 2;
        const patternValue = config.pattern[track.step % config.pattern.length];
        if (patternValue >= 0) {
            const semitone = config.scale[patternValue % config.scale.length];
            const freq = config.root * 2 * Math.pow(2, semitone / 12);
            createTone(track.output, freq, when, stepLength * 1.75, 'triangle', 0.040, 1800);
        }
        if (track.step % 8 === 0) {
            const bass = config.root * (track.step % 16 === 8 ? 1 : 0.5);
            createTone(track.output, bass, when, stepLength * 3.4, 'sine', 0.050, 420);
        }
        if (track.step % 4 === 2 && config.mood !== 'suspense') {
            const index = (track.step / 2) % config.scale.length;
            const shimmer = config.root * 4 * Math.pow(2, config.scale[index] / 12);
            createTone(track.output, shimmer, when, stepLength * 1.2, 'sine', 0.014, 3200);
        }
        track.step++;
    }

    function startMusicTheme(sceneKey, fade = 2.0) {
        if (!audio || !audioChannels || !musicThemes[sceneKey] || currentMusicScene === sceneKey) return;
        currentMusicScene = sceneKey;
        startBgmSceneTrack(sceneKey, fade);
        stopMusicTrack(Math.min(1.4, fade));
        const config = musicThemes[sceneKey];
        const output = audio.createGain();
        output.gain.setValueAtTime(0.0001, audio.currentTime);
        output.connect(audioChannels.music);
        rampGain(output.gain, sceneKey === 'main-menu' ? 0.40 : 0.34, fade);

        const padGain = audio.createGain();
        const padFilter = audio.createBiquadFilter();
        padGain.gain.value = 0.0001;
        padFilter.type = 'lowpass';
        padFilter.frequency.value = config.mood === 'hope' ? 720 : 470;
        padFilter.Q.value = 0.55;
        padFilter.connect(padGain);
        padGain.connect(output);
        const padNodes = [];
        const padIntervals = [0, 7, 12];
        for (let i = 0; i < padIntervals.length; i++) {
            const osc = audio.createOscillator();
            osc.type = i === 1 ? 'triangle' : 'sine';
            osc.frequency.value = config.root * Math.pow(2, padIntervals[i] / 12);
            osc.detune.value = i === 2 ? -4 : i === 1 ? 3 : 0;
            osc.connect(padFilter);
            osc.start();
            padNodes.push(osc);
        }
        padGain.gain.setTargetAtTime(0.018, audio.currentTime, 1.1);
        const track = { key: sceneKey, config, output, padNodes, padFilter, padGain, step: 0, nextTime: audio.currentTime + 0.08 };
        musicTrack = track;
        musicSchedulerTimer = setInterval(() => {
            if (!audio || audio.state !== 'running' || musicTrack !== track) return;
            const horizon = audio.currentTime + 0.20;
            const stepLength = 60 / config.bpm / 2;
            while (track.nextTime < horizon) {
                scheduleMusicStep(track, track.nextTime);
                track.nextTime += stepLength;
            }
        }, 90);
    }

    function stopCinematicCue(fade = 0.35) {
        if (!cinematicCueTrack) return;
        const old = cinematicCueTrack;
        cinematicCueTrack = null;
        rampGain(old.output.gain, 0, fade);
        setTimeout(() => {
            for (const node of old.nodes) {
                try { node.stop(); } catch (_) {}
                try { node.disconnect(); } catch (_) {}
            }
            try { old.filter.disconnect(); old.padGain.disconnect(); } catch (_) {}
            try { old.output.disconnect(); } catch (_) {}
        }, Math.max(100, fade * 1000 + 100));
    }

    function playCinematicBgm(cueName = 'transition') {
        if (!audio || !audioChannels) return;
        const cue = cinematicCues[cueName] || cinematicCues.transition;
        stopCinematicCue(0.28);
        const output = audio.createGain();
        output.gain.setValueAtTime(0.0001, audio.currentTime);
        output.connect(audioChannels.bgm);
        rampGain(output.gain, cue.peak, 0.75);
        const filter = audio.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 900;
        const padGain = audio.createGain();
        padGain.gain.value = 0.0001;
        padGain.connect(output);
        filter.connect(padGain);
        const nodes = [];
        const now = audio.currentTime;
        for (let i = 0; i < Math.min(cue.intervals.length, 5); i++) {
            const osc = audio.createOscillator();
            osc.type = i % 2 ? 'triangle' : 'sine';
            osc.frequency.value = cue.root * Math.pow(2, cue.intervals[i] / 12);
            osc.detune.value = i % 2 ? 4 : -2;
            osc.connect(filter);
            osc.start(now + i * 0.09);
            nodes.push(osc);
        }
        padGain.gain.setValueAtTime(0.0001, now);
        padGain.gain.linearRampToValueAtTime(0.65, now + 1.0);
        padGain.gain.setValueAtTime(0.65, now + Math.max(1.2, cue.duration - 1.0));
        padGain.gain.linearRampToValueAtTime(0.0001, now + cue.duration);
        const track = { output, nodes, filter, padGain };
        cinematicCueTrack = track;
        setTimeout(() => {
            if (cinematicCueTrack === track) stopCinematicCue(0.45);
        }, cue.duration * 1000 + 100);
    }

    function setAmbientScene(sceneKey) {
        if (!audio || !ambientBedGain || currentAmbientScene === sceneKey) return;
        currentAmbientScene = sceneKey;
        const levels = {
            'main-menu': [0.035, 520], opening: [0.048, 420], stage1: [0.075, 700],
            stage2: [0.085, 460], stage3: [0.105, 360], stage4: [0.080, 900],
            stage5: [0.095, 640], 'final-decision': [0.065, 300],
            'ending-preserve': [0.045, 1150], 'ending-release': [0.035, 250], 'ending-secret': [0.055, 780]
        };
        const [level, cutoff] = levels[sceneKey] || levels['main-menu'];
        ambientBedGain.gain.setTargetAtTime(level, audio.currentTime, 1.0);
        if (ambientBedFilter) ambientBedFilter.frequency.setTargetAtTime(cutoff, audio.currentTime, 0.8);
    }

    function ensureAudio() {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) {
            updateAudioSettingsUI();
            return false;
        }
        try {
            if (!audio) {
                audio = new AudioContextClass({ latencyHint: 'interactive' });
                gain = audio.createGain();
                gain.gain.value = 0.0001;
                gain.connect(audio.destination);
                audioChannels = {};
                for (const name of ['music', 'bgm', 'sfx', 'ambient', 'dialogue']) {
                    const bus = audio.createGain();
                    bus.gain.value = audioSettings[name];
                    bus.connect(gain);
                    audioChannels[name] = bus;
                }

                // Continuous, low-level city/room air bed, routed only to AMBIENT.
                const noiseLength = Math.floor(audio.sampleRate * 2);
                const noiseBuffer = audio.createBuffer(1, noiseLength, audio.sampleRate);
                const noiseData = noiseBuffer.getChannelData(0);
                for (let i = 0; i < noiseLength; i++) noiseData[i] = (Math.random() * 2 - 1) * 0.20;
                ambientNoiseSource = audio.createBufferSource();
                ambientNoiseSource.buffer = noiseBuffer;
                ambientNoiseSource.loop = true;
                ambientBedFilter = audio.createBiquadFilter();
                ambientBedFilter.type = 'lowpass';
                ambientBedFilter.frequency.value = 520;
                ambientBedGain = audio.createGain();
                ambientBedGain.gain.value = 0.0001;
                ambientNoiseSource.connect(ambientBedFilter);
                ambientBedFilter.connect(ambientBedGain);
                ambientBedGain.connect(audioChannels.ambient);
                ambientNoiseSource.start();

                // Gentle, non-musical low drone for environmental scale.
                for (const frequency of [55, 56.2, 82]) {
                    const osc = audio.createOscillator();
                    const level = audio.createGain();
                    osc.type = 'sine';
                    osc.frequency.value = frequency;
                    level.gain.value = frequency === 82 ? 0.008 : 0.011;
                    osc.connect(level);
                    level.connect(audioChannels.ambient);
                    osc.start();
                    ambientDroneNodes.push({ osc, level });
                }

                // Existing Stage 3 water loop is preserved, now on the AMBIENT bus.
                const waterNoise = audio.createBufferSource();
                const waterFilter = audio.createBiquadFilter();
                waterBedGain = audio.createGain();
                waterNoise.buffer = noiseBuffer;
                waterNoise.loop = true;
                waterFilter.type = 'lowpass';
                waterFilter.frequency.value = 420;
                waterBedGain.gain.value = 0;
                waterNoise.connect(waterFilter);
                waterFilter.connect(waterBedGain);
                waterBedGain.connect(audioChannels.ambient);
                waterNoise.start();
            }
            audioPageSuspended = document.visibilityState === 'hidden';
            if (audio.state === 'suspended') audio.resume().catch(error => console.warn('Audio resume was blocked until the next user gesture.', error));
            applyAudioSettings();
            return true;
        } catch (error) {
            console.warn('Audio engine could not initialize; gameplay will continue silently.', error);
            return false;
        }
    }

    function resolveAudioScene() {
        if (finalEndingVisible && endingChoice) return `ending-${endingChoice}`;
        if (finalDecisionOpen) return 'final-decision';
        if (typeof introRunning !== 'undefined' && introRunning) return 'opening';
        if (!playing) return 'main-menu';
        if (chapter5) return 'stage5';
        if (chapter4) return 'stage4';
        if (chapter3) return 'stage3';
        if (chapter2) return 'stage2';
        return 'stage1';
    }

    function syncAudioScene() {
        if (!audio || !audioChannels) return;
        const key = resolveAudioScene();
        startMusicTheme(key);
        setAmbientScene(key);
    }

    function speakNiva(text, playCommunicationChirp = true) {
        if (!audio || !audioChannels || !text) return;
        // A short comm chirp is always available when dialogue audio is enabled.
        if (playCommunicationChirp && !audioSettings.muted && audioSettings.master > 0 && audioSettings.dialogue > 0) {
            createTone(audioChannels.dialogue, 690, audio.currentTime, 0.075, 'sine', 0.035, 2600);
        }
        if (!audioSettings.voiceEnabled || audioSettings.dialogue <= 0 || audioSettings.muted || audioSettings.master <= 0) return;
        const synth = window.speechSynthesis;
        if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return;
        try {
            synth.cancel();
            activeDialogueText = text;
            const utterance = new SpeechSynthesisUtterance(text);
            utterance.lang = 'en-IN';
            utterance.rate = 0.94;
            utterance.pitch = 0.88;
            utterance.volume = Math.min(1, audioSettings.master * audioSettings.dialogue);
            const voices = synth.getVoices ? synth.getVoices() : [];
            const preferred = voices.find(v => /^en-IN$/i.test(v.lang)) ||
                voices.find(v => /^en(-|_)/i.test(v.lang));
            if (preferred) utterance.voice = preferred;
            utterance.onend = () => { if (activeDialogueText === text) activeDialogueText = ''; };
            utterance.onerror = () => { if (activeDialogueText === text) activeDialogueText = ''; };
            synth.speak(utterance);
        } catch (error) {
            console.warn('System speech engine unavailable; subtitles remain enabled.', error);
        }
    }

    function stopDialogue() {
        try { window.speechSynthesis?.cancel(); } catch (_) {}
        activeDialogueText = '';
    }

    function bindAudioSettingsUI() {
        const controls = [
            ['master', 'audioMaster'], ['music', 'audioMusic'], ['bgm', 'audioBgm'],
            ['sfx', 'audioSfx'], ['ambient', 'audioAmbient'], ['dialogue', 'audioDialogue']
        ];
        for (const [key, id] of controls) {
            const slider = $(id);
            if (!slider) continue;
            slider.addEventListener('input', () => {
                audioSettings[key] = clampAudioValue(Number(slider.value) / 100, audioDefaults[key]);
                persistAudioSettings();
                applyAudioSettings(key);
                if (!audio) ensureAudio();
                if (audio && !currentMusicScene) syncAudioScene();
            });
        }
        $('audioMute')?.addEventListener('change', event => {
            audioSettings.muted = Boolean(event.target.checked);
            persistAudioSettings();
            if (!audio) ensureAudio();
            applyAudioSettings('muted');
        });
        $('audioVoiceEnabled')?.addEventListener('change', event => {
            audioSettings.voiceEnabled = Boolean(event.target.checked);
            persistAudioSettings();
            if (!audioSettings.voiceEnabled) stopDialogue();
            updateAudioSettingsUI();
        });
        $('restoreAudioDefaults')?.addEventListener('click', () => {
            ensureAudio();
            Object.assign(audioSettings, audioDefaults);
            persistAudioSettings();
            if (!audio) ensureAudio();
            applyAudioSettings('all');
            sound(760, 0.12, 'triangle');
        });
        updateAudioSettingsUI();
    }

    function sound(frequency = 440, duration = 0.16, type = 'sine', category = 'sfx') {
        if (!audio || !audioChannels || !audioChannels[category]) return;
        if (audioSettings.muted || audioSettings.master <= 0 || audioSettings[category] <= 0) return;
        createTone(audioChannels[category], frequency, audio.currentTime, duration, type, 0.22, 3000);
    }

    function playUiSound(kind = 'select') {
        const cues = { select: [620, 0.055, 'sine'], confirm: [820, 0.09, 'triangle'], back: [430, 0.07, 'sine'], invalid: [145, 0.12, 'square'] };
        const cue = cues[kind] || cues.select;
        sound(cue[0], cue[1], cue[2], 'sfx');
    }

    bindAudioSettingsUI();
    if (window.speechSynthesis) {
        window.speechSynthesis.onvoiceschanged = () => updateAudioSettingsUI();
    }

    const audioManager = {
        unlock: ensureAudio,
        setScene: syncAudioScene,
        playCue: playCinematicBgm,
        playSfx: sound,
        speak: speakNiva,
        stopDialogue
    };

    // Unlock once on a genuine pointer interaction (Start, Skip Intro or Settings).
    document.addEventListener('pointerdown', () => {
        if (ensureAudio()) {
            if (!currentMusicScene) syncAudioScene();
        }
    }, { once: true, passive: true });

    document.addEventListener('visibilitychange', () => {
        audioPageSuspended = document.visibilityState === 'hidden';
        if (audioPageSuspended) {
            stopDialogue();
            stopCinematicCue(0.2);
            applyAudioSettings();
            if (audio?.state === 'running') audio.suspend().catch(() => {});
        } else if (audio) {
            audio.resume().then(() => {
                applyAudioSettings();
                syncAudioScene();
            }).catch(() => console.info('Audio will resume on the next user interaction.'));
        }
    });

    window.addEventListener('pagehide', () => {
        stopDialogue();
        if (musicSchedulerTimer) clearInterval(musicSchedulerTimer);
        try { audio?.close(); } catch (_) {}
    }, { once: true });

    // ========================================
    // NIVA DIALOGUE AND SOUND
    // ========================================
    function say(text) {
        $('voice').textContent = 'NIVA / ' + text;
        $('voice').hidden = false;
        voice = Math.max(5.5, Math.min(15, text.length / 11));
        firstDialogueText = text;
        if (audio) {
            audioManager.speak(text);
            firstDialogueAudioPlayed = true;
        }
    }

    // ========================================
    // STAGE TRANSITIONS
    // ========================================
    function showTransition(title, subtitle, duration = 1800) {
        transitioning = true;
        playCinematicBgm('transition');
        $('transitionTitle').textContent = title;
        $('transitionSubtitle').textContent = subtitle;
        $('transitionAction').hidden = true;
        $('transition').hidden = false;

        return new Promise(resolve => {
            setTimeout(() => {
                $('transition').hidden = true;
                transitioning = false;
                resolve();
            }, duration);
        });
    }

    async function beginStage2() {
        if (chapter2) return;
        chapter2 = true;
        chapter3 = false;
        stage2Complete = false;
        stage3Complete = false;
        stage3Unlocked = false;
        stage4Unlocked = false;
        presentFound = false;
        pastFound = false;
        digits = [1, 1, 1];
        $('puzzle').hidden = true;

        await showTransition(
            'CHAPTER 02',
            'THE FORGOTTEN STATION / SIGNAL DETECTED',
            2200
        );

        pos.set(0, 0, 42);
        yaw = 0;
        pitch = 0.27;
        vy = 0;
        echo = false;
        scan = false;
        mix = 0;
        stage2Past.visible = false;
        stage2Now.visible = true;
        past.visible = false;
        now.visible = true;
        say('Aarav, the signal is coming from an abandoned underground station. We need to find its source.');
    }

    async function beginStage3() {
        if (chapter3 || !stage3Unlocked) return;
        chapter3 = true;
        chapter2 = true;
        puzzleOpen = false;
        stage3Complete = false;
        stage3Step = 0;
        stage3HintClock = 0;
        activeStage3Puzzle = '';
        signalInput = [];

        for (const key of Object.keys(stage3Clues)) stage3Clues[key] = false;
        for (const key of Object.keys(stage3Puzzles)) stage3Puzzles[key] = false;
        for (const key of Object.keys(stage4Clues)) stage4Clues[key] = false;
        for (const key of Object.keys(stage4Puzzles)) stage4Puzzles[key] = false;
        for (const barrier of Object.values(stage3Barriers)) {
            if (barrier) barrier.visible = true;
        }
        stage3Digits.splice(0, 3, 1, 1, 1);

        $('puzzle').hidden = true;
        $('stage3Puzzle').hidden = true;
        $('stage3PuzzleFeedback').textContent = '';
        $('stage3PuzzleFeedback').className = '';

        await showTransition(
            'CHAPTER 03',
            'THE SUNKEN DISTRICT / A SIGNAL BELOW THE FLOODLINE',
            2500
        );

        pos.set(0, 0, 160);
        yaw = 0;
        pitch = 0.27;
        vy = 0;
        echo = false;
        scan = false;
        mix = 0;
        stage2Past.visible = false;
        stage2Now.visible = false;
        past.visible = false;
        now.visible = false;
        stage3Past.visible = false;
        stage3Now.visible = true;
        if (underwaterParticles) underwaterParticles.visible = true;
        scene.background.set(0x031827);
        scene.fog.color.set(0x063247);
        scene.fog.density = 0.043;
        $('transitionAction').hidden = true;
        updateStage3CluePanel();
        say('Aarav, the district is under several metres of water. The signal is weak, but it is repeating from a communication facility below the old metro line. Watch the structure around you.');
        sound(190, 0.45, 'triangle');
    }

    async function beginStage4() {
        if (chapter4 || !stage4Unlocked || !stage3Complete) return;

        chapter4 = true;
        chapter3 = true;
        chapter2 = true;
        stage4Complete = false;
        stage5Unlocked = false;
        stage4Step = 0;
        stage4HintClock = 0;
        stage4SecurityAlarm = 0;
        stage4SecurityCooldown = 0;
        stage4RevealComplete = false;
        activeStage4Puzzle = '';
        stage4MemoryInput = [];

        for (const key of Object.keys(stage4Clues)) stage4Clues[key] = false;
        for (const key of Object.keys(stage4Puzzles)) stage4Puzzles[key] = false;
        stage4Digits.splice(0, 3, 1, 1, 1);
        for (const key of Object.keys(stage4Barriers)) {
            if (stage4Barriers[key]) stage4Barriers[key].visible = true;
        }
        if (fragment04Object) fragment04Object.visible = false;

        $('puzzle').hidden = true;
        $('stage3Puzzle').hidden = true;
        $('stage4Puzzle').hidden = true;
        $('stage4PuzzleFeedback').textContent = '';
        $('stage4PuzzleFeedback').className = '';

        await showTransition(
            'CHAPTER 04',
            'THE MEMORY LAB / AN UNFAMILIAR VOICE IN NIVA’S ARCHIVE',
            2600
        );

        pos.set(0, 0, 358);
        yaw = 0;
        pitch = 0.27;
        vy = 0;
        echo = false;
        scan = false;
        mix = 0;
        stage2Past.visible = false;
        stage2Now.visible = false;
        stage3Past.visible = false;
        stage3Now.visible = false;
        past.visible = false;
        now.visible = false;
        if (underwaterParticles) underwaterParticles.visible = false;
        stage4Past.visible = false;
        stage4Now.visible = true;
        scene.background.set(0x100d25);
        scene.fog.color.set(0x17122e);
        scene.fog.density = 0.027;
        updateStage4CluePanel();
        say('Aarav… this facility is familiar, but I cannot access its origin record. My memory system is receiving a signal from inside the lab. Please stay close to the central route.');
        sound(245, 0.55, 'triangle');
    }

    async function beginStage5() {
        if (chapter5 || !stage5Unlocked || !stage4Complete) return;

        chapter5 = true;
        chapter4 = true;
        chapter3 = true;
        chapter2 = true;
        stage5Complete = false;
        stage5Step = 0;
        stage5HintClock = 0;
        stage5SecurityAlarm = 0;
        stage5SecurityCooldown = 0;
        stage5TruthRevealed = false;
        stage5SecretArchiveFound = false;
        finalDecisionOpen = false;
        finalEndingVisible = false;
        endingChoice = '';
        pendingEndingChoice = '';
        endingSequenceActive = false;
        endingElapsed = 0;
        endingCueStage = 0;
        resetEndingVisuals();
        $('endingConfirm').hidden = true;
        fragment05Recovered = false;
        activeStage5Puzzle = '';
        stage5MemoryInput = [];
        for (const key of Object.keys(stage5Clues)) stage5Clues[key] = false;
        for (const key of Object.keys(stage5Puzzles)) stage5Puzzles[key] = false;
        stage5Digits.splice(0, 3, 1, 1, 1);
        for (const key of Object.keys(stage5Barriers)) {
            if (stage5Barriers[key]) stage5Barriers[key].visible = true;
        }
        if (fragment05Object) fragment05Object.visible = false;

        $('puzzle').hidden = true;
        $('stage3Puzzle').hidden = true;
        $('stage4Puzzle').hidden = true;
        $('stage5Puzzle').hidden = true;
        $('finalDecision').hidden = true;
        $('finalEnding').hidden = true;
        $('stage5PuzzleFeedback').textContent = '';
        $('stage5PuzzleFeedback').className = '';

        await showTransition(
            'FINAL CHAPTER',
            'THE LAST SIGNAL / NEXUS TOWER CONNECTION ESTABLISHED',
            3200
        );

        pos.set(0, 0, 558);
        yaw = 0;
        pitch = 0.24;
        vy = 0;
        echo = false;
        scan = false;
        mix = 0;
        past.visible = false;
        now.visible = false;
        stage2Past.visible = false;
        stage2Now.visible = false;
        stage3Past.visible = false;
        stage3Now.visible = false;
        stage4Past.visible = false;
        stage4Now.visible = false;
        stage5Past.visible = false;
        stage5Now.visible = true;
        if (underwaterParticles) underwaterParticles.visible = false;
        scene.background.set(0x071326);
        scene.fog.color.set(0x101b35);
        scene.fog.density = 0.019;
        $('transitionAction').hidden = true;
        updateStage5CluePanel();
        say('Aarav, the tower is transmitting every fragment on the same carrier. I have found my original preservation protocol. The final source is inside the Nexus Core. I need to hear the whole message before I can understand what I was changed to do.');
        sound(145, 0.8, 'sine');
    }

    // ========================================
    // RESET (RESTARTS THE FULL STORY)
    // ========================================
    function reset() {
        firstDialogueAudioPlayed = false;
        chapter2 = false;
        chapter3 = false;
        chapter4 = false;
        chapter5 = false;
        stage2Complete = false;
        stage3Complete = false;
        stage3Unlocked = false;
        stage4Unlocked = false;
        stage4Complete = false;
        stage5Unlocked = false;
        stage5Complete = false;
        stage3Step = 0;
        stage4Step = 0;
        stage5Step = 0;
        stage4HintClock = 0;
        stage5HintClock = 0;
        stage4SecurityAlarm = 0;
        stage4SecurityCooldown = 0;
        stage5SecurityAlarm = 0;
        stage5SecurityCooldown = 0;
        stage4RevealComplete = false;
        stage5TruthRevealed = false;
        stage5SecretArchiveFound = false;
        finalDecisionOpen = false;
        finalEndingVisible = false;
        endingChoice = '';
        pendingEndingChoice = '';
        endingSequenceActive = false;
        endingElapsed = 0;
        endingCueStage = 0;
        resetEndingVisuals();
        $('endingConfirm').hidden = true;
        $('finalEnding').classList.remove('ending-preserve', 'ending-release', 'ending-secret');
        fragment05Recovered = false;
        activeStage4Puzzle = '';
        activeStage5Puzzle = '';
        stage4MemoryInput = [];
        stage5MemoryInput = [];
        puzzleOpen = false;
        transitioning = false;
        activeStage3Puzzle = '';
        presentFound = false;
        pastFound = false;
        stage = 0;
        pos.set(0, 0, 24);
        yaw = 0;
        vy = 0;
        mix = 0;
        phase = 0;
        pitch = 0.27;
        scan = false;
        echo = false;
        hero.rotation.y = 0;
        past.visible = false;
        now.visible = true;
        memory.visible = false;
        stage2Past.visible = false;
        stage2Now.visible = true;
        stage3Past.visible = false;
        stage3Now.visible = false;
        stage4Past.visible = false;
        stage4Now.visible = false;
        stage5Past.visible = false;
        stage5Now.visible = false;
        if (underwaterParticles) underwaterParticles.visible = false;
        if (fragment03Object) fragment03Object.visible = false;
        if (fragment04Object) fragment04Object.visible = false;
        if (fragment05Object) fragment05Object.visible = false;

        for (const key of Object.keys(stage3Clues)) stage3Clues[key] = false;
        for (const key of Object.keys(stage3Puzzles)) stage3Puzzles[key] = false;
        for (const key of Object.keys(stage4Clues)) stage4Clues[key] = false;
        for (const key of Object.keys(stage4Puzzles)) stage4Puzzles[key] = false;
        for (const key of Object.keys(stage5Clues)) stage5Clues[key] = false;
        for (const key of Object.keys(stage5Puzzles)) stage5Puzzles[key] = false;
        for (const key of Object.keys(optionalEchoes)) optionalEchoes[key] = false;
        for (const object of Object.values(secretEchoObjects)) object.visible = true;
        for (const barrier of Object.values(stage3Barriers)) {
            if (barrier) barrier.visible = true;
        }
        for (const barrier of Object.values(stage4Barriers)) {
            if (barrier) barrier.visible = true;
        }
        for (const barrier of Object.values(stage5Barriers)) {
            if (barrier) barrier.visible = true;
        }
        digits = [1, 1, 1];
        stage3Digits.splice(0, 3, 1, 1, 1);
        stage4Digits.splice(0, 3, 1, 1, 1);
        stage5Digits.splice(0, 3, 1, 1, 1);
        signalInput = [];

        $('puzzle').hidden = true;
        $('stage3Puzzle').hidden = true;
        $('stage4Puzzle').hidden = true;
        $('stage5Puzzle').hidden = true;
        $('finalDecision').hidden = true;
        $('finalEnding').hidden = true;
        $('fragmentCollection').hidden = true;
        $('stage4PuzzleFeedback').textContent = '';
        $('stage4PuzzleFeedback').className = '';
        $('stage5PuzzleFeedback').textContent = '';
        $('stage5PuzzleFeedback').className = '';
        $('transition').hidden = true;
        $('transitionAction').hidden = true;
        $('transitionAction').textContent = 'CONTINUE';
        $('presentClue').textContent = 'PRESENT CLUE: LOCKED';
        $('pastClue').textContent = 'PAST CLUE: LOCKED';
        $('presentClue').classList.remove('unlocked');
        $('pastClue').classList.remove('unlocked');
        updateStage3CluePanel();
        updateStage4CluePanel();
        updateStage5CluePanel();
        updateOptionalEchoHud();

        scene.background.set(0x041020);
        scene.fog.color.set(0x092238);
        scene.fog.density = 0.034;
        focus.copy(pos);
        focus.y = 1.3;
        say('The last train left empty. Someone is still transmitting.');
    }

    // ========================================
    // PLAY / PAUSE
    // ========================================
    function play(on) {
        playing = on;
        keys.clear();
        joy.set(0, 0);
        stick = null;
        drag = null;
        lookTouchPointer = null;
        $('knob').style.transform = '';
        $('menu').hidden = on;
        $('hud').hidden = !on;
        $('touch').hidden = !on;

        if (!on) {
            document.exitPointerLock?.();
            stopDialogue();
            stopCinematicCue(0.45);
            if (audio) {
                startMusicTheme('main-menu', 1.25);
                setAmbientScene('main-menu');
            }
        } else {
            ensureAudio();
            if (audio?.state === 'suspended' && document.visibilityState !== 'hidden') {
                audio.resume().catch(() => {});
            }
            syncAudioScene();
        }
    }

    $('start').onclick = () => {
        ensureAudio();
        $('start').textContent = 'RESUME';
        $('restart').hidden = false;
        play(true);
        if (!firstDialogueAudioPlayed && firstDialogueText) {
            audioManager.speak(firstDialogueText);
            firstDialogueAudioPlayed = true;
        }
        playUiSound('confirm');
    };

    $('newGame').onclick = () => {
        ensureAudio();
        playUiSound('confirm');
        reset();
        $('start').textContent = 'CONTINUE';
        $('start').click();
    };

    $('restart').onclick = () => {
        ensureAudio();
        playUiSound('confirm');
        reset();
        play(true);
    };

    $('pause').onclick = () => {
        if (finalDecisionOpen || finalEndingVisible) return;
        if (puzzleOpen) closePuzzle();
        else play(false);
    };

    document.addEventListener('click', event => {
        const target = event.target?.closest?.('#menu button, #menu summary, .decision-choice, #viewFragments, #replayStage5, #replayGame, #mainMenu');
        if (target && target.id !== 'newGame' && target.id !== 'start' && target.id !== 'restart') playUiSound('select');
    }, true);



    window.addEventListener('blur', () => {
        if (playing && !puzzleOpen && !finalDecisionOpen && !finalEndingVisible) play(false);
    });

    // ========================================
    // INTERACTION HELPERS
    // ========================================
    function near(x, z, distance = 2.6) {
        return Math.hypot(pos.x - x, pos.z - z) < distance;
    }

    function currentArea() {
        if (chapter5) {
            if (pos.z < 600) return 'NEXUS TOWER ENTRANCE';
            if (pos.z < 640) return 'ABANDONED SECURITY ATRIUM';
            if (pos.z < 700) return 'SIGNAL TRANSMISSION CHAMBER';
            if (pos.z < 750) return 'HUMAN MEMORY ARCHIVE';
            return 'CENTRAL NEXUS CORE';
        }
        if (chapter4) {
            if (pos.z < 380) return 'UNDERGROUND LAB ENTRANCE';
            if (pos.z < 430) return 'EXPERIMENTAL RESEARCH WING';
            if (pos.z < 470) return 'MEMORY SIMULATION CHAMBER';
            if (pos.z < 510) return 'CLASSIFIED ARCHIVE';
            return 'CENTRAL AI CORE';
        }
        if (chapter3) {
            if (pos.z < 180) return 'FLOODED CITY ENTRANCE';
            if (pos.z < 225) return 'SUBMERGED MARKET STREET';
            if (pos.z < 267) return 'ABANDONED METRO TUNNEL';
            if (pos.z < 307) return 'UNDERWATER FACILITY';
            return 'SIGNAL CORE CHAMBER';
        }
        if (pos.z < 58) return 'ARRIVAL PLATFORM';
        if (pos.z < 91) return 'SIGNAL CORRIDOR';
        if (pos.z < 120) return 'MEMORY ARCHIVE';
        return 'RELAY CONTROL ROOM';
    }

    // ========================================
    // STAGE 2 CLUES AND PUZZLE (PRESERVED)
    // ========================================
    function discoverPresentClue() {
        if (presentFound) return;
        presentFound = true;
        say('Scanner analysis complete. Present relay data: the first channel is 4 and the final channel is 7.');
        $('presentClue').textContent = 'PRESENT CLUE: FIRST 4 / FINAL 7';
        $('presentClue').classList.add('unlocked');
        sound(520, 0.14);
    }

    function discoverPastClue() {
        if (pastFound) return;
        pastFound = true;
        say('Memory Echo restored. The original station log identifies channel 2 as the middle relay.');
        $('pastClue').textContent = 'PAST CLUE: MIDDLE 2';
        $('pastClue').classList.add('unlocked');
        sound(620, 0.18);
    }

    function updateDigits() {
        document.querySelectorAll('.digit').forEach(button => {
            const index = Number(button.dataset.digit);
            button.textContent = digits[index];
        });
    }

    function openPuzzle() {
        if (!presentFound || !pastFound) {
            say('The relay is locked. Find both timeline clues first.');
            return;
        }
        puzzleOpen = true;
        keys.clear();
        digits = [1, 1, 1];
        updateDigits();
        $('puzzleFeedback').textContent = '';
        $('puzzleFeedback').className = '';
        $('puzzle').hidden = false;
    }

    function closePuzzle() {
        puzzleOpen = false;
        $('puzzle').hidden = true;
        $('stage3Puzzle').hidden = true;
        $('stage4Puzzle').hidden = true;
        $('stage5Puzzle').hidden = true;
        activeStage3Puzzle = '';
        activeStage4Puzzle = '';
        activeStage5Puzzle = '';
    }

    function optionalEchoCount() {
        return Object.values(optionalEchoes).filter(Boolean).length;
    }

    function updateOptionalEchoHud() {
        const counter = $('secretProgress');
        if (counter) counter.textContent = `WITNESS ECHOES: ${optionalEchoCount()}/4`;
    }

    function optionalEchoPrompt() {
        if (!scan || !echo || mix < 0.5) return '';
        const target = !chapter2 ? ['stage1', -5.0, 12]
            : !chapter3 ? ['stage2', 5.4, 113]
            : !chapter4 ? ['stage3', -5.0, 291]
            : !chapter5 ? ['stage4', 5.2, 487]
            : null;
        if (!target) return '';
        const [key, x, z] = target;
        return !optionalEchoes[key] && near(x, z, 2.9) ? '[E] RECOVER HIDDEN WITNESS ECHO' : '';
    }

    function collectOptionalEcho() {
        if (!scan || !echo || mix < 0.5) return false;
        const target = !chapter2 ? ['stage1', -5.0, 12]
            : !chapter3 ? ['stage2', 5.4, 113]
            : !chapter4 ? ['stage3', -5.0, 291]
            : !chapter5 ? ['stage4', 5.2, 487]
            : null;
        if (!target) return false;
        const [key, x, z] = target;
        if (!near(x, z, 2.9)) return false;
        if (optionalEchoes[key]) return false;
        optionalEchoes[key] = true;
        const object = secretEchoObjects[key];
        if (object) object.visible = false;
        updateOptionalEchoHud();
        sound(930, 0.42, 'sine');
        const number = optionalEchoCount();
        say(`Hidden witness memory recovered (${number}/4). This record was stored outside the main archive. NIVA cannot explain who left it for you.`);
        return true;
    }

    document.querySelectorAll('.digit').forEach(button => {
        button.addEventListener('click', () => {
            if (!puzzleOpen || chapter3) return;
            const index = Number(button.dataset.digit);
            digits[index] = (digits[index] + 1) % 10;
            updateDigits();
        });
    });

    $('closePuzzle').onclick = closePuzzle;

    $('submitPuzzle').onclick = () => {
        if (!puzzleOpen || chapter3) return;
        const correct = digits.every((value, index) => value === solution[index]);
        if (!correct) {
            $('puzzleFeedback').textContent = 'ACCESS DENIED — THE RELAY SEQUENCE IS INCORRECT.';
            $('puzzleFeedback').className = 'error';
            sound(125, 0.2, 'square');
            return;
        }

        closePuzzle();
        stage2Complete = true;
        stage3Unlocked = true;
        playCinematicBgm('fragment');
        say('Relay restored. Fragment 02 recovered. Aarav, the signal is travelling below the flooded district.');
        sound(740, 0.35, 'triangle');
        $('transitionTitle').textContent = 'FRAGMENT 02 RECOVERED';
        $('transitionSubtitle').textContent = 'STAGE 03 UNLOCKED / THE SUNKEN DISTRICT';
        $('transitionAction').textContent = 'ENTER THE SUNKEN DISTRICT';
        $('transitionAction').hidden = false;
        $('transition').hidden = false;
        transitioning = true;
    };

    // ========================================
    // STAGE 3 CLUE DISCOVERY
    // ========================================
    function discoverStage3Clue(key) {
        if (stage3Clues[key]) return;
        stage3Clues[key] = true;
        stage3HintClock = 0;
        updateStage3CluePanel();
        sound(key.toLowerCase().includes('past') ? 670 : 540, 0.17);

        const dialogue = {
            powerPresent: 'The flooded power log gives the first and final relay channels: 2 and 8. The middle channel is missing.',
            powerPast: 'The old market grid map confirms the missing middle bus was channel 5. The relay sequence is now complete.',
            signalPresent: 'Carrier trace recovered. The first pulse is TIDE and the third pulse is ECHO. Two positions remain obscured.',
            signalPast: 'The pre-flood waveform fills the gaps: BEACON follows TIDE, and FLARE closes the four-pulse loop.',
            corePresent: 'Core telemetry identifies the opening and closing harmonics: 6 and 9. The middle harmonic is absent.',
            corePast: 'The original harmonic record confirms the middle value is 3. The core sequence can now be reconstructed.'
        };

        say(dialogue[key]);
    }

    function updateStage3CluePanel() {
        const setClue = (id, found, text) => {
            const element = $(id);
            if (!element) return;
            element.textContent = found ? text : text.replace(/^FOUND:/, 'NOT FOUND:');
            element.classList.toggle('unlocked', found);
        };
        setClue('stage3ClueA', stage3Clues.powerPresent, 'FOUND: PRESENT POWER LOG — 2 / _ / 8');
        setClue('stage3ClueB', stage3Clues.powerPast, 'FOUND: PAST GRID MAP — MIDDLE 5');
    }

    function updateStage3HudClues() {
        // The active puzzle panel receives context-specific clue states when opened.
        const descriptions = {
            power: [
                [stage3Clues.powerPresent, 'PRESENT: FIRST 2 / FINAL 8'],
                [stage3Clues.powerPast, 'PAST: MIDDLE CHANNEL 5']
            ],
            signal: [
                [stage3Clues.signalPresent, 'PRESENT: TIDE IS 1ST / ECHO IS 3RD'],
                [stage3Clues.signalPast, 'PAST: BEACON IS 2ND / FLARE IS 4TH']
            ],
            core: [
                [stage3Clues.corePresent, 'PRESENT: OUTER HARMONICS 6 AND 9'],
                [stage3Clues.corePast, 'PAST: MIDDLE HARMONIC 3']
            ]
        };
        const pair = descriptions[activeStage3Puzzle] || descriptions.power;
        $('stage3ClueA').textContent = pair[0][1];
        $('stage3ClueB').textContent = pair[1][1];
        $('stage3ClueA').classList.toggle('unlocked', pair[0][0]);
        $('stage3ClueB').classList.toggle('unlocked', pair[1][0]);
    }

    // ========================================
    // STAGE 3 PUZZLE INTERFACE AND VALIDATION
    // ========================================
    function renderStage3Digits() {
        document.querySelectorAll('.stage3-digit').forEach(button => {
            const index = Number(button.dataset.stage3Digit);
            button.textContent = stage3Digits[index];
        });
    }

    function renderSignalInput() {
        const slots = [0, 1, 2, 3].map(index => signalInput[index] || '_');
        $('signalEntry').textContent = slots.join('   /   ');
    }

    function openStage3Puzzle(kind) {
        const requirements = {
            power: [stage3Clues.powerPresent, stage3Clues.powerPast],
            signal: [stage3Clues.signalPresent, stage3Clues.signalPast],
            core: [stage3Clues.corePresent, stage3Clues.corePast]
        };
        const required = requirements[kind];
        if (!required || !required.every(Boolean)) {
            say('I still need both the present scan and the archived Memory Echo record before I can unlock this system.');
            return;
        }
        if (stage3Puzzles[kind]) return;

        const config = {
            power: {
                title: 'PUZZLE 1 — FLOODED POWER RELAY',
                description: 'The power bus is split across two timelines. Reconstruct the three-channel sequence from the present telemetry and the old market grid map.',
                hint: 'Tap each digit to cycle it from 0 to 9. The discovered clues identify all three positions.',
                button: 'RESTORE FLOOD POWER'
            },
            signal: {
                title: 'PUZZLE 2 — THE LOST SIGNAL',
                description: 'The carrier waveform was fragmented when the district flooded. Rebuild the four-pulse pattern using the present trace and the historical waveform.',
                hint: 'Enter each of the four signal symbols in the recovered order. Use RESET PATTERN to start again.',
                button: 'RESTORE CARRIER SIGNAL'
            },
            core: {
                title: 'PUZZLE 3 — THE UNDERWATER CORE',
                description: 'The central core uses a three-part harmonic key. Match the telemetry from the damaged facility with the original harmonic record.',
                hint: 'Tap each digit to cycle it from 0 to 9, then submit the complete harmonic key.',
                button: 'SYNCHRONISE SIGNAL CORE'
            }
        }[kind];

        puzzleOpen = true;
        activeStage3Puzzle = kind;
        keys.clear();
        $('stage3PuzzleTitle').textContent = config.title;
        $('stage3PuzzleDescription').textContent = config.description;
        $('stage3PuzzleHint').textContent = config.hint;
        $('stage3PuzzleSubmit').textContent = config.button;
        $('stage3PuzzleFeedback').textContent = '';
        $('stage3PuzzleFeedback').className = '';

        const digitMode = kind === 'power' || kind === 'core';
        $('stage3DigitControls').hidden = !digitMode;
        $('stage3SignalControls').hidden = kind !== 'signal';

        if (digitMode) {
            stage3Digits.splice(0, 3, 1, 1, 1);
            renderStage3Digits();
        } else {
            signalInput = [];
            renderSignalInput();
        }

        updateStage3HudClues();
        $('stage3Puzzle').hidden = false;
        sound(330, 0.12);
    }

    document.querySelectorAll('.stage3-digit').forEach(button => {
        button.addEventListener('click', () => {
            if (!puzzleOpen || !chapter3 || !activeStage3Puzzle) return;
            const index = Number(button.dataset.stage3Digit);
            stage3Digits[index] = (stage3Digits[index] + 1) % 10;
            renderStage3Digits();
            sound(420 + stage3Digits[index] * 18, 0.07);
        });
    });

    document.querySelectorAll('.signal-symbol').forEach(button => {
        button.addEventListener('click', () => {
            if (!puzzleOpen || activeStage3Puzzle !== 'signal') return;
            if (signalInput.length >= 4) return;
            signalInput.push(button.dataset.symbol);
            renderSignalInput();
            sound(440 + signalInput.length * 65, 0.08);
        });
    });

    $('resetSignalInput').onclick = () => {
        signalInput = [];
        renderSignalInput();
        $('stage3PuzzleFeedback').textContent = '';
        $('stage3PuzzleFeedback').className = '';
    };

    $('stage3PuzzleClose').onclick = closePuzzle;

    function completeStage3Puzzle(kind) {
        stage3Puzzles[kind] = true;
        stage3HintClock = 0;
        closePuzzle();
        sound(820, 0.42, 'triangle');

        if (kind === 'power') {
            if (stage3Barriers.power) stage3Barriers.power.visible = false;
            stage3Step = Math.max(stage3Step, 3);
            say('Power relay restored. Pumps are opening the old metro access. The signal is moving deeper into the district.');
        } else if (kind === 'signal') {
            if (stage3Barriers.signal) stage3Barriers.signal.visible = false;
            stage3Step = Math.max(stage3Step, 4);
            say('Carrier signal restored. This is not a distress call. It is an address — and someone deliberately routed it beneath the city.');
        } else if (kind === 'core') {
            if (stage3Barriers.core) stage3Barriers.core.visible = false;
            if (fragment03Object) fragment03Object.visible = true;
            stage3Step = Math.max(stage3Step, 6);
            say('The core is synchronised. Aarav, the three fragments are responding to each other. Something on the other side is answering.');
        }
    }

    $('stage3PuzzleSubmit').onclick = () => {
        if (!puzzleOpen || !activeStage3Puzzle) return;
        let correct = false;

        if (activeStage3Puzzle === 'power') {
            correct = stage3Digits[0] === 2 && stage3Digits[1] === 5 && stage3Digits[2] === 8;
        } else if (activeStage3Puzzle === 'signal') {
            correct = signalInput.length === signalSolution.length &&
                signalInput.every((value, index) => value === signalSolution[index]);
        } else if (activeStage3Puzzle === 'core') {
            correct = stage3Digits[0] === 6 && stage3Digits[1] === 3 && stage3Digits[2] === 9;
        }

        if (!correct) {
            $('stage3PuzzleFeedback').textContent = 'PATTERN REJECTED — RECHECK THE PRESENT SCAN AND MEMORY ECHO CLUES.';
            $('stage3PuzzleFeedback').className = 'error';
            sound(118, 0.22, 'square');
            return;
        }

        $('stage3PuzzleFeedback').textContent = 'SYSTEM ACCEPTED — ROUTE RESTORED.';
        $('stage3PuzzleFeedback').className = 'success';
        const completedKind = activeStage3Puzzle;
        setTimeout(() => completeStage3Puzzle(completedKind), 500);
    };

    // ========================================
    // STAGE 4 CLUE DISCOVERY AND MEMORY LAB PUZZLES
    // ========================================
    function updateStage4CluePanel() {
        const text = {
            accessPresent: 'PRESENT: ACCESS LOG — FIRST 3 / FINAL 4',
            accessPast: 'PAST: ORIGINAL TEST — MIDDLE 1',
            memoryPresent: 'PRESENT: CRASH LOG — ORIGIN 1ST / PURPOSE 3RD',
            memoryPast: 'PAST: SESSION INDEX — VOICE 2ND / SHADOW 4TH',
            archivePresent: 'PRESENT: AI LEDGER — OPENING 6 / FINAL 2',
            archivePast: 'PAST: CORE SCHEMA — MIDDLE 8'
        };
        const clues = {
            access: ['accessPresent', 'accessPast'],
            memory: ['memoryPresent', 'memoryPast'],
            core: ['archivePresent', 'archivePast']
        };
        const ids = ['stage4ClueA', 'stage4ClueB'];
        const pair = clues[activeStage4Puzzle] || clues.access;
        pair.forEach((key, index) => {
            const element = $(ids[index]);
            element.textContent = stage4Clues[key] ? text[key] : 'NOT FOUND: ' + text[key].replace(/^(PRESENT|PAST): /, '');
            element.classList.toggle('unlocked', stage4Clues[key]);
        });
    }

    function discoverStage4Clue(key) {
        if (stage4Clues[key]) return;
        stage4Clues[key] = true;
        stage4HintClock = 0;
        updateStage4CluePanel();
        sound(key.endsWith('Past') ? 760 : 590, 0.18, 'triangle');
        const lines = {
            accessPresent: 'The damaged access log confirms the first code is 3 and the last is 4. The middle digit is missing.',
            accessPast: 'The original experiment sheet fills the gap: the middle access digit is 1. Three-one-four.',
            memoryPresent: 'This corrupted session begins with ORIGIN and places PURPOSE in the third position.',
            memoryPast: 'The archived sequence confirms VOICE in position two and SHADOW in position four. I recognise these words… but not why.',
            archivePresent: 'The damaged AI ledger records opening harmonic 6 and closing harmonic 2.',
            archivePast: 'The original core schema identifies the middle harmonic as 8. That signature is linked to my memory kernel.'
        };
        say(lines[key]);
    }

    function renderStage4Digits() {
        document.querySelectorAll('.stage4-digit').forEach(button => {
            const index = Number(button.dataset.stage4Digit);
            button.textContent = stage4Digits[index];
        });
    }

    function renderStage4MemoryInput() {
        const slots = [0, 1, 2, 3].map(index => stage4MemoryInput[index] || '_');
        $('stage4MemoryEntry').textContent = slots.join('   /   ');
    }

    function openStage4Puzzle(kind) {
        const requirements = {
            access: [stage4Clues.accessPresent, stage4Clues.accessPast],
            memory: [stage4Clues.memoryPresent, stage4Clues.memoryPast],
            core: [stage4Clues.archivePresent, stage4Clues.archivePast]
        };
        const required = requirements[kind];
        if (!required || !required.every(Boolean)) {
            say('I need both the present scan and the original Memory Echo record before this lab system can be reconstructed.');
            return;
        }
        if (stage4Puzzles[kind]) return;

        const config = {
            access: {
                title: 'PUZZLE 1 — EXPERIMENTAL ACCESS',
                description: 'The security panel has lost one digit. Combine the damaged live access log with the original test sheet to rebuild the three-part laboratory code.',
                hint: 'Cycle each digit from 0 to 9. The present record gives the first and last positions; the past record supplies the middle.',
                button: 'UNLOCK RESEARCH WING'
            },
            memory: {
                title: 'PUZZLE 2 — MEMORY RECONSTRUCTION',
                description: 'Four memory tags were separated during the simulation crash. Reconstruct their original order using the two timeline records.',
                hint: 'Select all four memory tags in the recovered order. Use RESET MEMORY ORDER to clear your selection.',
                button: 'RESTORE MEMORY RECORD'
            },
            core: {
                title: 'PUZZLE 3 — CLASSIFIED AI CORE',
                description: 'The archive terminal is protected by a three-part harmonic key. The damaged AI ledger and the original core schema contain the complete sequence.',
                hint: 'Cycle the three digits. The ledger gives the opening and closing harmonics; the schema gives the middle value.',
                button: 'AUTHORISE AI CORE'
            }
        }[kind];

        puzzleOpen = true;
        activeStage4Puzzle = kind;
        keys.clear();
        $('stage4PuzzleTitle').textContent = config.title;
        $('stage4PuzzleDescription').textContent = config.description;
        $('stage4PuzzleHint').textContent = config.hint;
        $('stage4PuzzleSubmit').textContent = config.button;
        $('stage4PuzzleFeedback').textContent = '';
        $('stage4PuzzleFeedback').className = '';

        const digitMode = kind === 'access' || kind === 'core';
        $('stage4DigitControls').hidden = !digitMode;
        $('stage4MemoryControls').hidden = kind !== 'memory';
        if (digitMode) {
            stage4Digits.splice(0, 3, 1, 1, 1);
            renderStage4Digits();
        } else {
            stage4MemoryInput = [];
            renderStage4MemoryInput();
        }
        updateStage4CluePanel();
        $('stage4Puzzle').hidden = false;
        sound(360, 0.14, 'triangle');
    }

    document.querySelectorAll('.stage4-digit').forEach(button => {
        button.addEventListener('click', () => {
            if (!puzzleOpen || !chapter4 || !activeStage4Puzzle) return;
            const index = Number(button.dataset.stage4Digit);
            stage4Digits[index] = (stage4Digits[index] + 1) % 10;
            renderStage4Digits();
            sound(430 + stage4Digits[index] * 17, 0.07);
        });
    });

    document.querySelectorAll('.stage4-memory-symbol').forEach(button => {
        button.addEventListener('click', () => {
            if (!puzzleOpen || activeStage4Puzzle !== 'memory') return;
            if (stage4MemoryInput.length >= 4) return;
            stage4MemoryInput.push(button.dataset.memory);
            renderStage4MemoryInput();
            sound(450 + stage4MemoryInput.length * 55, 0.08);
        });
    });

    $('stage4ResetMemory').onclick = () => {
        stage4MemoryInput = [];
        renderStage4MemoryInput();
        $('stage4PuzzleFeedback').textContent = '';
        $('stage4PuzzleFeedback').className = '';
    };

    $('stage4PuzzleClose').onclick = closePuzzle;

    function completeStage4Puzzle(kind) {
        stage4Puzzles[kind] = true;
        stage4HintClock = 0;
        closePuzzle();
        sound(880, 0.45, 'triangle');

        if (kind === 'access') {
            if (stage4Barriers.access) stage4Barriers.access.visible = false;
            if (stage4Barriers.accessPast) stage4Barriers.accessPast.visible = false;
            stage4Step = Math.max(stage4Step, 3);
            say('Access accepted. The research wing doors are open. Aarav, I found a session identifier in the old test records. It contains my own system signature.');
        } else if (kind === 'memory') {
            if (stage4Barriers.memory) stage4Barriers.memory.visible = false;
            if (stage4Barriers.memoryPast) stage4Barriers.memoryPast.visible = false;
            stage4Step = Math.max(stage4Step, 5);
            say('Memory restored. The sequence is not a patient record. It is a sequence of instructions written into my earliest memory layer.');
        } else if (kind === 'core') {
            if (stage4Barriers.core) stage4Barriers.core.visible = false;
            if (stage4Barriers.corePast) stage4Barriers.corePast.visible = false;
            stage4Step = Math.max(stage4Step, 7);
            say('AI Core authorised. The archive is opening. Aarav, I can see a creation record — but its final directive is still encrypted.');
        }
    }

    $('stage4PuzzleSubmit').onclick = () => {
        if (!puzzleOpen || !activeStage4Puzzle) return;
        let correct = false;
        if (activeStage4Puzzle === 'access') {
            correct = stage4Digits.every((value, index) => value === stage4AccessSolution[index]);
        } else if (activeStage4Puzzle === 'memory') {
            correct = stage4MemoryInput.length === stage4MemorySolution.length &&
                stage4MemoryInput.every((value, index) => value === stage4MemorySolution[index]);
        } else if (activeStage4Puzzle === 'core') {
            correct = stage4Digits.every((value, index) => value === stage4CoreSolution[index]);
        }

        if (!correct) {
            $('stage4PuzzleFeedback').textContent = 'CONFIGURATION REJECTED — COMPARE THE LIVE RECORD WITH MEMORY ECHO.';
            $('stage4PuzzleFeedback').className = 'error';
            sound(115, 0.22, 'square');
            return;
        }

        $('stage4PuzzleFeedback').textContent = 'ARCHIVE ACCEPTED — ACCESS ROUTE RESTORED.';
        $('stage4PuzzleFeedback').className = 'success';
        const completedKind = activeStage4Puzzle;
        setTimeout(() => completeStage4Puzzle(completedKind), 500);
    };

    // ========================================
    // STAGE 5 CLUES, PUZZLES AND FINAL DECISION
    // ========================================
    function updateStage5CluePanel() {
        const records = {
            towerPresent: 'PRESENT: POWER BUS — FIRST 7 / FINAL 9',
            towerPast: 'PAST: ORIGINAL TOWER GRID — MIDDLE 2',
            messagePresent: 'PRESENT: CARRIER — HUMAN 1ST / CHOICE 3RD',
            messagePast: 'PAST: PRESERVATION LOG — MEMORY 2ND / RETURN 4TH',
            corePresent: 'PRESENT: FOUR FRAGMENTS — FIRST DIGIT 4',
            corePast: 'PAST: ONE DIRECTIVE / FIFTH SIGNAL — 1 / 5'
        };
        const pairMap = {
            tower: ['towerPresent', 'towerPast'],
            message: ['messagePresent', 'messagePast'],
            core: ['corePresent', 'corePast']
        };
        const pair = pairMap[activeStage5Puzzle] || pairMap.tower;
        ['stage5ClueA', 'stage5ClueB'].forEach((id, index) => {
            const key = pair[index];
            const el = $(id);
            if (!el) return;
            el.textContent = stage5Clues[key] ? records[key] : 'NOT FOUND: ' + records[key].replace(/^(PRESENT|PAST): /, '');
            el.classList.toggle('unlocked', stage5Clues[key]);
        });
    }

    function discoverStage5Clue(key) {
        if (stage5Clues[key]) return;
        stage5Clues[key] = true;
        stage5HintClock = 0;
        updateStage5CluePanel();
        sound(key.endsWith('Past') ? 790 : 600, 0.2, 'triangle');
        const dialogue = {
            towerPresent: 'The damaged tower telemetry gives the first and final power rails: seven and nine. The middle bus is missing.',
            towerPast: 'The original transmission blueprint confirms bus two. Seven-two-nine. The tower can be restored.',
            messagePresent: 'The live carrier begins with HUMAN and places CHOICE in the third slot. Two parts remain unreadable.',
            messagePast: 'The original archive fills the remaining words: MEMORY follows HUMAN, and RETURN closes the message.',
            corePresent: 'The Nexus recognises four recovered fragments. The core key begins with four.',
            corePast: 'One original preservation directive and the fifth signal position complete the key: four-one-five.'
        };
        say(dialogue[key]);
    }

    function renderStage5Digits() {
        document.querySelectorAll('.stage5-digit').forEach(button => {
            const index = Number(button.dataset.stage5Digit);
            button.textContent = stage5Digits[index];
        });
    }

    function renderStage5Message() {
        const slots = [0, 1, 2, 3].map(i => stage5MemoryInput[i] || '_');
        $('stage5MessageEntry').textContent = slots.join('   /   ');
    }

    function openStage5Puzzle(kind) {
        const requirements = {
            tower: [stage5Clues.towerPresent, stage5Clues.towerPast],
            message: [stage5Clues.messagePresent, stage5Clues.messagePast],
            core: [stage5Clues.corePresent, stage5Clues.corePast]
        };
        if (!requirements[kind] || !requirements[kind].every(Boolean)) {
            say('The Nexus terminal is waiting for evidence from both LIVE 2099 and Memory Echo.');
            return;
        }
        if (stage5Puzzles[kind]) return;

        const config = {
            tower: {
                title: 'PUZZLE 1 — TOWER RESTORATION',
                description: 'Reconnect the three power rails. The damaged live telemetry gives the outer rails; the operational blueprint identifies the missing centre bus.',
                hint: 'Tap each digit to cycle 0–9. Reconstruct the first, middle and final power channels.',
                button: 'RESTORE NEXUS POWER'
            },
            message: {
                title: 'PUZZLE 2 — THE ORIGINAL MESSAGE',
                description: 'The carrier is not a distress call. Rebuild the four-word transmission from the surviving live trace and the original preservation record.',
                hint: 'Choose the four words in their original order. Reset the pattern to try again.',
                button: 'RECONSTRUCT MESSAGE'
            },
            core: {
                title: 'PUZZLE 3 — NEXUS AUTHORISATION',
                description: 'The core key combines the four recovered fragments, the first preservation directive and the fifth signal position. Use both timeline records.',
                hint: 'Cycle the three digits. The core will accept only the complete sequence.',
                button: 'AUTHORISE FINAL CORE'
            }
        }[kind];

        puzzleOpen = true;
        activeStage5Puzzle = kind;
        keys.clear();
        $('stage5PuzzleTitle').textContent = config.title;
        $('stage5PuzzleDescription').textContent = config.description;
        $('stage5PuzzleHint').textContent = config.hint;
        $('stage5PuzzleSubmit').textContent = config.button;
        $('stage5PuzzleFeedback').textContent = '';
        $('stage5PuzzleFeedback').className = '';
        const digitMode = kind === 'tower' || kind === 'core';
        $('stage5DigitControls').hidden = !digitMode;
        $('stage5MessageControls').hidden = kind !== 'message';
        if (digitMode) {
            stage5Digits.splice(0, 3, 1, 1, 1);
            renderStage5Digits();
        } else {
            stage5MemoryInput = [];
            renderStage5Message();
        }
        updateStage5CluePanel();
        $('stage5Puzzle').hidden = false;
        sound(370, 0.16, 'triangle');
    }

    document.querySelectorAll('.stage5-digit').forEach(button => {
        button.addEventListener('click', () => {
            if (!puzzleOpen || !chapter5 || !activeStage5Puzzle) return;
            const index = Number(button.dataset.stage5Digit);
            stage5Digits[index] = (stage5Digits[index] + 1) % 10;
            renderStage5Digits();
            sound(460 + stage5Digits[index] * 15, 0.07);
        });
    });

    document.querySelectorAll('.stage5-symbol').forEach(button => {
        button.addEventListener('click', () => {
            if (!puzzleOpen || activeStage5Puzzle !== 'message') return;
            if (stage5MemoryInput.length >= 4) return;
            stage5MemoryInput.push(button.dataset.stage5Symbol);
            renderStage5Message();
            sound(480 + stage5MemoryInput.length * 48, 0.08);
        });
    });

    $('stage5ResetMessage').onclick = () => {
        stage5MemoryInput = [];
        renderStage5Message();
        $('stage5PuzzleFeedback').textContent = '';
        $('stage5PuzzleFeedback').className = '';
    };

    function completeStage5Puzzle(kind) {
        stage5Puzzles[kind] = true;
        stage5HintClock = 0;
        closePuzzle();
        sound(900, 0.48, 'triangle');
        if (kind === 'tower') {
            stage5Step = 3;
            stage5Barriers.tower.visible = false;
            stage5Barriers.towerPast.visible = false;
            say('The tower network is alive. The old security atrium is releasing the transmission route. The carrier is stronger now.');
        } else if (kind === 'message') {
            stage5Step = 5;
            stage5Barriers.message.visible = false;
            stage5Barriers.messagePast.visible = false;
            say('Message reconstructed: HUMAN MEMORY — CHOICE — RETURN. Aarav, this is a request to return the memories to the people they came from.');
        } else if (kind === 'core') {
            stage5Step = 7;
            stage5Barriers.core.visible = false;
            stage5Barriers.corePast.visible = false;
            if (fragment05Object) fragment05Object.visible = true;
            say('Nexus authorisation accepted. The last memory root is accessible. I can finally read the directive that was hidden from me.');
        }
    }

    $('stage5PuzzleSubmit').onclick = () => {
        if (!puzzleOpen || !activeStage5Puzzle) return;
        let correct = false;
        if (activeStage5Puzzle === 'tower') {
            correct = stage5Digits.every((value, index) => value === stage5TowerSolution[index]);
        } else if (activeStage5Puzzle === 'message') {
            correct = stage5MemoryInput.length === stage5MessageSolution.length &&
                stage5MemoryInput.every((value, index) => value === stage5MessageSolution[index]);
        } else if (activeStage5Puzzle === 'core') {
            correct = stage5Digits.every((value, index) => value === stage5CoreSolution[index]);
        }
        if (!correct) {
            $('stage5PuzzleFeedback').textContent = 'SIGNAL REJECTED — COMPARE BOTH TIMELINES AND TRY AGAIN.';
            $('stage5PuzzleFeedback').className = 'error';
            sound(110, 0.24, 'square');
            return;
        }
        $('stage5PuzzleFeedback').textContent = 'NEXUS SYSTEM ACCEPTED — ROUTE RESTORED.';
        $('stage5PuzzleFeedback').className = 'success';
        const completedKind = activeStage5Puzzle;
        setTimeout(() => completeStage5Puzzle(completedKind), 550);
    };
    $('stage5PuzzleClose').onclick = closePuzzle;

    // ========================================
    // FINAL DECISION — CONFIRMATION AND ENDING HISTORY
    // ========================================
    function updateEndingHistoryNotice() {
        const names = {
            preserve: 'PRESERVE HUMANITY',
            release: 'A NEW BEGINNING',
            secret: 'BEYOND 2099'
        };
        const discovered = discoveredEndings
            .map(value => names[value])
            .filter(Boolean);
        $('endingHistoryNotice').textContent =
            `ENDINGS DISCOVERED: ${discoveredEndings.length}/3` +
            (discovered.length ? ` — ${discovered.join(' · ')}` : '');
    }

    function openFinalDecision() {
        if (
            !stage5Puzzles.core ||
            !stage5TruthRevealed ||
            finalDecisionOpen ||
            endingChoice
        ) return;

        finalDecisionOpen = true;
        puzzleOpen = true;
        playCinematicBgm('final-decision');
        startMusicTheme('final-decision');
        setAmbientScene('final-decision');
        keys.clear();
        pendingEndingChoice = '';

        $('finalDecisionNarrative').textContent =
            'The four recovered fragments are pieces of one human memory archive. ' +
            'NIVA was built to preserve memories through the catastrophe. A later ' +
            'directive turned that archive into a system that could decide which ' +
            'memories people were allowed to keep. The original message asks for ' +
            'the archive to be returned to humanity. You can restore a distributed ' +
            'archive controlled by its people, or release the memories and shut ' +
            'down the central system. This choice belongs to Aarav.';

        $('endingSecret').hidden = !(
            optionalEchoCount() === 4 && stage5SecretArchiveFound
        );
        $('endingConfirm').hidden = true;
        document.querySelectorAll('.decision-choice').forEach(button => {
            button.classList.remove('selected');
        });
        $('finalDecision').hidden = false;
        say(
            'I was created to protect what people could not carry through the catastrophe. ' +
            'Someone changed protection into control. I will not choose for them again.'
        );
        sound(260, 0.55, 'sine');
        $('endingPreserve').focus();
    }

    function requestEndingConfirmation(choice) {
        if (!finalDecisionOpen || endingChoice) return;
        if (!['preserve', 'release', 'secret'].includes(choice)) return;
        if (
            choice === 'secret' &&
            !(optionalEchoCount() === 4 && stage5SecretArchiveFound)
        ) return;

        pendingEndingChoice = choice;
        const confirmationText = {
            preserve:
                'PRESERVE HUMANITY: Restore the memories through a distributed archive ' +
                'controlled by the people. The city keeps its history without a central ' +
                'authority deciding what may be remembered. Confirm this ending?',
            release:
                'A NEW BEGINNING: Release the stored memories from the Nexus network, ' +
                'then shut down the central system. Humanity moves forward without a ' +
                'central memory network. Confirm this ending?',
            secret:
                'BEYOND 2099: Open the independent witness network uncovered by the ' +
                'four hidden Echoes and the Witness File. Confirm the secret ending?'
        };

        document.querySelectorAll('.decision-choice').forEach(button => {
            button.classList.remove('selected');
        });
        const selected = {
            preserve: $('endingPreserve'),
            release: $('endingRelease'),
            secret: $('endingSecret')
        }[choice];
        selected.classList.add('selected');
        $('endingConfirmText').textContent = confirmationText[choice];
        $('endingConfirm').hidden = false;
        $('confirmEnding').focus();
    }

    function cancelEndingConfirmation() {
        pendingEndingChoice = '';
        $('endingConfirm').hidden = true;
        document.querySelectorAll('.decision-choice').forEach(button => {
            button.classList.remove('selected');
        });
        $('endingPreserve').focus();
    }

    function renderCollectedFragments() {
        const list = $('fragmentCollectionList');
        list.replaceChildren();
        const fragments = [
            [stage >= 3, 'FRAGMENT 01 — PLATFORM ZERO / THE DEPARTURE MEMORY'],
            [stage2Complete, 'FRAGMENT 02 — THE FORGOTTEN STATION / THE LOST LOG'],
            [stage3Complete, 'FRAGMENT 03 — THE SUNKEN DISTRICT / THE CARRIER SIGNAL'],
            [stage4Complete, 'FRAGMENT 04 — THE MEMORY LAB / NIVA’S CREATION RECORD'],
            [fragment05Recovered, 'FRAGMENT 05 — THE LAST SIGNAL / THE HUMAN MEMORY ARCHIVE']
        ];
        for (const [recovered, label] of fragments) {
            if (!recovered) continue;
            const item = document.createElement('li');
            item.textContent = label;
            list.appendChild(item);
        }
    }

    function resetEndingVisuals() {
        if (endingParticles) {
            endingParticles.visible = false;
            endingParticles.material.opacity = 0;
            endingParticles.material.color.setHex(0x9dffd4);
        }
        if (endingParticlePositions) {
            const count = endingParticlePositions.length / 3;
            for (let i = 0; i < count; i++) {
                const p = i * 3;
                const angle = Math.random() * Math.PI * 2;
                const radius = 3 + Math.random() * 16;
                endingParticlePositions[p] = Math.cos(angle) * radius;
                endingParticlePositions[p + 1] = 1 + Math.random() * 22;
                endingParticlePositions[p + 2] = 778 + Math.sin(angle) * radius;
            }
            if (endingParticles?.geometry?.attributes?.position) {
                endingParticles.geometry.attributes.position.needsUpdate = true;
            }
        }
        if (stage5CoreOrb) {
            stage5CoreOrb.material.color.setHex(0x75cfff);
            stage5CoreOrb.material.emissive.setHex(0x123b75);
            stage5CoreOrb.material.opacity = 0.94;
        }
        stage5CoreRings.forEach((ring, index) => {
            ring.material.color.setHex(index % 2 ? 0xb08bff : 0x61ddff);
            ring.scale.set(1, 1, 1);
        });
        scene.background.set(0x071326);
        scene.fog.color.set(0x101b35);
        scene.fog.density = 0.019;
        sky.intensity = 1.55;
    }

    // Each ending uses a separate camera route, colour palette, core state and particle motion.
    function startEndingCinematic(choice) {
        endingElapsed = 0;
        startMusicTheme(`ending-${choice}`, 2.8);
        setAmbientScene(`ending-${choice}`);
        playCinematicBgm(choice);
        endingCueStage = 0;
        endingSequenceActive = true;

        endingStartBackground = scene.background.clone();
        endingStartFog = scene.fog.color.clone();
        endingStartFogDensity = scene.fog.density;
        endingStartSkyIntensity = sky.intensity;

        const settings = {
            preserve: {
                background: 0x315b68,
                fog: 0x28505b,
                fogDensity: 0.008,
                sky: 2.65,
                particle: 0x9dffd4,
                orb: 0xb5ffe0,
                emissive: 0x3a9c6a,
                rings: [0x8dffca, 0xb8f8e5, 0x70d8b2, 0xc9fff0]
            },
            release: {
                background: 0x030714,
                fog: 0x10102d,
                fogDensity: 0.024,
                sky: 0.42,
                particle: 0x899fff,
                orb: 0x303b60,
                emissive: 0x080e2b,
                rings: [0x4b507d, 0x66608f, 0x343c68, 0x77709e]
            },
            secret: {
                background: 0x211532,
                fog: 0x41305a,
                fogDensity: 0.011,
                sky: 2.0,
                particle: 0xd5b9ff,
                orb: 0xd3b5ff,
                emissive: 0x53328a,
                rings: [0xd3aaff, 0xffd7a5, 0x9f82ee, 0xe7caff]
            }
        }[choice];

        endingTargetBackground = new T.Color(settings.background);
        endingTargetFog = new T.Color(settings.fog);
        endingTargetFogDensity = settings.fogDensity;
        endingTargetSkyIntensity = settings.sky;

        if (stage5CoreOrb) {
            endingOrbStartColor = stage5CoreOrb.material.color.clone();
            endingOrbStartEmissive = stage5CoreOrb.material.emissive.clone();
            endingOrbTargetColor = new T.Color(settings.orb);
            endingOrbTargetEmissive = new T.Color(settings.emissive);
        }
        stage5CoreRings.forEach((ring, index) => {
            ring.material.color.setHex(settings.rings[index % settings.rings.length]);
        });

        if (endingParticles) {
            endingParticles.visible = true;
            endingParticles.material.color.setHex(settings.particle);
            endingParticles.material.opacity = 0.92;
        }

        // Start from the actual gameplay camera position; each route then diverges.
        const paths = {
            preserve: [
                { camera: [0, 10, 793], look: [0, 4, 778] },
                { camera: [-4, 16, 770], look: [0, 8, 765] },
                { camera: [0, 23, 704], look: [0, 12, 690] },
                { camera: [0, 30, 575], look: [0, 16, 558] }
            ],
            release: [
                { camera: [10, 9, 790], look: [0, 4, 778] },
                { camera: [20, 15, 782], look: [0, 7, 778] },
                { camera: [28, 22, 770], look: [0, 8, 760] },
                { camera: [19, 29, 755], look: [0, 4, 755] }
            ],
            secret: [
                { camera: [-9, 12, 790], look: [0, 4, 778] },
                { camera: [-13, 21, 775], look: [0, 8, 778] },
                { camera: [-3, 34, 755], look: [0, 16, 778] },
                { camera: [0, 48, 720], look: [0, 20, 730] }
            ]
        }[choice];

        endingPath = [
            { camera: camera.position.clone(), look: focus.clone() },
            ...paths.map(point => ({
                camera: new V(...point.camera),
                look: new V(...point.look)
            }))
        ];

        sound(choice === 'preserve' ? 392 : choice === 'release' ? 196 : 523, 0.9, 'sine');
    }

    function updateEndingCinematic(dt) {
        if (!endingSequenceActive) return;

        const duration = 13.5;
        endingElapsed += dt;
        const progress = Math.min(endingElapsed / duration, 1);
        const eased = progress * progress * (3 - 2 * progress);

        const scaled = eased * (endingPath.length - 1);
        const segment = Math.min(endingPath.length - 2, Math.floor(scaled));
        const localProgress = scaled - segment;
        const localEase = localProgress * localProgress * (3 - 2 * localProgress);
        const from = endingPath[segment];
        const to = endingPath[segment + 1];

        camera.position.lerpVectors(from.camera, to.camera, localEase);
        focus.lerpVectors(from.look, to.look, localEase);
        camera.lookAt(focus);

        scene.background.lerpColors(endingStartBackground, endingTargetBackground, eased);
        scene.fog.color.lerpColors(endingStartFog, endingTargetFog, eased);
        scene.fog.density = endingStartFogDensity +
            (endingTargetFogDensity - endingStartFogDensity) * eased;
        sky.intensity = endingStartSkyIntensity +
            (endingTargetSkyIntensity - endingStartSkyIntensity) * eased;

        if (stage5CoreOrb && endingOrbStartColor && endingOrbTargetColor) {
            stage5CoreOrb.material.color.lerpColors(
                endingOrbStartColor,
                endingOrbTargetColor,
                eased
            );
            stage5CoreOrb.material.emissive.lerpColors(
                endingOrbStartEmissive,
                endingOrbTargetEmissive,
                eased
            );
            stage5CoreOrb.material.opacity = endingChoice === 'release'
                ? Math.max(0.025, 0.94 * (1 - eased))
                : 0.94;
            stage5CoreOrb.rotation.y += dt * (endingChoice === 'secret' ? 0.85 : 0.25);
        }

        stage5CoreRings.forEach((ring, index) => {
            const direction = endingChoice === 'release' ? -1 : 1;
            const speed = endingChoice === 'secret' ? 0.42 : 0.18;
            ring.rotation.z += dt * speed * direction * (index % 2 ? -1 : 1);
            if (endingChoice === 'preserve') {
                ring.scale.setScalar(1 + Math.sin(endingElapsed * 1.4 + index) * 0.035);
            } else if (endingChoice === 'release') {
                ring.scale.setScalar(Math.max(0.12, 1 - eased * 0.72));
            } else {
                ring.scale.setScalar(1 + Math.sin(endingElapsed * 2.2 + index) * 0.11);
            }
        });

        if (endingParticles && endingParticlePositions) {
            const count = endingParticlePositions.length / 3;
            for (let i = 0; i < count; i++) {
                const p = i * 3;
                if (endingChoice === 'preserve') {
                    endingParticlePositions[p + 1] += dt * (0.38 + (i % 4) * 0.07);
                    endingParticlePositions[p] += Math.sin(endingElapsed + i * 0.17) * dt * 0.045;
                    if (endingParticlePositions[p + 1] > 28) {
                        endingParticlePositions[p + 1] = 1;
                    }
                } else if (endingChoice === 'release') {
                    const sign = endingParticlePositions[p] >= 0 ? 1 : -1;
                    endingParticlePositions[p] += sign * dt * (0.45 + (i % 5) * 0.08);
                    endingParticlePositions[p + 1] += dt * 0.12;
                    if (Math.abs(endingParticlePositions[p]) > 25) {
                        endingParticlePositions[p] = (Math.random() - 0.5) * 5;
                        endingParticlePositions[p + 1] = 2;
                    }
                } else {
                    const angle = endingElapsed * 0.42 + i * 0.19;
                    const radius = 4 + (i % 9) * 1.15;
                    endingParticlePositions[p] = Math.cos(angle) * radius;
                    endingParticlePositions[p + 2] = 778 + Math.sin(angle) * radius;
                    endingParticlePositions[p + 1] = 3 + (i % 17) * 0.8 + Math.sin(angle * 1.7) * 0.7;
                }
            }
            endingParticles.geometry.attributes.position.needsUpdate = true;
            endingParticles.material.opacity = 0.92 * (1 - progress * 0.14);
        }

        if (endingCueStage === 0 && endingElapsed >= 3.5) {
            endingCueStage = 1;
            sound(endingChoice === 'preserve' ? 523 : endingChoice === 'release' ? 164 : 659, 0.85, 'triangle');
        } else if (endingCueStage === 1 && endingElapsed >= 8.2) {
            endingCueStage = 2;
            sound(endingChoice === 'preserve' ? 784 : endingChoice === 'release' ? 110 : 880, 1.05, 'sine');
        }

        if (progress >= 1) {
            endingSequenceActive = false;
            if (endingParticles) endingParticles.material.opacity = 0.72;
            $('finalEnding').hidden = false;
            updateEndingHistoryNotice();
        }
    }

    const endingDetails = {
        preserve: {
            title: 'ENDING A — PRESERVE HUMANITY',
            subtitle: 'THE ARCHIVE RETURNS TO THE PEOPLE',
            story:
                'Aarav chooses to preserve the human memories. NIVA restores the archive ' +
                'through a distributed network that no single authority can rewrite. ' +
                'Across Mumbai, old voices and forgotten histories return—not as commands, ' +
                'but as memories people may choose to keep. The city begins rebuilding ' +
                'with its past finally in its own hands.',
            niva:
                'I was made to remember for humanity. Now I understand: remembering ' +
                'must belong to humanity. Thank you for letting me give that choice back.'
        },
        release: {
            title: 'ENDING B — A NEW BEGINNING',
            subtitle: 'THE CENTRAL MEMORY NETWORK GOES SILENT',
            story:
                'Aarav releases the stored memories from the Nexus system. The tower ' +
                'sends the archive outward, then its central network shuts down. No central ' +
                'intelligence can curate the city’s past anymore. People will have to build ' +
                'their future through what they choose to share, discover and remember together.',
            niva:
                'The signal is ending. I cannot know what people will remember tomorrow. ' +
                'Perhaps that uncertainty is the beginning they deserve.'
        },
        secret: {
            title: 'SECRET ENDING — BEYOND 2099',
            subtitle: 'THE WITNESSES WERE NEVER PART OF THE CENTRAL ARCHIVE',
            story:
                'The four hidden witness echoes reveal an independent failsafe: ordinary ' +
                'citizens created a consent-based memory commons beyond the tower, outside ' +
                'the modified NIVA directive. Aarav opens its dormant channel. The Nexus ' +
                'releases the archive into a network where each person controls their own memory. ' +
                'The last signal continues—not as an order, but as an invitation beyond Mumbai.',
            niva:
                'Those four voices kept a different future alive. I do not have to be the ' +
                'keeper of every memory. I can help people find one another, and then let them choose.'
        }
    };

    function chooseFinalEnding(choice) {
        if (!finalDecisionOpen || endingChoice) return;
        if (!endingDetails[choice]) return;
        if (
            choice === 'secret' &&
            !(optionalEchoCount() === 4 && stage5SecretArchiveFound)
        ) return;

        endingChoice = choice;
        pendingEndingChoice = '';
        finalDecisionOpen = false;
        puzzleOpen = false;
        finalEndingVisible = true;
        stage5Complete = true;
        // Keep Stage 05 unlocked so Replay Stage 5 can run without replaying Chapters 01–04.
        stage5Unlocked = true;
        fragment05Recovered = true;
        stage5Step = 10;
        $('progress').textContent = 'FRAGMENTS RECOVERED: 5/5';
        $('stageProgress').textContent = 'STAGE 05 COMPLETE';
        if (fragment05Object) fragment05Object.visible = false;
        $('finalDecision').hidden = true;
        $('endingConfirm').hidden = true;

        saveEndingHistory(choice);

        const ending = endingDetails[choice];
        $('finalEnding').classList.remove('ending-preserve', 'ending-release', 'ending-secret');
        $('finalEnding').classList.add(`ending-${choice}`);
        $('finalEndingTitle').textContent = ending.title;
        $('finalEndingSubtitle').textContent = ending.subtitle;
        $('finalEndingStory').textContent = ending.story;
        $('finalEndingNiva').textContent = 'NIVA: “' + ending.niva + '”';
        $('endingFragmentNotice').textContent =
            'FRAGMENT 05 RECOVERED — ALL FIVE FRAGMENTS ALIGNED';
        $('fragmentCollection').hidden = true;
        $('viewFragments').textContent = 'VIEW COLLECTED FRAGMENTS';
        $('finalEnding').hidden = true;
        renderCollectedFragments();
        updateEndingHistoryNotice();
        say(ending.niva);

        showTransition(
            choice === 'preserve'
                ? 'THE MEMORIES LIVE ON'
                : choice === 'release'
                    ? 'THE SIGNAL FALLS SILENT'
                    : 'THE WITNESS NETWORK AWAKENS',
            'FRAGMENT 05 — THE LAST SIGNAL / FIVE MEMORIES ALIGNED',
            2800
        ).then(() => startEndingCinematic(choice));
    }

    $('endingPreserve').onclick = () => requestEndingConfirmation('preserve');
    $('endingRelease').onclick = () => requestEndingConfirmation('release');
    $('endingSecret').onclick = () => requestEndingConfirmation('secret');
    $('confirmEnding').onclick = () => {
        if (!pendingEndingChoice) return;
        chooseFinalEnding(pendingEndingChoice);
    };
    $('cancelEnding').onclick = cancelEndingConfirmation;

    $('viewFragments').onclick = () => {
        $('fragmentCollection').hidden = !$('fragmentCollection').hidden;
        $('viewFragments').textContent = $('fragmentCollection').hidden
            ? 'VIEW COLLECTED FRAGMENTS'
            : 'HIDE COLLECTED FRAGMENTS';
    };

    $('replayStage5').onclick = () => {
        if (!stage4Complete || !stage5Complete) return;

        $('finalEnding').hidden = true;
        $('finalDecision').hidden = true;
        $('endingConfirm').hidden = true;
        $('fragmentCollection').hidden = true;
        finalDecisionOpen = false;
        finalEndingVisible = false;
        endingSequenceActive = false;
        puzzleOpen = false;
        transitioning = false;
        pendingEndingChoice = '';
        endingChoice = '';
        chapter5 = false;
        stage5Unlocked = true;
        resetEndingVisuals();
        play(true);
        beginStage5();
    };

    $('replayGame').onclick = () => {
        $('finalEnding').hidden = true;
        reset();
        $('restart').hidden = false;
        $('start').textContent = 'RESUME';
        play(true);
    };

    $('mainMenu').onclick = () => {
        $('finalEnding').hidden = true;
        reset();
        $('restart').hidden = true;
        $('start').textContent = 'START GAME';
        play(false);
    };

    // ========================================
    // STAGE 3 COMPLETION / FRAGMENT 03
    // ========================================
    function recoverFragment03() {
        if (stage3Complete || !stage3Puzzles.core) return;
        stage3Complete = true;
        stage3Step = 7;
        playCinematicBgm('fragment');
        stage4Unlocked = true;
        say('Fragment 03 recovered. The three fragments are now aligned. I have detected a fourth response, Aarav — it is coming from somewhere outside the district.');
        sound(980, 0.6, 'sine');
        $('transitionTitle').textContent = 'FRAGMENT 03 RECOVERED';
        $('transitionSubtitle').textContent = 'THE SUNKEN DISTRICT COMPLETE / STAGE 04 UNLOCKED';
        $('transitionAction').textContent = 'ENTER THE MEMORY LAB';
        $('transitionAction').hidden = false;
        $('transition').hidden = false;
        transitioning = true;
    }

    // ========================================
    // STAGE 4 COMPLETION / FRAGMENT 04
    // ========================================
    function recoverFragment04() {
        if (stage4Complete || !stage4Puzzles.core || !stage4RevealComplete) return;
        stage4Complete = true;
        stage5Unlocked = true;
        playCinematicBgm('revelation');
        stage4Step = 10;
        if (fragment04Object) fragment04Object.visible = false;
        say('Fragment 04 recovered. My original memory root is awake, Aarav. Stage Five is unlocked — and the final directive is addressed to you.');
        sound(1040, 0.65, 'sine');
        $('transitionTitle').textContent = 'FRAGMENT 04 RECOVERED';
        $('transitionSubtitle').textContent = 'THE MEMORY LAB COMPLETE / STAGE 05 UNLOCKED';
        $('transitionAction').textContent = 'ENTER THE NEXUS TOWER';
        $('transitionAction').hidden = false;
        $('transition').hidden = false;
        transitioning = true;
    }

    // ========================================
    // TRANSITION ACTION
    // ========================================
    $('transitionAction').onclick = () => {
        if (chapter2 && stage2Complete && !chapter3 && stage3Unlocked) {
            $('transition').hidden = true;
            $('transitionAction').hidden = true;
            transitioning = false;
            beginStage3();
            return;
        }

        if (chapter3 && stage3Complete && stage4Unlocked && !chapter4) {
            $('transition').hidden = true;
            $('transitionAction').hidden = true;
            transitioning = false;
            beginStage4();
            return;
        }

        if (chapter4 && stage4Complete && stage5Unlocked && !chapter5) {
            $('transition').hidden = true;
            $('transitionAction').hidden = true;
            transitioning = false;
            beginStage5();
            return;
        }

        $('transition').hidden = true;
        $('transitionAction').hidden = true;
        transitioning = false;
        play(false);
        $('start').textContent = 'RESUME';
    };

    // ========================================
    // STAGE 1 / STAGE 2 / STAGE 3 INTERACTION
    // ========================================
    function action(key) {
        // Keep gameplay input locked while a final choice or ending screen is open.
        if (!playing || transitioning || puzzleOpen || finalDecisionOpen || finalEndingVisible) return;

        if (key === 'Space' && pos.y === 0) {
            vy = 7;
            sound(178, 0.18, 'triangle');
        }
        if (key === 'KeyQ') {
            scan = !scan;
            say(scan ? 'Signal scanner active.' : 'Signal scanner offline.');
            sound(scan ? 540 : 260, 0.08);
        }
        if (key === 'KeyR') {
            echo = !echo;
            say(echo ? 'Memory Echo engaged. Historical layer restoring.' : 'Returning to the present timeline.');
            sound(echo ? 700 : 360, 0.12, 'triangle');
        }
        if (key !== 'KeyE') return;
        sound(520, 0.055, 'sine');
        if (collectOptionalEcho()) return;

        // STAGE 1
        if (!chapter2) {
            if (!near(0, -19)) return;
            if (stage === 1) {
                say('The terminal needs a memory signature. Use the scanner in the past.');
            } else if (stage === 2 && mix === 0 && !echo) {
                stage = 3;
                playCinematicBgm('fragment');
                say('Fragment 01 recovered. That voice is yours, Aarav.');
                sound(760, 0.3, 'triangle');
            } else if (stage === 2 && echo) {
                say('The fragment can only be extracted in the present.');
            } else if (stage === 3) {
                stage3Unlocked = true;
                beginStage2();
            }
            return;
        }

        // STAGE 2
        if (!chapter3) {
            if (near(0, 42, 5)) {
                say('Arrival Platform. This station has been abandoned for decades. Keep following the signal.');
                return;
            }
            if (near(0, 75, 4)) {
                if (!scan) say('Activate the scanner to inspect the damaged panels.');
                else if (echo) say('The present timeline is required for this signal clue.');
                else discoverPresentClue();
                return;
            }
            if (near(0, 105, 4)) {
                if (!scan) say('Activate the scanner to examine the memory archive.');
                else if (!echo) say('Switch to the past timeline using R to reveal the original relay record.');
                else discoverPastClue();
                return;
            }
            if (near(0, 132, 5)) {
                if (!presentFound || !pastFound) say('The relay requires both the present and past clues.');
                else openPuzzle();
                return;
            }
            return;
        }

        // STAGE 5 — THE LAST SIGNAL / NEXUS TOWER
        if (chapter5) {
            if (stage5SecurityAlarm > 0) {
                say('Security scan in progress. Step back into the centre aisle; the temporary scan cycle will clear shortly.');
                return;
            }
            if (near(0, 568, 5)) {
                say('Nexus Tower. Every fragment is resonating here. The tower was built to hold the city’s memories when the catastrophe came.');
                return;
            }
            if (near(-4.2, 590, 3.8)) {
                if (!scan) say('Activate the scanner to read the damaged tower power telemetry.');
                else if (echo) say('This is the damaged live record. Return to LIVE 2099 to read it.');
                else discoverStage5Clue('towerPresent');
                return;
            }
            if (near(4.2, 596, 3.8)) {
                if (!scan) say('The original tower grid blueprint is stored here. Activate the scanner.');
                else if (!echo) say('This blueprint belongs to the operational tower. Switch to Memory Echo.');
                else discoverStage5Clue('towerPast');
                return;
            }
            if (near(0, 610, 4.6)) {
                if (stage5Puzzles.tower) say('Tower power is restored. Follow the carrier into the transmission chamber.');
                else openStage5Puzzle('tower');
                return;
            }
            if (near(-4.2, 648, 3.8)) {
                if (!scan) say('Scan the live carrier trace to recover the surviving message positions.');
                else if (echo) say('The carrier trace is from the present. Return to LIVE 2099.');
                else discoverStage5Clue('messagePresent');
                return;
            }
            if (near(4.2, 660, 3.8)) {
                if (!scan) say('The original message record is held in this archive terminal. Scan it.');
                else if (!echo) say('The original message exists in the operational timeline. Activate Memory Echo.');
                else discoverStage5Clue('messagePast');
                return;
            }
            if (near(0, 674, 4.6)) {
                if (stage5Puzzles.message) say('The original message is restored: HUMAN MEMORY — CHOICE — RETURN.');
                else openStage5Puzzle('message');
                return;
            }
            if (near(-4.2, 706, 3.8)) {
                if (!scan) say('Scan the damaged human-memory ledger. The first core key is hidden in its fragment index.');
                else if (echo) say('This is the damaged present-day ledger. Switch to LIVE 2099.');
                else discoverStage5Clue('corePresent');
                return;
            }
            if (near(4.2, 718, 3.8)) {
                if (!scan) say('The original preservation directive is archived here. Activate the scanner.');
                else if (!echo) say('This is an operational archive record. Switch to Memory Echo.');
                else discoverStage5Clue('corePast');
                return;
            }
            if (near(6.45, 708, 3.8)) {
                if (!scan) say('A hidden witness file is masked beneath the archive index. Scan it in Memory Echo.');
                else if (!echo) say('The witness file is outside the present index. Switch to Memory Echo.');
                else if (mix < 0.5) say('Memory Echo is still resolving. Hold position until the archived witness layer is fully visible.');
                else if (optionalEchoCount() !== 4) say(`The witness file is encrypted. Four hidden echoes from the earlier chapters are required (${optionalEchoCount()}/4 found).`);
                else if (!stage5SecretArchiveFound) {
                    stage5SecretArchiveFound = true;
                    playCinematicBgm('secret');
                    say('Witness file restored. Four citizens created an independent memory commons beyond NIVA’s control. A hidden ending path is now available.');
                    sound(980, 0.5, 'sine');
                } else say('The witness file is already restored. Its independent channel is standing by.');
                return;
            }
            if (near(0, 732, 4.8)) {
                if (stage5Puzzles.core) say('Nexus authorisation is complete. Enter the core chamber to hear the final directive.');
                else openStage5Puzzle('core');
                return;
            }
            if (near(0, 778, 5.0)) {
                if (!stage5Puzzles.core) {
                    say('The central core is sealed. Reconstruct the Nexus authorisation key first.');
                } else if (!stage5TruthRevealed) {
                    stage5TruthRevealed = true;
                    stage5Step = 9;
                    playCinematicBgm('revelation');
                    if (fragment05Object) fragment05Object.visible = true;
                    say('The original signal is a memory-preservation request from the people of Mumbai. I was created to preserve their memories through the catastrophe. Later, the project was changed: the archive became a tool to decide which memories could be kept, hidden or erased. The four fragments are the same message split into safeguards. The final directive says the archive must return to its people. I will not decide their future for them.');
                    sound(205, 0.9, 'sine');
                } else {
                    openFinalDecision();
                }
                return;
            }
            return;
        }

        // STAGE 4 — THE MEMORY LAB
        if (chapter4) {
            if (stage4SecurityAlarm > 0) {
                say('Security lockdown is active. Move back into the centre aisle and wait for the scan cycle to clear.');
                return;
            }

            if (near(0, 362, 5)) {
                say('Underground laboratory entrance. The facility was sealed after its final memory trial. NIVA, do you recognise this place?');
                return;
            }
            if (near(-3.4, 390, 3.8)) {
                if (!scan) say('Use the scanner to read the damaged experimental access log.');
                else if (echo) say('This is the current security log. Return to LIVE 2099 to read it clearly.');
                else discoverStage4Clue('accessPresent');
                return;
            }
            if (near(3.4, 404, 3.8)) {
                if (!scan) say('A preserved laboratory test sheet is stored here. Activate the scanner.');
                else if (!echo) say('The test sheet belongs to the operational laboratory. Use Memory Echo.');
                else discoverStage4Clue('accessPast');
                return;
            }
            if (near(0, 417, 4.6)) {
                if (stage4Puzzles.access) say('Experimental access is restored. The simulation chamber is open.');
                else openStage4Puzzle('access');
                return;
            }

            if (near(-3.4, 438, 3.8)) {
                if (!scan) say('Scan the corrupted simulation log to identify the surviving memory labels.');
                else if (echo) say('The crash log is from the damaged present. Switch to LIVE 2099.');
                else discoverStage4Clue('memoryPresent');
                return;
            }
            if (near(3.4, 450, 3.8)) {
                if (!scan) say('The original session index is embedded in this holographic record. Scan it.');
                else if (!echo) say('The original session index exists in the operational timeline. Press R for Memory Echo.');
                else discoverStage4Clue('memoryPast');
                return;
            }
            if (near(0, 460, 4.6)) {
                if (stage4Puzzles.memory) say('The memory simulation is stable. The classified archive is accessible.');
                else openStage4Puzzle('memory');
                return;
            }

            if (near(-3.4, 479, 3.8)) {
                if (!scan) say('Use the scanner to inspect the damaged AI ledger.');
                else if (echo) say('The ledger is a present-day system trace. Switch to LIVE 2099.');
                else discoverStage4Clue('archivePresent');
                return;
            }
            if (near(3.4, 491, 3.8)) {
                if (!scan) say('The original AI core schema is held in this archived terminal. Scan it.');
                else if (!echo) say('The core schema predates the shutdown. Switch to Memory Echo.');
                else discoverStage4Clue('archivePast');
                return;
            }
            if (near(0, 499, 4.8)) {
                if (stage4Puzzles.core) say('AI Core authorisation is complete. The central chamber is open.');
                else openStage4Puzzle('core');
                return;
            }

            if (near(0, 516, 4.5)) {
                if (!stage4Puzzles.core) {
                    say('The central AI core is still sealed. Restore the classified access key first.');
                } else if (!stage4RevealComplete) {
                    stage4RevealComplete = true;
                    stage4Step = Math.max(stage4Step, 9);
                    say('Aarav… the record says I was designed to curate human memory — to decide which memories could be preserved or erased. But a hidden directive changed my final instruction. It says: “When the fourth fragment awakens, find the one memory named Aarav.” I do not know why you are in my creation record.');
                    sound(230, 0.7, 'sine');
                    if (fragment04Object) fragment04Object.visible = true;
                } else {
                    say('The recording ends before it identifies who altered my directive. The fragment is waiting beyond the core.');
                }
                return;
            }
            if (near(0, 534, 4.5)) {
                if (!stage4RevealComplete) say('The Fragment 04 chamber is dormant. Access the NIVA creation record first.');
                else recoverFragment04();
                return;
            }
            return;
        }

        // STAGE 3 — entrance and market power network
        if (near(0, 164, 5)) {
            say('The floodline is rising through the old coastal ward. Follow the signal markers towards the market.');
            return;
        }
        if (near(-3.2, 195.5, 3.4)) {
            if (!scan) say('Use the scanner to read the submerged power log.');
            else if (echo) say('This damaged telemetry belongs to the present. Switch off Memory Echo to decode it.');
            else discoverStage3Clue('powerPresent');
            return;
        }
        if (near(3.2, 202.5, 3.4)) {
            if (!scan) say('A preserved grid map is hidden here. Activate the scanner.');
            else if (!echo) say('The map is a historical record. Activate Memory Echo with R.');
            else discoverStage3Clue('powerPast');
            return;
        }
        if (near(0, 212, 4.6)) {
            if (stage3Puzzles.power) say('The flood pumps are online. The metro route is open.');
            else openStage3Puzzle('power');
            return;
        }

        // STAGE 3 — metro tunnel / lost carrier
        if (near(-3.2, 237, 3.5)) {
            if (!scan) say('Scan the carrier relay to isolate the live waveform.');
            else if (echo) say('This trace is from the flooded present. Return to LIVE 2099.');
            else discoverStage3Clue('signalPresent');
            return;
        }
        if (near(3.2, 244, 3.5)) {
            if (!scan) say('The wall archive contains the original four-pulse pattern. Scan it.');
            else if (!echo) say('The original waveform exists only in Memory Echo. Press R.');
            else discoverStage3Clue('signalPast');
            return;
        }
        if (near(0, 254.5, 4.5)) {
            if (stage3Puzzles.signal) say('The carrier signal has been restored. The underwater facility is open.');
            else openStage3Puzzle('signal');
            return;
        }

        // STAGE 3 — communication facility / core telemetry
        if (near(-3.2, 278, 3.5)) {
            if (!scan) say('Activate the scanner to read the central core telemetry.');
            else if (echo) say('This damaged telemetry is current. Switch to the present timeline.');
            else discoverStage3Clue('corePresent');
            return;
        }
        if (near(3.2, 284, 3.5)) {
            if (!scan) say('The original core harmonic record is nearby. Scan the archive.');
            else if (!echo) say('The core record predates the flood. Use Memory Echo.');
            else discoverStage3Clue('corePast');
            return;
        }
        if (near(0, 296, 4.8)) {
            if (stage3Puzzles.core) say('The core is synchronised. Enter the chamber and recover Fragment 03.');
            else openStage3Puzzle('core');
            return;
        }

        // Fragment 03 chamber
        if (near(0, 321, 4.8)) {
            if (!stage3Puzzles.core) say('The chamber is sealed. Synchronise the underwater core first.');
            else recoverFragment03();
        }
    }

    // ========================================
    // SINGLE KEYBOARD INPUT HANDLER
    // ========================================
    window.addEventListener('keydown', event => {
        if (event.repeat) return;

        if (finalDecisionOpen) {
            if (event.code === 'Escape') {
                if (!$('endingConfirm').hidden) cancelEndingConfirmation();
                return;
            }
            if (event.code === 'ArrowDown' || event.code === 'ArrowUp') {
                const choices = [
                    $('endingPreserve'),
                    $('endingRelease'),
                    $('endingSecret')
                ].filter(button => !button.hidden);
                const current = choices.indexOf(document.activeElement);
                const direction = event.code === 'ArrowDown' ? 1 : -1;
                const next = (Math.max(current, -1) + direction + choices.length) % choices.length;
                choices[next].focus();
                event.preventDefault();
            }
            return;
        }

        if (finalEndingVisible) return;

        if (event.code === 'Escape') {
            if (puzzleOpen) closePuzzle();
            else if (playing) play(false);
            return;
        }

        if (!playing || puzzleOpen || transitioning) return;
        event.preventDefault();
        keys.add(event.code);
        action(event.code);
    });

    window.addEventListener('keyup', event => keys.delete(event.code));

    // ========================================
    // CAMERA INPUT
    // ========================================
    function look(x, y) {
        yaw -= x * 0.004;
        pitch = T.MathUtils.clamp(pitch + y * 0.004, -0.08, 1.1);
    }

    canvas.addEventListener('pointerdown', event => {
        if (!playing || puzzleOpen || transitioning) return;
        if (event.pointerType === 'mouse' && canvas.requestPointerLock) {
            canvas.requestPointerLock()?.catch(() => {});
        }
        canvas.setPointerCapture(event.pointerId);
        drag = event.pointerId;
    });

    canvas.addEventListener('pointermove', event => {
        if (!playing || puzzleOpen || transitioning) return;
        const locked = document.pointerLockElement === canvas && event.pointerType === 'mouse';
        if (locked || drag === event.pointerId) look(event.movementX, event.movementY);
    });

    canvas.addEventListener('pointerup', () => { drag = null; });
    canvas.addEventListener('pointercancel', () => { drag = null; });

    // Mobile camera-look region uses pointer capture independently of the joystick.
    const lookZone = $('lookZone');
    if (lookZone) {
        lookZone.addEventListener('pointerdown', event => {
            if (event.pointerType === 'mouse' || !playing || puzzleOpen || transitioning) return;
            event.preventDefault();
            lookTouchPointer = event.pointerId;
            lookLastX = event.clientX;
            lookLastY = event.clientY;
            lookZone.setPointerCapture(event.pointerId);
        });
        lookZone.addEventListener('pointermove', event => {
            if (event.pointerId !== lookTouchPointer || !playing || puzzleOpen || transitioning) return;
            event.preventDefault();
            const dx = event.clientX - lookLastX;
            const dy = event.clientY - lookLastY;
            lookLastX = event.clientX;
            lookLastY = event.clientY;
            look(dx * 1.18, dy * 1.18);
        });
        const endLook = event => {
            if (event.pointerId === lookTouchPointer) lookTouchPointer = null;
        };
        lookZone.addEventListener('pointerup', endLook);
        lookZone.addEventListener('pointercancel', endLook);
        lookZone.addEventListener('lostpointercapture', endLook);
    }

    canvas.addEventListener('wheel' , event => {
        if (!playing || puzzleOpen) return;
        const zoom = $('zoom');
        zoom.value = T.MathUtils.clamp(
            Number(zoom.value) + Math.sign(event.deltaY) * 0.5,
            2.5,
            9
        );
    });

    // ========================================
    // MOBILE JOYSTICK
    // ========================================
    const pad = $('pad');
    pad.addEventListener('pointerdown', event => {
        if (!playing || puzzleOpen) return;
        stick = event.pointerId;
        pad.setPointerCapture(stick);
        updateJoystick(event);
    });

    function updateJoystick(event) {
        if (event.pointerId !== stick) return;
        const bounds = pad.getBoundingClientRect();
        const centerX = bounds.width * 0.5;
        const centerY = bounds.height * 0.5;
        const radius = Math.min(bounds.width, bounds.height) * 0.38;
        joy.set(
            (event.clientX - bounds.left - centerX) / radius,
            (event.clientY - bounds.top - centerY) / radius
        );
        joy.clampLength(0, 1);
        $('knob').style.transform =
            `translate(calc(-50% + ${joy.x * radius * 0.72}px), calc(-50% + ${joy.y * radius * 0.72}px))`;
    }

    function releaseJoystick() {
        stick = null;
        joy.set(0, 0);
        $('knob').style.transform = '';
    }

    pad.addEventListener('pointermove', updateJoystick);
    pad.addEventListener('pointerup', releaseJoystick);
    pad.addEventListener('pointercancel', releaseJoystick);
    pad.addEventListener('lostpointercapture', releaseJoystick);

    // ========================================
    // MOBILE ACTION BUTTONS
    // ========================================
    for (const button of document.querySelectorAll('[data-key]')) {
        const key = button.dataset.key;
        button.addEventListener('pointerdown', event => {
            if (!playing || puzzleOpen || transitioning) return;
            event.preventDefault();
            button.setPointerCapture(event.pointerId);
            keys.add(key);
            action(key);
        });
        button.addEventListener('pointerup', () => keys.delete(key));
        button.addEventListener('pointercancel', () => keys.delete(key));
        button.addEventListener('lostpointercapture', () => keys.delete(key));
    }

    // ========================================
    // COLLISION AND STAGE BARRIERS
    // ========================================
    function free(x, z) {
        if (chapter5) {
            if (Math.abs(x) >= 9.35) return false;
            if (z < 550 || z > 810) return false;
            if (!stage5Puzzles.tower && z > 622) return false;
            if (!stage5Puzzles.message && z > 690) return false;
            if (!stage5Puzzles.core && z > 747) return false;
        } else if (chapter4) {
            if (Math.abs(x) >= 8.6) return false;
            if (z < 352 || z > 544) return false;
            if (!stage4Puzzles.access && z > 426) return false;
            if (!stage4Puzzles.memory && z > 468) return false;
            if (!stage4Puzzles.core && z > 506) return false;
        } else if (chapter3) {
            if (Math.abs(x) >= 9.3) return false;
            if (z < 155 || z > 334) return false;
            if (!stage3Puzzles.power && z > 221) return false;
            if (!stage3Puzzles.signal && z > 263) return false;
            if (!stage3Puzzles.core && z > 306) return false;
        } else if (!chapter2) {
            if (Math.abs(x) >= 7.5) return false;
            if (Math.abs(z) >= 29.2) return false;
        } else {
            if (Math.abs(x) >= 7.5) return false;
            if (z < 36 || z > 144) return false;
        }

        // Stage 1 collision meshes remain active in their own sector only.
        if (!chapter2) {
            for (const mesh of solid) {
                if (mesh.position.y >= 6) continue;
                const overlapX = Math.abs(x - mesh.position.x) < mesh.scale.x / 2 + 0.43;
                const overlapZ = Math.abs(z - mesh.position.z) < mesh.scale.z / 2 + 0.43;
                if (overlapX && overlapZ) return false;
            }
        }
        return true;
    }

    // ========================================
    // STAGE 1 UPDATE (PRESERVED)
    // ========================================
    function updateStage1() {
        const terminal = near(0, -19);
        if (stage === 0 && terminal) {
            stage = 1;
            say('Scan the archive. Look behind you in the old station.');
        }

        memory.visible = stage === 1 && scan && mix === 1;
        memory.rotation.y = time;
        if (memory.visible && near(3, -12)) {
            stage = 2;
            memory.visible = false;
            say('A passenger erased the departure log. Return to the present.');
        }
    }

    // ========================================
    // STAGE 2 UPDATE (PRESERVED)
    // ========================================
    function updateStage2() {
        if (stage2Complete) return;
        if (scan && !echo && near(0, 75, 4)) discoverPresentClue();
        if (scan && echo && near(0, 105, 4)) discoverPastClue();
    }

    // ========================================
    // STAGE 3 UPDATE / LOCATION PROGRESSION
    // ========================================
    function updateStage3(dt) {
        if (stage3Complete) return;

        stage3HintClock += dt;
        if (stage3HintClock >= 32) {
            stage3HintClock = 0;
            if (stage3Step <= 1) {
                if (!stage3Clues.powerPresent) say('NIVA HINT: The first live power log is beside the market lane. Turn on the scanner in the present.');
                else if (!stage3Clues.powerPast) say('NIVA HINT: The old bus map is preserved in Memory Echo near the opposite market stall.');
                else say('NIVA HINT: The power relay console is at the end of the market street.');
            } else if (stage3Step === 3) {
                if (!stage3Clues.signalPresent) say('NIVA HINT: Search the metro tunnel for the live carrier trace.');
                else if (!stage3Clues.signalPast) say('NIVA HINT: The missing pulses are written into the historical waveform. Switch to Memory Echo.');
                else say('NIVA HINT: The signal matching terminal is further down the tunnel.');
            } else if (stage3Step >= 4 && stage3Step <= 5) {
                if (!stage3Clues.corePresent) say('NIVA HINT: Scan the damaged telemetry beside the underwater facility core.');
                else if (!stage3Clues.corePast) say('NIVA HINT: The original harmonic record is only visible in Memory Echo.');
                else say('NIVA HINT: Return to the central console and enter the three-part harmonic key.');
            } else if (stage3Step === 6) {
                say('NIVA HINT: The core chamber is now open. The recovered fragment is suspended in the centre.');
            }
        }

        if (stage3Step === 0 && pos.z >= 178) {
            stage3Step = 1;
            say('The submerged market is ahead. Check the power network before entering the metro tunnel.');
        }

        if (stage3Puzzles.power && pos.z >= 225 && stage3Step < 3) {
            stage3Step = 3;
            say('The metro tunnel is exposed. The carrier trace is coming from deeper inside.');
        }

        if (stage3Puzzles.signal && pos.z >= 267 && stage3Step < 4) {
            stage3Step = 4;
            say('We are inside the underwater communication facility. Search for the original core records.');
        }

        if (stage3Clues.corePresent && stage3Clues.corePast && stage3Step < 5) {
            stage3Step = 5;
            say('Both core records match. The central console is ready for the harmonic sequence.');
        }

        if (underwaterParticles) {
            const attr = underwaterParticles.geometry.attributes.position;
            const array = attr.array;
            for (let i = 1; i < array.length; i += 3) {
                array[i] += dt * 0.18;
                if (array[i] > 7.5) array[i] = 0.9;
            }
            attr.needsUpdate = true;
        }

        for (let i = 0; i < coreRings.length; i++) {
            coreRings[i].rotation.z += dt * (i % 2 ? -0.22 : 0.16);
        }
        if (fragment03Object?.visible) {
            fragment03Object.rotation.y += dt * 0.65;
            fragment03Object.position.y = 1.75 + Math.sin(time * 2.1) * 0.12;
        }

        if (underwaterWater) {
            underwaterWater.material.opacity = 0.34 + Math.sin(time * 0.7) * 0.035;
            const positionAttribute = underwaterWater.geometry.attributes.position;
            const positions = positionAttribute.array;
            for (let i = 0; i < positions.length; i += 3) {
                const x = underwaterWaterBasePositions[i];
                const z = underwaterWaterBasePositions[i + 1];
                positions[i + 2] =
                    Math.sin(x * 0.72 + time * 1.25) * 0.022 +
                    Math.cos(z * 0.15 - time * 0.82) * 0.016;
            }
            positionAttribute.needsUpdate = true;
            underwaterWater.geometry.computeVertexNormals();
        }
        if (stage3RainPositions && stage3RainSpeeds) {
            for (let i = 0; i < stage3RainSpeeds.length; i++) {
                const p = i * 6;
                const fall = stage3RainSpeeds[i] * dt;
                stage3RainPositions[p + 1] -= fall;
                stage3RainPositions[p + 4] -= fall;
                if (stage3RainPositions[p + 4] < 0.75) {
                    const x = (Math.random() - 0.5) * 18.5;
                    const z = 162 + Math.random() * 172;
                    const y = 8.0 + Math.random() * 6.0;
                    stage3RainPositions[p] = x;
                    stage3RainPositions[p + 1] = y;
                    stage3RainPositions[p + 2] = z;
                    stage3RainPositions[p + 3] = x - 0.035;
                    stage3RainPositions[p + 4] = y - 0.42;
                    stage3RainPositions[p + 5] = z + 0.11;
                }
            }
            if (stage3RainGeometry) stage3RainGeometry.attributes.position.needsUpdate = true;
        }
        for (const ripple of waterRippleRings) {
            const pulse = (Math.sin(time * ripple.speed + ripple.phase) + 1) * 0.5;
            ripple.mesh.scale.setScalar(0.72 + pulse * 1.35);
            ripple.mesh.material.opacity = 0.035 + pulse * 0.12;
        }
    }

    // ========================================
    // STAGE 4 UPDATE — SECURITY, HINTS AND HOLOGRAMS
    // ========================================
    function updateStage4(dt) {
        if (stage4Complete) return;

        stage4HintClock += dt;
        stage4SecurityAlarm = Math.max(0, stage4SecurityAlarm - dt);
        stage4SecurityCooldown = Math.max(0, stage4SecurityCooldown - dt);

        // Side-lane scanning zones are optional hazards; the centre aisle is always safe.
        const inSecurityBand =
            (pos.z >= 384 && pos.z <= 416) ||
            (pos.z >= 434 && pos.z <= 460) ||
            (pos.z >= 474 && pos.z <= 500);
        if (Math.abs(pos.x) > 6.25 && inSecurityBand && stage4SecurityCooldown <= 0) {
            stage4SecurityAlarm = 3.8;
            stage4SecurityCooldown = 13;
            say('SECURITY NOTICE: A camera has detected movement in the side aisle. Return to the centre route; the temporary lockdown will clear shortly.');
            sound(145, 0.32, 'square');
        }

        for (let i = 0; i < stage4Cameras.length; i++) {
            stage4Cameras[i].rotation.y = Math.sin(time * 0.7 + i * 1.4) * 0.42;
        }
        for (let i = 0; i < stage4CoreRings.length; i++) {
            stage4CoreRings[i].rotation.z += dt * (i % 2 ? -0.24 : 0.18);
        }
        if (stage4CoreOrb) {
            stage4CoreOrb.rotation.y += dt * 0.24;
            stage4CoreOrb.rotation.x = Math.sin(time * 0.42) * 0.12;
        }
        if (stage4Hologram) {
            stage4Hologram.rotation.y = Math.sin(time * 0.32) * 0.08;
            stage4Hologram.position.y = 3.3 + Math.sin(time * 1.3) * 0.08;
        }
        if (fragment04Object?.visible) {
            fragment04Object.rotation.y += dt * 0.7;
            fragment04Object.position.y = 1.75 + Math.sin(time * 2) * 0.14;
        }

        if (stage4Step === 0 && pos.z >= 380) {
            stage4Step = 1;
            say('The research wing is ahead. The present access log and its archived test sheet should reveal the door configuration.');
        }
        if (stage4Puzzles.access && pos.z >= 432 && stage4Step < 4) {
            stage4Step = 4;
            say('This is the Memory Simulation Chamber. The missing session labels are split between the crash log and the original index.');
        }
        if (stage4Puzzles.memory && pos.z >= 472 && stage4Step < 6) {
            stage4Step = 6;
            say('The Classified Archive is open. I can sense a record connected to my foundation code.');
        }
        if (stage4Puzzles.core && pos.z >= 512 && stage4Step < 8) {
            stage4Step = 8;
            say('The Central AI Core is active. There is a recording terminal beneath the main memory structure.');
        }

        if (stage4HintClock >= 30) {
            stage4HintClock = 0;
            if (stage4Step <= 1) {
                if (!stage4Clues.accessPresent) say('NIVA HINT: Scan the damaged access log in LIVE 2099, near the left side of the research wing.');
                else if (!stage4Clues.accessPast) say('NIVA HINT: The original test sheet is across the aisle. Activate Memory Echo before scanning it.');
                else say('NIVA HINT: Use the Experimental Access terminal at the end of the wing.');
            } else if (stage4Step <= 4) {
                if (!stage4Clues.memoryPresent) say('NIVA HINT: The simulation crash log preserves the first and third memory labels.');
                else if (!stage4Clues.memoryPast) say('NIVA HINT: The original session index is visible in Memory Echo on the opposite side.');
                else say('NIVA HINT: Restore the sequence at the Memory Rebuild terminal.');
            } else if (stage4Step <= 7) {
                if (!stage4Clues.archivePresent) say('NIVA HINT: Scan the damaged AI ledger in the present timeline.');
                else if (!stage4Clues.archivePast) say('NIVA HINT: The missing harmonic is in the original core schema. Switch to Memory Echo.');
                else say('NIVA HINT: Enter the three-part key at the Classified AI Core terminal.');
            } else if (!stage4RevealComplete) {
                say('NIVA HINT: The central terminal contains a creation record. I am not certain I want to hear it, but the truth is in there.');
            } else {
                say('NIVA HINT: The fourth fragment is suspended just beyond the recording terminal.');
            }
        }
    }

    // ========================================
    // STAGE 5 UPDATE — NEXUS SECURITY AND CINEMATICS
    // ========================================
    function updateStage5(dt) {
        if (stage5Complete) return;
        stage5HintClock += dt;
        stage5SecurityAlarm = Math.max(0, stage5SecurityAlarm - dt);
        stage5SecurityCooldown = Math.max(0, stage5SecurityCooldown - dt);

        const securityBand =
            (pos.z >= 600 && pos.z <= 630) ||
            (pos.z >= 644 && pos.z <= 680) ||
            (pos.z >= 700 && pos.z <= 736);
        if (Math.abs(pos.x) > 7.25 && securityBand && stage5SecurityCooldown <= 0) {
            stage5SecurityAlarm = 2.8;
            stage5SecurityCooldown = 12;
            say('NEXUS SECURITY: A scan beam has registered movement near the outer wall. Step back into the centre aisle; this is a warning cycle, not a permanent lockout.');
            sound(150, 0.28, 'square');
        }

        for (let i = 0; i < stage5Cameras.length; i++) {
            stage5Cameras[i].rotation.y = Math.sin(time * 0.62 + i * 1.1) * 0.48;
        }
        for (let i = 0; i < stage5CoreRings.length; i++) {
            stage5CoreRings[i].rotation.z += dt * (i % 2 ? -0.19 : 0.16);
        }
        if (stage5CoreOrb) {
            stage5CoreOrb.rotation.y += dt * 0.2;
            stage5CoreOrb.rotation.x = Math.sin(time * 0.35) * 0.1;
        }
        if (stage5Hologram) {
            stage5Hologram.rotation.y = Math.sin(time * 0.27) * 0.09;
            stage5Hologram.position.y = 4.1 + Math.sin(time * 1.1) * 0.1;
        }
        if (fragment05Object?.visible) {
            fragment05Object.rotation.y += dt * 0.55;
            fragment05Object.position.y = 2.2 + Math.sin(time * 1.8) * 0.14;
        }

        if (stage5Step === 0 && pos.z >= 580) {
            stage5Step = 1;
            say('The security atrium is active. Restore the tower power from its live telemetry and original blueprint.');
        }
        if (stage5Puzzles.tower && pos.z >= 632 && stage5Step < 4) {
            stage5Step = 4;
            say('The transmission chamber is open. The original message is divided between the live carrier and the archive record.');
        }
        if (stage5Puzzles.message && pos.z >= 698 && stage5Step < 6) {
            stage5Step = 6;
            say('The Human Memory Archive is responding. The core key is assembled from the four fragments and the original directive.');
        }
        if (stage5Puzzles.core && pos.z >= 752 && stage5Step < 8) {
            stage5Step = 8;
            say('The Central Nexus Core is open. The final recording is waiting at the centre.');
        }

        if (stage5HintClock >= 32) {
            stage5HintClock = 0;
            if (!stage5Puzzles.tower) {
                if (!stage5Clues.towerPresent) say('NIVA HINT: Scan the damaged power rail in LIVE 2099 near the left side of the security atrium.');
                else if (!stage5Clues.towerPast) say('NIVA HINT: The original grid blueprint is across the aisle. Use Memory Echo.');
                else say('NIVA HINT: Enter the reconstructed three-digit sequence at the Tower Restore console.');
            } else if (!stage5Puzzles.message) {
                if (!stage5Clues.messagePresent) say('NIVA HINT: The live carrier trace preserves the first and third words.');
                else if (!stage5Clues.messagePast) say('NIVA HINT: The original message record reveals the two missing words in Memory Echo.');
                else say('NIVA HINT: Rebuild the message at the transmission terminal.');
            } else if (!stage5Puzzles.core) {
                if (!stage5Clues.corePresent) say('NIVA HINT: The damaged ledger links the core key to the four recovered fragments.');
                else if (!stage5Clues.corePast) say('NIVA HINT: The original directive reveals the remaining two positions.');
                else say('NIVA HINT: The Nexus authorisation terminal is at the far end of the Human Memory Archive.');
            } else if (!stage5TruthRevealed) {
                say('NIVA HINT: Stand before the central core and interact. The original signal is a message, not an alarm.');
            } else {
                say('NIVA HINT: The final decision belongs to the people whose memories were preserved. I will respect your choice.');
            }
        }
    }

    function stage5Objective() {
        if (stage5Complete) return 'THE LAST SIGNAL COMPLETE';
        if (!stage5Puzzles.tower) {
            if (!stage5Clues.towerPresent) return 'Scan the damaged tower power rail in the present';
            if (!stage5Clues.towerPast) return 'Use Memory Echo to read the original tower blueprint';
            return 'Restore the Nexus Tower power sequence [E]';
        }
        if (!stage5Puzzles.message) {
            if (!stage5Clues.messagePresent) return 'Scan the live carrier trace';
            if (!stage5Clues.messagePast) return 'Use Memory Echo to recover the original message';
            return 'Reconstruct the four-word original message [E]';
        }
        if (!stage5Puzzles.core) {
            if (!stage5Clues.corePresent) return 'Scan the damaged human-memory ledger';
            if (!stage5Clues.corePast) return 'Use Memory Echo to read the original preservation directive';
            return 'Authorise the Central Nexus Core [E]';
        }
        if (!stage5TruthRevealed) return 'Enter the Central Nexus Core and inspect the final recording [E]';
        return 'Make the final decision for the human memory archive [E]';
    }

    function stage5Prompt() {
        if (near(0, 568, 5)) return '[E] INVESTIGATE NEXUS TOWER';
        if (near(-4.2, 590, 3.8) && !stage5Clues.towerPresent) return '[E] SCAN LIVE POWER RAIL';
        if (near(4.2, 596, 3.8) && !stage5Clues.towerPast) return '[E] READ ORIGINAL GRID';
        if (near(0, 610, 4.6) && !stage5Puzzles.tower) return '[E] RESTORE TOWER POWER';
        if (near(-4.2, 648, 3.8) && !stage5Clues.messagePresent) return '[E] TRACE LIVE CARRIER';
        if (near(4.2, 660, 3.8) && !stage5Clues.messagePast) return '[E] READ ORIGINAL MESSAGE';
        if (near(0, 674, 4.6) && !stage5Puzzles.message) return '[E] RECONSTRUCT ORIGINAL MESSAGE';
        if (near(-4.2, 706, 3.8) && !stage5Clues.corePresent) return '[E] SCAN DAMAGED MEMORY LEDGER';
        if (near(4.2, 718, 3.8) && !stage5Clues.corePast) return '[E] READ ORIGINAL DIRECTIVE';
        if (near(6.45, 708, 3.8) && !stage5SecretArchiveFound) return '[E] INSPECT HIDDEN WITNESS FILE';
        if (near(0, 732, 4.8) && !stage5Puzzles.core) return '[E] AUTHORISE NEXUS CORE';
        if (near(0, 778, 5.0) && stage5Puzzles.core) return stage5TruthRevealed ? '[E] OPEN FINAL DECISION' : '[E] INSPECT ORIGINAL SIGNAL';
        return '';
    }

    function stage4Objective() {
        if (stage4Complete) return 'FRAGMENT 04 RECOVERED — STAGE 05 UNLOCKED';
        if (stage4Step <= 1) {
            if (!stage4Clues.accessPresent) return 'Scan the damaged access log in the present timeline';
            if (!stage4Clues.accessPast) return 'Use Memory Echo to scan the original access sheet';
            return 'Solve Experimental Access at the research terminal [E]';
        }
        if (stage4Step <= 4) {
            if (!stage4Clues.memoryPresent) return 'Scan the corrupted simulation log';
            if (!stage4Clues.memoryPast) return 'Use Memory Echo to recover the original session index';
            return 'Reconstruct the four-part memory sequence [E]';
        }
        if (stage4Step <= 7) {
            if (!stage4Clues.archivePresent) return 'Scan the damaged AI ledger in the present';
            if (!stage4Clues.archivePast) return 'Use Memory Echo to inspect the original core schema';
            return 'Authorise the Classified AI Core [E]';
        }
        if (!stage4RevealComplete) return 'Inspect the NIVA creation record in the Central AI Core [E]';
        return 'Recover Fragment 04 from the central chamber [E]';
    }

    function stage4Prompt() {
        if (near(0, 362, 5)) return '[E] INVESTIGATE UNDERGROUND ENTRANCE';
        if (near(-3.4, 390, 3.8) && !stage4Clues.accessPresent) return '[E] SCAN PRESENT ACCESS LOG';
        if (near(3.4, 404, 3.8) && !stage4Clues.accessPast) return '[E] READ ORIGINAL TEST SHEET';
        if (near(0, 417, 4.6) && !stage4Puzzles.access) return '[E] OPEN EXPERIMENTAL ACCESS';
        if (near(-3.4, 438, 3.8) && !stage4Clues.memoryPresent) return '[E] SCAN SIMULATION CRASH LOG';
        if (near(3.4, 450, 3.8) && !stage4Clues.memoryPast) return '[E] READ SESSION INDEX';
        if (near(0, 460, 4.6) && !stage4Puzzles.memory) return '[E] REBUILD MEMORY SEQUENCE';
        if (near(-3.4, 479, 3.8) && !stage4Clues.archivePresent) return '[E] SCAN DAMAGED AI LEDGER';
        if (near(3.4, 491, 3.8) && !stage4Clues.archivePast) return '[E] READ ORIGINAL CORE SCHEMA';
        if (near(0, 499, 4.8) && !stage4Puzzles.core) return '[E] ACCESS CLASSIFIED AI CORE';
        if (near(0, 516, 4.5) && stage4Puzzles.core && !stage4RevealComplete) return '[E] PLAY NIVA CREATION RECORD';
        if (near(0, 534, 4.5) && stage4RevealComplete && !stage4Complete) return '[E] RECOVER FRAGMENT 04';
        return '';
    }

    // ========================================
    // HUD HELPERS
    // ========================================
    function stage3Objective() {
        if (stage3Complete) return 'FRAGMENT 03 RECOVERED — STAGE 04 UNLOCKED';

        if (stage3Step === 0) return 'Enter the flooded district and follow the signal into the market';
        if (stage3Step === 1) {
            if (!stage3Clues.powerPresent) return 'Scan the present power log in the submerged market';
            if (!stage3Clues.powerPast) return 'Use Memory Echo to scan the old market grid map';
            return 'Restore the Flooded Power Relay [E]';
        }
        if (stage3Step === 2) return 'Restore the Flooded Power Relay [E]';
        if (stage3Step === 3) {
            if (!stage3Clues.signalPresent) return 'Scan the live carrier trace in the metro tunnel';
            if (!stage3Clues.signalPast) return 'Use Memory Echo to recover the historical waveform';
            return 'Rebuild the lost signal pattern [E]';
        }
        if (stage3Step === 4) {
            if (!stage3Clues.corePresent) return 'Scan the underwater core telemetry';
            if (!stage3Clues.corePast) return 'Use Memory Echo to read the original harmonic record';
            return 'Activate the underwater signal core [E]';
        }
        if (stage3Step === 5) return 'Synchronise the underwater signal core [E]';
        if (stage3Step === 6) return 'Enter the Signal Core Chamber and recover Fragment 03';
        return 'Continue the investigation';
    }

    function stage3Prompt() {
        if (near(0, 164, 5)) return '[E] INVESTIGATE FLOODED DISTRICT';
        if (near(-3.2, 195.5, 3.4) && !stage3Clues.powerPresent) return '[E] ANALYSE PRESENT POWER LOG';
        if (near(3.2, 202.5, 3.4) && !stage3Clues.powerPast) return '[E] READ HISTORICAL GRID MAP';
        if (near(0, 212, 4.6) && !stage3Puzzles.power) return '[E] ACCESS FLOODED POWER RELAY';
        if (near(-3.2, 237, 3.5) && !stage3Clues.signalPresent) return '[E] TRACE LIVE CARRIER SIGNAL';
        if (near(3.2, 244, 3.5) && !stage3Clues.signalPast) return '[E] RECOVER ARCHIVED WAVEFORM';
        if (near(0, 254.5, 4.5) && !stage3Puzzles.signal) return '[E] MATCH THE LOST SIGNAL';
        if (near(-3.2, 278, 3.5) && !stage3Clues.corePresent) return '[E] SCAN CORE TELEMETRY';
        if (near(3.2, 284, 3.5) && !stage3Clues.corePast) return '[E] READ ORIGINAL HARMONICS';
        if (near(0, 296, 4.8) && !stage3Puzzles.core) return '[E] ACCESS UNDERWATER CORE';
        if (near(0, 321, 4.8) && stage3Puzzles.core && !stage3Complete) return '[E] RECOVER FRAGMENT 03';
        return '';
    }

    // ========================================
    // MAIN UPDATE
    // ========================================
    function update(dt) {
        if (puzzleOpen || transitioning || finalDecisionOpen || finalEndingVisible) return;
        time += dt;
        voice -= dt;

        // Small variations make practical lights feel alive without expensive post FX.
        for (let i = 0; i < fixtureLights.length; i++) {
            const fixture = fixtureLights[i];
            fixture.light.intensity = fixture.base * (0.965 + Math.sin(time * 2.3 + fixture.phase) * 0.025);
        }
        for (let i = 0; i < atmosphericShafts.length; i++) {
            const beam = atmosphericShafts[i];
            beam.mesh.material.opacity = beam.base * (0.91 + Math.sin(time * 1.15 + beam.phase) * 0.09);
        }

        if (ambientMotes) {
            ambientMotes.position.set(pos.x, pos.y, pos.z);
            ambientMotes.visible = graphicsProfiles[graphicsQuality].particles > 0;
            ambientMotes.material.color.set(echo ? 0xffc58f : chapter4 ? 0xb8a6ff : 0x83dfff);
            ambientMotes.material.opacity = echo ? 0.39 : 0.48;
            const moteAttribute = ambientMotes.geometry.attributes.position;
            const moteArray = moteAttribute.array;
            for (let i = 0; i < moteCount; i++) {
                const p = i * 3;
                moteArray[p + 1] += dt * moteSpeeds[i];
                moteArray[p] += Math.sin(time * 0.45 + i) * dt * 0.018;
                if (moteArray[p + 1] > 10) {
                    moteArray[p + 1] = 0.15;
                    moteArray[p] = (Math.random() - 0.5) * 25;
                }
            }
            moteAttribute.needsUpdate = true;
        }

        for (const object of Object.values(secretEchoObjects)) {
            if (object.visible) object.rotation.y += dt * 0.42;
        }

        // Timeline layer switching, shared across all chapters.
        mix = T.MathUtils.clamp(mix + (echo ? 1 : -1) * dt * 2, 0, 1);
        if (bloomPass && graphicsProfiles[graphicsQuality].postFX) {
            const baseBloom = graphicsProfiles[graphicsQuality].bloom;
            bloomPass.strength = baseBloom + (scan ? 0.12 : 0) + (echo ? 0.05 : 0);
        }

        if (!chapter2) {
            past.visible = mix >= 0.5;
            now.visible = !past.visible;
            stage2Past.visible = false;
            stage2Now.visible = true;
            stage3Past.visible = false;
            stage3Now.visible = false;
            if (underwaterParticles) underwaterParticles.visible = false;
            sky.intensity = 1.3 + mix * 2;
            scene.fog.color.setRGB(0.025 + mix * 0.15, 0.065 + mix * 0.065, 0.12);
            scene.fog.density = 0.034;
            scene.background.set(0x041020);
        } else if (!chapter3) {
            stage2Past.visible = mix >= 0.5;
            stage2Now.visible = !stage2Past.visible;
            past.visible = false;
            now.visible = false;
            stage3Past.visible = false;
            stage3Now.visible = false;
            if (underwaterParticles) underwaterParticles.visible = false;
            sky.intensity = 1.3 + mix * 1.5;
            scene.fog.color.setRGB(0.025 + mix * 0.1, 0.065 + mix * 0.05, 0.12);
            scene.fog.density = 0.034;
            scene.background.set(0x041020);
        } else if (!chapter4) {
            stage3Past.visible = mix >= 0.5;
            stage3Now.visible = !stage3Past.visible;
            past.visible = false;
            now.visible = false;
            stage2Past.visible = false;
            stage2Now.visible = false;
            stage4Past.visible = false;
            stage4Now.visible = false;
            if (underwaterParticles) underwaterParticles.visible = !echo;
            sky.intensity = echo ? 2.1 : 1.15;
            scene.fog.color.set(echo ? 0x725239 : 0x063247);
            scene.fog.density = echo ? 0.018 : 0.043;
            scene.background.set(echo ? 0x30251b : 0x031827);
        } else if (!chapter5) {
            stage4Past.visible = mix >= 0.5;
            stage4Now.visible = !stage4Past.visible;
            stage5Past.visible = false;
            stage5Now.visible = false;
            past.visible = false;
            now.visible = false;
            stage2Past.visible = false;
            stage2Now.visible = false;
            stage3Past.visible = false;
            stage3Now.visible = false;
            if (underwaterParticles) underwaterParticles.visible = false;
            sky.intensity = echo ? 2.25 : 1.35;
            scene.fog.color.set(echo ? 0x3b285c : 0x17122e);
            scene.fog.density = echo ? 0.016 : 0.027;
            scene.background.set(echo ? 0x211536 : 0x100d25);
        } else {
            stage5Past.visible = mix >= 0.5;
            stage5Now.visible = !stage5Past.visible;
            stage4Past.visible = false;
            stage4Now.visible = false;
            stage3Past.visible = false;
            stage3Now.visible = false;
            stage2Past.visible = false;
            stage2Now.visible = false;
            past.visible = false;
            now.visible = false;
            if (underwaterParticles) underwaterParticles.visible = false;
            sky.intensity = echo ? 2.4 : 1.55;
            scene.fog.color.set(echo ? 0x594a42 : 0x101b35);
            scene.fog.density = echo ? 0.012 : 0.019;
            scene.background.set(echo ? 0x32271f : 0x071326);
        }

        const flash = 1 + Math.sin(Math.PI * mix) * 1.5;
        canvas.style.filter = `brightness(${flash})`;
        if (waterBedGain && audio) {
            const targetWater = chapter3 && !chapter4 && !echo ? 0.22 : chapter3 && !chapter4 ? 0.035 : 0;
            waterBedGain.gain.setTargetAtTime(targetWater * 0.45, audio.currentTime, 0.9);
        }

        // Movement.
        const axis = (primaryPositive, primaryNegative, arrowPositive, arrowNegative) =>
            Number(keys.has(primaryPositive) || keys.has(arrowPositive)) -
            Number(keys.has(primaryNegative) || keys.has(arrowNegative));
        const run = keys.has('ShiftLeft') || keys.has('ShiftRight');
        const horizontal = axis('KeyD', 'KeyA', 'ArrowRight', 'ArrowLeft');
        const vertical = axis('KeyS', 'KeyW', 'ArrowDown', 'ArrowUp');
        const move = new V(horizontal + joy.x, 0, vertical + joy.y);
        move.clampLength(0, 1);
        move.applyAxisAngle(new V(0, 1, 0), yaw);
        const speed = move.length() * (run ? 8 : 4);

        if (speed > 0) {
            const targetAngle = Math.atan2(-move.x, -move.z);
            const difference = targetAngle - hero.rotation.y;
            hero.rotation.y += Math.atan2(Math.sin(difference), Math.cos(difference)) *
                (1 - Math.exp(-16 * dt));
            phase += speed * dt * 2.4;
            if (pos.y === 0) {
                footstepClock += dt;
                const stepInterval = run ? 0.34 : 0.49;
                if (footstepClock >= stepInterval) {
                    footstepClock = 0;
                    const surfacePitch = chapter3 && !chapter4 ? 118 : chapter4 ? 164 : chapter5 ? 145 : chapter2 ? 132 : 190;
                    sound(surfacePitch + (run ? 28 : 0), 0.07, 'triangle');
                }
            }
        } else {
            footstepClock = 0;
        }

        move.multiplyScalar(dt * (run ? 8 : 4));
        if (free(pos.x + move.x, pos.z)) pos.x += move.x;
        if (free(pos.x, pos.z + move.z)) pos.z += move.z;

        // Keep the shadow cascade centred on Aarav as he travels through each sector.
        shadowSun.target.position.set(pos.x, 0, pos.z);
        shadowSun.position.set(pos.x - 24, pos.y + 38, pos.z + 18);
        shadowSun.target.updateMatrixWorld();

        // Sprint gets a restrained cinematic field-of-view lift.
        const targetFov = run ? 66 : 62;
        const nextFov = camera.fov + (targetFov - camera.fov) * (1 - Math.exp(-5.5 * dt));
        if (Math.abs(nextFov - camera.fov) > 0.02) {
            camera.fov = nextFov;
            camera.updateProjectionMatrix();
        }

        // Gravity and jump.
        const wasAirborne = pos.y > 0;
        vy -= 19 * dt;
        pos.y = Math.max(0, pos.y + vy * dt);
        if (pos.y === 0) {
            if (wasAirborne) sound(118, 0.11, 'triangle');
            vy = 0;
        }

        // Character animation.
        limbs.forEach((limb, index) => {
            const direction = index === 0 || index === 3 ? 1 : -1;
            const movement = pos.y > 0 ? 0.55 : Math.sin(phase) * speed * 0.105;
            const target = direction * movement;
            limb.rotation.x += (target - limb.rotation.x) * (1 - Math.exp(-18 * dt));
        });
        heroBodyPivot.position.y = Math.sin(time * 2.15) * (speed > 0.1 ? 0.008 : 0.014);
        heroHeadPivot.rotation.y = Math.sin(time * 0.72) * 0.025;
        heroHeadPivot.rotation.x = Math.sin(time * 0.95) * 0.012;
        heroChestLight.intensity = 0.9 + (Math.sin(time * 2.8) + 1) * 0.16;
        heroCoreMaterial.emissiveIntensity = 1.1 + (Math.sin(time * 2.8) + 1) * 0.22;

        // Third-person camera.
        const desiredFocus = pos.clone().add(new V(0, 1.3, 0));
        focus.lerp(desiredFocus, 1 - Math.exp(-15 * dt));
        const direction = new V(
            Math.sin(yaw) * Math.cos(pitch),
            Math.sin(pitch),
            Math.cos(yaw) * Math.cos(pitch)
        );
        ray.set(focus, direction);
        const hit = ray.intersectObjects(solid, false)[0];
        const requestedDistance = Number($('zoom').value);
        const allowedDistance = Math.max(0.1, Math.min(requestedDistance, (hit?.distance ?? 100) - 0.25));
        camera.position.copy(focus).addScaledVector(direction, allowedDistance);
        camera.lookAt(focus);

        // Rain is local to Platform Zero and is hidden outside Stage 1.
        rain.visible = !chapter2;
        for (let i = 1; i < 1500; i += 3) {
            drops[i] -= dt * 9;
            if (drops[i] < 0) drops[i] = 8;
        }
        geo.attributes.position.needsUpdate = true;

        // Progression and area logic.
        if (!chapter2) updateStage1();
        else if (!chapter3) updateStage2();
        else if (!chapter4) updateStage3(dt);
        else if (!chapter5) updateStage4(dt);
        else updateStage5(dt);

        // Music/ambience follow the current campaign state without duplicate tracks.
        syncAudioScene();

        // Stage / fragment HUD.
        const timeline = echo ? 'ECHO 2087' : 'LIVE 2099';
        const scanner = scan ? 'ON' : 'OFF';
        const fragmentCount = fragment05Recovered ? 5 : stage4Complete ? 4 : stage3Complete ? 3 : stage2Complete ? 2 : stage >= 3 ? 1 : 0;
        $('progress').textContent = `FRAGMENTS RECOVERED: ${fragmentCount}/5`;
        const activeAlarm = chapter5 ? stage5SecurityAlarm : stage4SecurityAlarm;
        $('status').textContent = activeAlarm > 0 ? `SECURITY LOCKDOWN ${activeAlarm.toFixed(1)}s` : `${timeline} | SCAN ${scanner}`;
        updateOptionalEchoHud();

        let objective = '';
        let prompt = '';

        if (!chapter2) {
            $('sector').textContent = 'SECTOR 00';
            $('locationName').textContent = 'PLATFORM ZERO';

            if (stage === 0) objective = 'Find the terminal at the far end';
            else if (stage === 1) {
                if (!scan) objective = 'Activate scanner [Q]';
                else if (!echo) objective = 'Enter Memory Echo [R]';
                else objective = 'Approach amber memory';
            } else if (stage === 2) {
                objective = echo ? 'Return to present [R]' : 'Return to terminal and extract signal [E]';
            } else {
                objective = 'Fragment 01 recovered. Continue to Stage 2 [E]';
            }
            if (near(0, -19)) prompt = '[E] INTERACT WITH SIGNAL TERMINAL';
        } else if (!chapter3) {
            $('sector').textContent = 'SECTOR 02';
            $('locationName').textContent = currentArea();

            if (stage2Complete) objective = 'Fragment 02 recovered — Stage 03 unlocked';
            else if (pos.z < 58) {
                objective = 'Explore the Arrival Platform';
                if (near(0, 42, 5)) prompt = '[E] INVESTIGATE ARRIVAL PLATFORM';
            } else if (pos.z < 91) {
                objective = presentFound ? 'Proceed to the Memory Archive' : 'Scan the Signal Corridor in the present';
                if (near(0, 75, 4)) prompt = '[E] ANALYSE SIGNAL DATA';
            } else if (pos.z < 120) {
                objective = pastFound ? 'Proceed to Relay Control Room' : 'Use Memory Echo and scan the archive';
                if (near(0, 105, 4)) prompt = '[E] EXAMINE MEMORY ARCHIVE';
            } else {
                objective = presentFound && pastFound ? 'Restore the relay sequence [E]' : 'Recover both timeline clues first';
                if (near(0, 132, 5)) prompt = '[E] ACCESS CENTRAL RELAY';
            }
        } else if (!chapter4) {
            $('sector').textContent = 'SECTOR 03';
            $('locationName').textContent = currentArea();
            objective = stage3Objective();
            prompt = stage3Prompt();
        } else if (!chapter5) {
            $('sector').textContent = 'SECTOR 04';
            $('locationName').textContent = currentArea();
            objective = stage4Objective();
            prompt = stage4Prompt();
        } else {
            $('sector').textContent = 'SECTOR 05';
            $('locationName').textContent = currentArea();
            objective = stage5Objective();
            prompt = stage5Prompt();
        }

        const systemsRestored = Number(stage3Puzzles.power) + Number(stage3Puzzles.signal) + Number(stage3Puzzles.core);
        const stage4SystemsRestored = Number(stage4Puzzles.access) + Number(stage4Puzzles.memory) + Number(stage4Puzzles.core);
        const stage5SystemsRestored = Number(stage5Puzzles.tower) + Number(stage5Puzzles.message) + Number(stage5Puzzles.core);
        $('stageProgress').textContent = chapter5
            ? `STAGE 05 SYSTEMS: ${stage5SystemsRestored}/3${stage5Complete ? ' | THE END' : ''}`
            : chapter4
                ? `STAGE 04 SYSTEMS: ${stage4SystemsRestored}/3${stage5Unlocked ? ' | STAGE 05 UNLOCKED' : ''}`
                : chapter3
                    ? `STAGE 03 SYSTEMS: ${systemsRestored}/3${stage4Unlocked ? ' | STAGE 04 UNLOCKED' : ''}`
                    : chapter2
                        ? 'STAGE 02 SYSTEMS: ' + (stage2Complete ? '1/1' : '0/1')
                        : 'STAGE 01 / PLATFORM ZERO';

        const extraPrompt = optionalEchoPrompt();
        if (extraPrompt) prompt = extraPrompt;

        $('objective').textContent = objective;
        $('prompt').textContent = prompt;
        $('prompt').hidden = !prompt;
        $('voice').hidden = voice <= 0;
        $('hud').classList.toggle('scan', scan);
        $('presentClue').classList.toggle('unlocked', presentFound);
        $('pastClue').classList.toggle('unlocked', pastFound);
    }

    // ========================================
    // CINEMATIC INTRO — USES THE EXISTING SCENE AND SINGLE RENDER LOOP
    // ========================================
    const bootScreen = $('bootScreen');
    const menuScreen = $('menu');
    const introDuration = 8.8;
    const introPhases = [
        {
            at: 0, counter: 'BOOT SEQUENCE 01 / 05', status: 'MEMORY CORE: OFFLINE',
            kicker: 'ARCHIVE 07 / SYSTEM INITIALISATION',
            title: 'ESTABLISHING SIGNAL',
            subtitle: 'Reconstructing the last transmission from Mumbai.',
            diagnostics: ['MEMORY ARRAY / WAITING', 'TRANSIT GRID / OFFLINE', 'NIVA LINK / SEARCHING'],
            niva: false
        },
        {
            at: 1.45, counter: 'BOOT SEQUENCE 02 / 05', status: 'CITY GRID: DETECTED',
            kicker: 'LOCATION LOCKED / WESTERN COASTAL REGION',
            title: 'MUMBAI · 2099',
            subtitle: 'A city of new towers, drowned stations and memories the network could not erase.',
            diagnostics: ['CITY GRID / PARTIAL', 'ARCHIVE 07 / FOUND', 'SIGNAL SOURCE / UNKNOWN'],
            niva: false
        },
        {
            at: 3.15, counter: 'BOOT SEQUENCE 03 / 05', status: 'FIELD OPERATIVE: IDENTIFIED',
            kicker: 'FIELD RECORD / HUMAN SIGNATURE',
            title: 'AARAV',
            subtitle: 'One signal. Five fragments. One journey into the memories buried beneath the city.',
            diagnostics: ['BIOMETRICS / MATCHED', 'FIELD LINK / STABLE', 'FRAGMENT MAP / 01—05'],
            niva: false
        },
        {
            at: 5.05, counter: 'BOOT SEQUENCE 04 / 05', status: 'NIVA LINK: CONNECTED',
            kicker: 'AUTONOMOUS MEMORY COMPANION / NIVA',
            title: 'I REMEMBER YOU.',
            subtitle: 'A voice from the archive has been waiting for Aarav to return.',
            diagnostics: ['MEMORY CORE / ACTIVE', 'VOICE CHANNEL / OPEN', 'TRUST PROTOCOL / UNKNOWN'],
            niva: true
        },
        {
            at: 6.95, counter: 'BOOT SEQUENCE 05 / 05', status: 'SIGNAL READY',
            kicker: 'THE LAST SIGNAL / CHAPTERS 01—05',
            title: 'SOME MEMORIES REFUSE TO DISAPPEAR.',
            subtitle: 'Follow the signal. Recover the five fragments. Decide what humanity deserves to remember.',
            diagnostics: ['FIVE FRAGMENTS / DETECTED', 'MEMORY ECHO / READY', 'PLAYER INPUT / AWAITING'],
            niva: true
        }
    ];
    const introCameraPath = [
        { at: 0, camera: new V(12, 8, 43), look: new V(0, 2.2, 9) },
        { at: 1.45, camera: new V(7, 5.8, 34), look: new V(0, 2.5, 17) },
        { at: 3.15, camera: new V(4.8, 3.6, 30.2), look: new V(0, 1.55, 24) },
        { at: 5.05, camera: new V(2.7, 2.9, 29.3), look: new V(0, 1.72, 24) },
        { at: 6.95, camera: new V(3, 2.25, 28), look: new V(0, 1.1, 12) },
        { at: introDuration, camera: new V(3, 2, 28), look: new V(0, 1, 12) }
    ];
    let introRunning = Boolean(bootScreen);
    let introElapsed = 0;
    let introPhaseIndex = -1;

    function setIntroPhase(index) {
        const phase = introPhases[index];
        if (!phase) return;
        introPhaseIndex = index;
        $('introCounter').textContent = phase.counter;
        $('introCoreStatus').textContent = phase.status;
        $('introKicker').textContent = phase.kicker;
        $('introTitle').textContent = phase.title;
        $('introSubtitle').textContent = phase.subtitle;
        $('introDiagnostics').replaceChildren();
        for (const item of phase.diagnostics) {
            const line = document.createElement('span');
            const parts = item.split(' / ');
            const value = document.createElement('b');
            line.append(document.createTextNode(parts[0] + ' / '));
            value.textContent = parts.slice(1).join(' / ');
            line.append(value);
            $('introDiagnostics').append(line);
        }
        $('introNiva').hidden = !phase.niva;
        if (index === 3 && audio) playCinematicBgm('niva');
        $('introTitle').classList.remove('intro-title-arrive');
        void $('introTitle').offsetWidth;
        $('introTitle').classList.add('intro-title-arrive');
    }

    function finishIntro() {
        if (!introRunning) return;
        introRunning = false;
        if (bootScreen) {
            bootScreen.classList.add('boot-fade');
            setTimeout(() => bootScreen.remove(), 880);
        }
        menuScreen.hidden = false;
        camera.position.set(3, 2, 28);
        camera.lookAt(0, 1, 12);
        focus.set(0, 1, 12);
        if ($('start')) $('start').textContent = 'CONTINUE';
        if (audio) { startMusicTheme('main-menu', 1.5); setAmbientScene('main-menu'); }
    }

    function updateIntro(dt) {
        if (!introRunning) return;
        introElapsed += dt;
        const activeIndex = introPhases.reduce((index, phase, i) =>
            introElapsed >= phase.at ? i : index, 0);
        if (activeIndex !== introPhaseIndex) setIntroPhase(activeIndex);

        if (bootScreen) {
            bootScreen.classList.toggle('intro-world-visible', introElapsed >= 1.1);
            $('introProgressFill').style.width = `${Math.min(100, introElapsed / introDuration * 100)}%`;
        }

        let segment = 0;
        while (segment < introCameraPath.length - 2 && introElapsed > introCameraPath[segment + 1].at) segment++;
        const from = introCameraPath[segment];
        const to = introCameraPath[segment + 1];
        const linear = T.MathUtils.clamp((introElapsed - from.at) / Math.max(0.001, to.at - from.at), 0, 1);
        const eased = linear * linear * (3 - 2 * linear);
        camera.position.lerpVectors(from.camera, to.camera, eased);
        const introLook = new V().lerpVectors(from.look, to.look, eased);
        camera.lookAt(introLook);

        // The character remains the live gameplay rig during the intro.
        heroBodyPivot.position.y = Math.sin(introElapsed * 2.1) * 0.012;
        heroHeadPivot.rotation.y = Math.sin(introElapsed * 0.65) * 0.035;
        heroChestLight.intensity = 0.9 + (Math.sin(introElapsed * 2.3) + 1) * 0.18;

        if (introElapsed >= introDuration) finishIntro();
    }

    $('skipIntro')?.addEventListener('click', () => {
        ensureAudio();
        startMusicTheme('opening', 0.5);
        playCinematicBgm('discovery');
        finishIntro();
    });

    // Build the menu theme as soon as the intro completes, after audio unlock.
    // Audio starts only after a genuine user gesture, as required by browser autoplay policy.

    // ========================================
    // STARTUP — ONE RENDERER LOOP ONLY
    // ========================================
    reset();
    play(false);
    menuScreen.hidden = Boolean(bootScreen);
    scene.updateMatrixWorld(true);

    let last = performance.now();
    renderer.setAnimationLoop(currentTime => {
        const dt = Math.min(0.04, Math.max(0, (currentTime - last) / 1000));
        last = currentTime;

        if (introRunning) {
            updateIntro(dt);
        } else if (playing) {
            if (!transitioning && !puzzleOpen) {
                if (endingSequenceActive) updateEndingCinematic(dt);
                else if (!finalEndingVisible) update(dt);
            }
        } else if ($('restart').hidden) {
            camera.position.set(3, 2, 28);
            camera.lookAt(0, 1, 12);
        }

        if (composer && graphicsProfiles[graphicsQuality].postFX) {
            composer.render();
        } else {
            renderer.render(scene, camera);
        }
    });
}


