/**
 * Dark-Navy Glowing 3D Parcel Island + Multi-Storey PG Building + Bobbing 3D Pin
 * Matches the 3DULPIN showcase aesthetic with interactive mode switching, drag-to-orbit,
 * and instant dark-navy 2D fallback if Three.js WebGL/CDN is unavailable.
 */
(function () {
  "use strict";

  let webglBooted = false;
  let fallbackActive = false;
  let fallbackRafId = 0;

  function stop2DFallback() {
    fallbackActive = false;
    if (fallbackRafId) {
      cancelAnimationFrame(fallbackRafId);
      fallbackRafId = 0;
    }
  }

  function start2DFallback(canvas) {
    if (webglBooted || fallbackActive) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    fallbackActive = true;
    let angle = 0;

    function render() {
      if (!fallbackActive || webglBooted || !document.body.contains(canvas)) return;
      const w = (canvas.width = canvas.clientWidth || 540);
      const h = (canvas.height = canvas.clientHeight || 315);
      ctx.fillStyle = "#081830";
      ctx.fillRect(0, 0, w, h);

      const cx = w * 0.5;
      const cy = h * 0.65;
      const sway = Math.sin(angle) * 14;

      // Dark glowing island base
      ctx.fillStyle = "#0f172a";
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(cx - 175 + sway, cy);
      ctx.lineTo(cx + sway, cy + 58);
      ctx.lineTo(cx + 175 + sway, cy);
      ctx.lineTo(cx + sway, cy - 58);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#166534";
      ctx.beginPath();
      ctx.moveTo(cx - 166 + sway, cy - 7);
      ctx.lineTo(cx + sway, cy + 48);
      ctx.lineTo(cx + 166 + sway, cy - 7);
      ctx.lineTo(cx + sway, cy - 62);
      ctx.closePath();
      ctx.fill();

      // Center Apartment / PG Tower
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(cx - 38 + sway * 0.55, cy - 108, 66, 98);
      ctx.fillStyle = "#0ea5e9";
      for (let fy = 0; fy < 4; fy++) {
        for (let fx = 0; fx < 3; fx++) {
          ctx.fillRect(cx - 30 + fx * 19 + sway * 0.55, cy - 98 + fy * 21, 11, 12);
        }
      }

      // Floating Glowing Blue Pin
      const bob = Math.sin(angle * 2) * 5;
      ctx.fillStyle = "#0ea5e9";
      ctx.beginPath();
      ctx.arc(cx - 5 + sway * 0.55, cy - 134 + bob, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(cx - 5 + sway * 0.55, cy - 134 + bob, 5, 0, Math.PI * 2);
      ctx.fill();

      angle += 0.022;
      fallbackRafId = requestAnimationFrame(render);
    }
    render();
  }

  function initThreeLoginScene() {
    if (webglBooted) return;
    const canvas = document.getElementById("login-3d-canvas");
    if (!canvas || typeof THREE === "undefined") return;

    stop2DFallback();
    const container = canvas.parentElement;
    const getWidth = () => Math.max(container?.clientWidth || canvas.clientWidth || 0, 420);
    const getHeight = () => Math.max(canvas.clientHeight || 315, 250);

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    } catch (_) {
      start2DFallback(canvas);
      return;
    }

    webglBooted = true;
    const initW = getWidth();
    const initH = getHeight();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(initW, initH, false);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x071830);

    const camera = new THREE.PerspectiveCamera(40, initW / initH, 0.1, 160);
    const camTarget = new THREE.Vector3(0, 1.35, 0);
    let camRadius = 15.6;
    let camYaw = 0.62;
    let camPitch = 0.44;
    let targetRadius = 15.6;
    let targetX = 0;

    scene.add(new THREE.HemisphereLight(0x93c5fd, 0x0f172a, 0.85));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.15);
    keyLight.position.set(12, 22, 11);
    keyLight.castShadow = true;
    scene.add(keyLight);
    const rimLight = new THREE.PointLight(0x38bdf8, 1.4, 28);
    rimLight.position.set(-7, 8, 7);
    scene.add(rimLight);

    const root = new THREE.Group();
    scene.add(root);

    // 1. Floating Parcel Soil Strata Slab + Lush Green Turf
    const baseRock = new THREE.Mesh(
      new THREE.BoxGeometry(11.8, 0.72, 9.6),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.9 })
    );
    baseRock.position.y = -0.52;

    const turf = new THREE.Mesh(
      new THREE.BoxGeometry(11.6, 0.18, 9.4),
      new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 })
    );
    turf.position.y = -0.06;
    turf.receiveShadow = true;

    // Cross Roads
    const roadEW = new THREE.Mesh(
      new THREE.BoxGeometry(11.6, 0.04, 1.25),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.85 })
    );
    roadEW.position.set(0, 0.05, 1.15);
    const roadNS = new THREE.Mesh(
      new THREE.BoxGeometry(1.15, 0.04, 9.4),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.85 })
    );
    roadNS.position.set(0.6, 0.05, 0);

    root.add(baseRock, turf, roadEW, roadNS);

    // Luminous Glowing Cyan-Blue Parcel Frame (signature visual from mockup)
    const neonMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const glowFrame = new THREE.Group();
    const frameSpecs = [
      [11.95, 0.1, 0.1, 0, 0.06, -4.8],
      [11.95, 0.1, 0.1, 0, 0.06, 4.8],
      [0.1, 0.1, 9.7, -5.92, 0.06, 0],
      [0.1, 0.1, 9.7, 5.92, 0.06, 0],
    ];
    frameSpecs.forEach(([w, h, d, x, y, z]) => {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), neonMat);
      bar.position.set(x, y, z);
      glowFrame.add(bar);
    });
    root.add(glowFrame);

    // 2. Central 4-Storey PG / Apartment Building (with Glowing Location Pin above)
    const pgGroup = new THREE.Group();
    pgGroup.position.set(-1.75, 0.04, -0.75);
    root.add(pgGroup);

    const tower = new THREE.Mesh(
      new THREE.BoxGeometry(3.2, 3.6, 2.5),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 })
    );
    tower.position.y = 1.8;
    tower.castShadow = true;
    pgGroup.add(tower);

    const slabMat = new THREE.MeshStandardMaterial({ color: 0x1e293b });
    for (let fl = 1; fl <= 4; fl++) {
      const trim = new THREE.Mesh(new THREE.BoxGeometry(3.34, 0.1, 2.64), slabMat);
      trim.position.y = fl * 0.9;
      pgGroup.add(trim);
    }

    const winGlass = new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.45,
      roughness: 0.2,
    });
    for (let fy of [0.48, 1.38, 2.28, 3.16]) {
      for (let wx of [-0.95, 0, 0.95]) {
        const wf = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.46, 2.54), winGlass);
        wf.position.set(wx, fy, 0);
        pgGroup.add(wf);
      }
      for (let wz of [-0.55, 0.55]) {
        const ws = new THREE.Mesh(new THREE.BoxGeometry(3.24, 0.46, 0.54), winGlass);
        ws.position.set(0, fy, wz);
        pgGroup.add(ws);
      }
    }

    // Floating Glowing 3D Location Pin above PG Building
    const pinGroup = new THREE.Group();
    const pinHead = new THREE.Mesh(
      new THREE.SphereGeometry(0.68, 20, 20),
      new THREE.MeshStandardMaterial({ color: 0x0ea5e9, emissive: 0x0284c7, emissiveIntensity: 0.6, roughness: 0.25 })
    );
    pinHead.position.y = 1.05;
    const pinCenter = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    pinCenter.position.set(0, 1.05, 0.48);
    const pinTip = new THREE.Mesh(
      new THREE.ConeGeometry(0.56, 1.15, 20),
      new THREE.MeshStandardMaterial({ color: 0x0ea5e9, emissive: 0x0284c7, emissiveIntensity: 0.6 })
    );
    pinTip.rotation.x = Math.PI;
    pinTip.position.y = 0.28;
    pinGroup.add(pinHead, pinCenter, pinTip);
    pinGroup.position.set(-1.75, 4.45, -0.75);
    root.add(pinGroup);

    // 3. Surrounding Land Plots & Residential Houses
    const landGroup = new THREE.Group();
    root.add(landGroup);

    function addVilla(vx, vz, bw, bh, bd, roofColor) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(bw, bh, bd),
        new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.55 })
      );
      body.position.y = bh / 2;
      body.castShadow = true;
      const roof = new THREE.Mesh(
        new THREE.ConeGeometry(Math.max(bw, bd) * 0.78, 0.9, 4),
        new THREE.MeshStandardMaterial({ color: roofColor, roughness: 0.65 })
      );
      roof.rotation.y = Math.PI / 4;
      roof.position.y = bh + 0.44;
      const win = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.04, 0.42, bd * 0.45), winGlass);
      win.position.y = bh * 0.56;
      g.add(body, roof, win);
      g.position.set(vx, 0.04, vz);
      landGroup.add(g);
    }

    addVilla(2.9, 2.75, 2.2, 1.3, 1.8, 0x0284c7);
    addVilla(3.2, -1.9, 1.8, 1.05, 1.5, 0x9a3412);
    addVilla(-3.6, 3.0, 1.7, 1.0, 1.45, 0xb45309);
    addVilla(0.3, -2.9, 1.5, 0.95, 1.35, 0x0f766e);

    // Trees
    [
      [-4.8, -3.5], [-4.9, -0.8], [-4.8, 1.9], [-1.1, 3.3],
      [4.9, -3.5], [4.9, 0.2], [4.8, 3.4], [1.6, -3.6],
    ].forEach(([tx, tz]) => {
      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.12, 0.55, 8),
        new THREE.MeshStandardMaterial({ color: 0x78350f })
      );
      trunk.position.set(tx, 0.3, tz);
      const crown = new THREE.Mesh(
        new THREE.SphereGeometry(0.45, 10, 10),
        new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.85 })
      );
      crown.position.set(tx, 0.82, tz);
      root.add(trunk, crown);
    });

    // Moving Vehicles
    const car = new THREE.Mesh(
      new THREE.BoxGeometry(0.82, 0.28, 0.44),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, metalness: 0.4 })
    );
    car.position.set(-3, 0.2, 1.15);
    root.add(car);

    // Drag-to-Orbit
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let autoSpin = true;

    canvas.addEventListener("pointerdown", (e) => {
      dragging = true;
      autoSpin = false;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.setPointerCapture?.(e.pointerId);
    });
    window.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      camYaw -= (e.clientX - lastX) * 0.008;
      camPitch = Math.max(0.2, Math.min(1.05, camPitch + (e.clientY - lastY) * 0.006));
      lastX = e.clientX;
      lastY = e.clientY;
    });
    window.addEventListener("pointerup", () => {
      dragging = false;
    });

    // Floating Badge Mode Switchers
    document.querySelectorAll(".login-3d-tab[data-scene-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".login-3d-tab").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        const mode = btn.dataset.sceneMode;
        if (mode === "land") {
          targetX = 2.0;
          targetRadius = 11.8;
        } else if (mode === "pg") {
          targetX = -1.75;
          targetRadius = 10.6;
        } else {
          targetX = 0;
          targetRadius = 15.6;
        }
      });
    });

    const handleResize = () => {
      const nextW = getWidth();
      const nextH = getHeight();
      camera.aspect = nextW / nextH;
      camera.updateProjectionMatrix();
      renderer.setSize(nextW, nextH, false);
    };
    window.addEventListener("resize", handleResize);
    if (window.ResizeObserver && container) {
      new ResizeObserver(handleResize).observe(container);
    }

    let t = 0;
    let intro = 0;
    function animate() {
      if (!document.body.contains(canvas)) return;
      requestAnimationFrame(animate);
      t += 0.025;

      if (intro < 1) {
        intro = Math.min(1, intro + 0.035);
        const eased = 1 - Math.pow(1 - intro, 3);
        pgGroup.scale.y = Math.max(0.05, eased);
        landGroup.scale.y = Math.max(0.05, eased);
      }

      if (autoSpin) camYaw += 0.0038;
      camRadius += (targetRadius - camRadius) * 0.08;
      camTarget.x += (targetX - camTarget.x) * 0.08;

      camera.position.x = camTarget.x + camRadius * Math.sin(camYaw) * Math.cos(camPitch);
      camera.position.y = camTarget.y + camRadius * Math.sin(camPitch);
      camera.position.z = camTarget.z + camRadius * Math.cos(camYaw) * Math.cos(camPitch);
      camera.lookAt(camTarget);

      pinGroup.position.y = 4.45 + Math.sin(t * 2.2) * 0.22;
      pinGroup.rotation.y += 0.02;
      car.position.x = ((car.position.x + 0.03 + 5.2) % 10.4) - 5.2;

      renderer.render(scene, camera);
    }
    animate();
  }

  function bootWithRetry(attempts = 0) {
    if (webglBooted) return;
    const canvas = document.getElementById("login-3d-canvas");
    if (typeof THREE !== "undefined") {
      initThreeLoginScene();
      return;
    }
    if (attempts === 2 && canvas) {
      start2DFallback(canvas);
    }
    if (attempts < 40) {
      setTimeout(() => bootWithRetry(attempts + 1), 150);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => bootWithRetry(0));
  } else {
    bootWithRetry(0);
  }
})();
