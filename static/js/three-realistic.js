/* =========================================================================
   3DULPIN — Reusable Realistic Three.js (r128) Scene & Architecture Module
   Exposes window.ThreeRealistic:
     setupLighting, setupControls, buildEnvironment,
     buildCollege, buildHouse, buildPlot, buildInteriorCutaway,
     createFloatingLabel, addGroundShadow, showWebGLFallback,
     isWebGLAvailable, isLowPowerDevice, prefersReducedMotion,
     disposeObject3D, clearGroup
   ========================================================================= */
(function () {
  "use strict";

  const TEXTURE_CACHE = new Map();
  const GEO_CACHE = new Map();

  function prefersReducedMotion() {
    try {
      return Boolean(
        window.matchMedia &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches
      );
    } catch (_) {
      return false;
    }
  }

  function isLowPowerDevice() {
    try {
      const narrow = window.innerWidth <= 820;
      const cores = Number(navigator.hardwareConcurrency || 8);
      const mem = Number(navigator.deviceMemory || 8);
      return narrow || cores <= 4 || mem <= 4;
    } catch (_) {
      return false;
    }
  }

  function isWebGLAvailable(canvas) {
    try {
      if (!window.THREE) return false;
      const testCanvas = canvas || document.createElement("canvas");
      const gl =
        testCanvas.getContext("webgl2") ||
        testCanvas.getContext("webgl") ||
        testCanvas.getContext("experimental-webgl");
      return Boolean(gl);
    } catch (_) {
      return false;
    }
  }

  function showWebGLFallback(canvas, message) {
    if (!canvas || !canvas.parentElement) return;
    const parent = canvas.parentElement;
    canvas.style.display = "none";
    let box = parent.querySelector(".webgl-fallback-msg");
    if (!box) {
      box = document.createElement("div");
      box.className = "webgl-fallback-msg";
      parent.appendChild(box);
    }
    box.innerHTML =
      "<div><strong>3D Preview Unavailable</strong><p>" +
      String(
        message ||
          "WebGL hardware acceleration is unavailable in this browser. Switch to another tab or enable WebGL to inspect the 3D scene."
      ) +
      "</p></div>";
  }

  function clearWebGLFallback(canvas) {
    if (!canvas || !canvas.parentElement) return;
    canvas.style.display = "block";
    const box = canvas.parentElement.querySelector(".webgl-fallback-msg");
    if (box) box.remove();
  }

  function sharedGeo(key, factory) {
    if (GEO_CACHE.has(key)) return GEO_CACHE.get(key);
    const geo = factory();
    geo.userData = geo.userData || {};
    geo.userData.sharedAsset = true;
    GEO_CACHE.set(key, geo);
    return geo;
  }

  function disposeObject3D(root) {
    if (!root) return;
    root.traverse((obj) => {
      if (obj.geometry && !(obj.geometry.userData && obj.geometry.userData.sharedAsset)) {
        obj.geometry.dispose();
      }
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => {
          if (!m || (m.userData && m.userData.sharedAsset)) return;
          ["map", "roughnessMap", "bumpMap", "emissiveMap", "alphaMap"].forEach((k) => {
            if (m[k] && !(m[k].userData && m[k].userData.sharedAsset)) {
              m[k].dispose();
            }
          });
          m.dispose();
        });
      }
    });
  }

  function clearGroup(group) {
    if (!group) return;
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      disposeObject3D(child);
    }
  }

  function hashSeed(input) {
    const str = String(input || "3dulpin");
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function seededRand(seed) {
    let s = (seed || 1) >>> 0;
    return function () {
      s = (Math.imul(1664525, s) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function hexFromNum(num) {
    return "#" + Number(num).toString(16).padStart(6, "0");
  }

  /* ==================== PROCEDURAL CANVAS TEXTURES ==================== */
  function createSkyTexture(night) {
    const key = night ? "sky-night" : "sky-day";
    if (TEXTURE_CACHE.has(key)) return TEXTURE_CACHE.get(key);
    const canvas = document.createElement("canvas");
    canvas.width = 16;
    canvas.height = 512;
    const ctx = canvas.getContext("2d");
    const grad = ctx.createLinearGradient(0, 0, 0, 512);
    if (night) {
      grad.addColorStop(0.0, "#071326");
      grad.addColorStop(0.5, "#102846");
      grad.addColorStop(0.85, "#1b3b60");
      grad.addColorStop(1.0, "#24476e");
    } else {
      grad.addColorStop(0.0, "#6eb7e8");
      grad.addColorStop(0.42, "#9fd2f4");
      grad.addColorStop(0.76, "#d4ecfb");
      grad.addColorStop(1.0, "#edf6fc");
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 16, 512);

    const tex = new THREE.CanvasTexture(canvas);
    tex.encoding = THREE.sRGBEncoding;
    tex.userData = { sharedAsset: true };
    TEXTURE_CACHE.set(key, tex);
    return tex;
  }

  function createGrassTexture(variant) {
    const key = "grass-" + (variant || "campus");
    if (TEXTURE_CACHE.has(key)) return TEXTURE_CACHE.get(key);
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext("2d");
    const base =
      variant === "agri" ? "#6da64a" : variant === "dry" ? "#9ab065" : "#74bf60";
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 256, 256);

    const rng = seededRand(hashSeed(key));
    for (let i = 0; i < 1600; i++) {
      const x = rng() * 256;
      const y = rng() * 256;
      const r = 1 + rng() * 2.8;
      ctx.fillStyle =
        rng() > 0.5
          ? "rgba(255,255,255,0.065)"
          : "rgba(38,94,34,0.075)";
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // subtle mowing stripes
    ctx.fillStyle = "rgba(255,255,255,0.035)";
    for (let x = 0; x < 256; x += 32) {
      ctx.fillRect(x, 0, 16, 256);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(4, 4);
    tex.encoding = THREE.sRGBEncoding;
    tex.userData = { sharedAsset: true };
    TEXTURE_CACHE.set(key, tex);
    return tex;
  }

  function createPavingTexture() {
    const key = "paving-stone";
    if (TEXTURE_CACHE.has(key)) return TEXTURE_CACHE.get(key);
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ece9e1";
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = "rgba(148, 163, 184, 0.24)";
    ctx.lineWidth = 2;
    const step = 32;
    for (let y = 0; y <= 256; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(256, y);
      ctx.stroke();
    }
    for (let x = 0; x <= 256; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 256);
      ctx.stroke();
    }
    const rng = seededRand(8812);
    for (let i = 0; i < 420; i++) {
      ctx.fillStyle =
        rng() > 0.5 ? "rgba(0,0,0,0.025)" : "rgba(255,255,255,0.06)";
      ctx.fillRect(rng() * 256, rng() * 256, 2, 2);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 3);
    tex.encoding = THREE.sRGBEncoding;
    tex.userData = { sharedAsset: true };
    TEXTURE_CACHE.set(key, tex);
    return tex;
  }

  function createAsphaltTexture() {
    const key = "asphalt-road";
    if (TEXTURE_CACHE.has(key)) return TEXTURE_CACHE.get(key);
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#475569";
    ctx.fillRect(0, 0, 256, 128);
    const rng = seededRand(3411);
    for (let i = 0; i < 900; i++) {
      ctx.fillStyle =
        rng() > 0.5 ? "rgba(255,255,255,0.05)" : "rgba(15,23,42,0.09)";
      ctx.fillRect(rng() * 256, rng() * 128, 2, 2);
    }
    // curb borders
    ctx.fillStyle = "#cbd5e1";
    ctx.fillRect(0, 0, 256, 6);
    ctx.fillRect(0, 122, 256, 6);
    // dashed center stripe
    ctx.fillStyle = "#f8fafc";
    for (let x = 10; x < 256; x += 48) {
      ctx.fillRect(x, 61, 24, 5);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.repeat.set(3, 1);
    tex.encoding = THREE.sRGBEncoding;
    tex.userData = { sharedAsset: true };
    TEXTURE_CACHE.set(key, tex);
    return tex;
  }

  function createFloorWoodTexture() {
    const key = "interior-wood-floor";
    if (TEXTURE_CACHE.has(key)) return TEXTURE_CACHE.get(key);
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#d9c8ae";
    ctx.fillRect(0, 0, 256, 256);
    const plankH = 32;
    const rng = seededRand(5151);
    for (let y = 0; y < 256; y += plankH) {
      ctx.fillStyle =
        rng() > 0.5 ? "rgba(160,120,76,0.12)" : "rgba(255,248,235,0.14)";
      ctx.fillRect(0, y, 256, plankH);
      ctx.strokeStyle = "rgba(110,82,50,0.22)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(256, y);
      ctx.stroke();
      const offset = ((y / plankH) % 2) * 64 + 32;
      ctx.beginPath();
      ctx.moveTo(offset, y);
      ctx.lineTo(offset, y + plankH);
      ctx.moveTo(offset + 128, y);
      ctx.lineTo(offset + 128, y + plankH);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 3);
    tex.encoding = THREE.sRGBEncoding;
    tex.userData = { sharedAsset: true };
    TEXTURE_CACHE.set(key, tex);
    return tex;
  }

  function createFacadeTexture(opts) {
    const wallHex = opts.wallHex || "#eceae2";
    const cols = Math.max(2, opts.cols || 6);
    const rows = Math.max(1, opts.rows || 4);
    const night = Boolean(opts.night);
    const balcony = Boolean(opts.balcony);
    const warmWindow = Boolean(opts.warmWindow);
    const key = `fac:${wallHex}:${cols}x${rows}:${night ? 1 : 0}:${balcony ? 1 : 0}:${warmWindow ? 1 : 0}`;
    if (TEXTURE_CACHE.has(key)) return TEXTURE_CACHE.get(key);

    const w = 512;
    const h = 512;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");

    // Wall base stucco
    ctx.fillStyle = wallHex;
    ctx.fillRect(0, 0, w, h);

    // Subtle vertical plaster variation
    const rng = seededRand(hashSeed(key));
    for (let i = 0; i < 650; i++) {
      ctx.fillStyle =
        rng() > 0.5 ? "rgba(255,255,255,0.05)" : "rgba(15,23,42,0.035)";
      ctx.fillRect(rng() * w, rng() * h, 3, 2);
    }

    const colW = w / cols;
    const rowH = h / rows;

    for (let r = 0; r < rows; r++) {
      const fy = r * rowH;
      // Floor slab horizontal band
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(0, fy, w, Math.max(4, rowH * 0.08));
      ctx.fillStyle = "rgba(15,23,42,0.12)";
      ctx.fillRect(0, fy + Math.max(4, rowH * 0.08), w, 2);

      for (let c = 0; c < cols; c++) {
        const fx = c * colW;
        const padX = colW * 0.16;
        const padTop = rowH * 0.17;
        const winW = colW - padX * 2;
        const winH = rowH * (balcony ? 0.54 : 0.64);
        const wx = fx + padX;
        const wy = fy + padTop;

        // Window frame shadow & outer casing
        ctx.fillStyle = "#cbd5e1";
        ctx.fillRect(wx - 2, wy - 2, winW + 4, winH + 4);

        // Glass gradient (realistic blue reflection by day, warm amber lit by night)
        const g = ctx.createLinearGradient(wx, wy, wx + winW, wy + winH);
        if (night) {
          const lit = (r * 3 + c * 7) % 3 !== 0;
          if (lit) {
            g.addColorStop(0, "#f59e0b");
            g.addColorStop(0.55, "#fde68a");
            g.addColorStop(1, "#d97706");
          } else {
            g.addColorStop(0, "#1e3a5f");
            g.addColorStop(1, "#0f172a");
          }
        } else if (warmWindow) {
          g.addColorStop(0, "#3b7ea8");
          g.addColorStop(0.5, "#6fb3d8");
          g.addColorStop(1, "#2a5d84");
        } else {
          g.addColorStop(0, "#2f74a3");
          g.addColorStop(0.45, "#62b3df");
          g.addColorStop(1, "#265f8a");
        }
        ctx.fillStyle = g;
        ctx.fillRect(wx, wy, winW, winH);

        // Diagonal specular reflection glint
        ctx.fillStyle = night
          ? "rgba(255,255,255,0.12)"
          : "rgba(255,255,255,0.28)";
        ctx.beginPath();
        ctx.moveTo(wx + winW * 0.14, wy);
        ctx.lineTo(wx + winW * 0.36, wy);
        ctx.lineTo(wx + winW * 0.1, wy + winH);
        ctx.lineTo(wx, wy + winH * 0.68);
        ctx.closePath();
        ctx.fill();

        // Dark mullion frame & cross-bar
        ctx.strokeStyle = "#334155";
        ctx.lineWidth = Math.max(1.5, w * 0.004);
        ctx.strokeRect(wx, wy, winW, winH);
        ctx.beginPath();
        ctx.moveTo(wx + winW / 2, wy);
        ctx.lineTo(wx + winW / 2, wy + winH);
        ctx.moveTo(wx, wy + winH * 0.56);
        ctx.lineTo(wx + winW, wy + winH * 0.56);
        ctx.stroke();

        // Window sill ledge
        ctx.fillStyle = "#e2e8f0";
        ctx.fillRect(wx - 3, wy + winH + 1, winW + 6, Math.max(3, rowH * 0.05));
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.encoding = THREE.sRGBEncoding;
    tex.anisotropy = 4;
    tex.userData = { sharedAsset: true };
    TEXTURE_CACHE.set(key, tex);
    return tex;
  }

  /* Terracotta-brick & cream horizontal-banded facade texture (AITM / Angadi College) */
  function createTerracottaBandTexture(opts = {}) {
    const rows = Math.max(2, opts.rows || 4);
    const cols = Math.max(2, opts.cols || 6);
    const night = Boolean(opts.night);
    const key = `terracotta-band:${cols}x${rows}:${night ? 1 : 0}`;
    if (TEXTURE_CACHE.has(key)) return TEXTURE_CACHE.get(key);

    const w = 512;
    const h = 512;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");

    // Warm cream/ivory stucco base
    ctx.fillStyle = "#efe5d1";
    ctx.fillRect(0, 0, w, h);

    const rng = seededRand(hashSeed(key));
    const colW = w / cols;
    const rowH = h / rows;
    const bandH = Math.max(10, rowH * 0.28);

    // Paint vertical terracotta-brick wall strips per floor bay
    for (let r = 0; r < rows; r++) {
      const fy = r * rowH;

      // Crisp cream horizontal floor slab band
      ctx.fillStyle = "#f2ead8";
      ctx.fillRect(0, fy, w, bandH);
      // Thin underside shadow lip on horizontal slab
      ctx.fillStyle = "rgba(88, 52, 34, 0.22)";
      ctx.fillRect(0, fy + bandH - 3, w, 3);

      const bayY = fy + bandH;
      const bayH = rowH - bandH;

      // Warm terracotta brick infill across the bay row
      ctx.fillStyle = "#af5c42";
      ctx.fillRect(0, bayY, w, bayH);

      // Subtle brick courses & tonal warmth
      for (let by = bayY; by < bayY + bayH; by += 8) {
        ctx.fillStyle =
          rng() > 0.5 ? "rgba(130, 56, 36, 0.20)" : "rgba(225, 160, 128, 0.14)";
        ctx.fillRect(0, by, w, 4);
      }
      ctx.strokeStyle = "rgba(92, 42, 26, 0.18)";
      ctx.lineWidth = 1;
      for (let by = bayY + 8; by < bayY + bayH; by += 10) {
        ctx.beginPath();
        ctx.moveTo(0, by);
        ctx.lineTo(w, by);
        ctx.stroke();
      }

      // Per-bay cream pilaster edge + recessed dark classroom window
      for (let c = 0; c < cols; c++) {
        const fx = c * colW;
        // Narrow cream vertical separator between brick bays
        ctx.fillStyle = "#eee3cc";
        ctx.fillRect(fx, bayY, Math.max(4, colW * 0.09), bayH);

        const winPadX = colW * 0.22;
        const winPadTop = bayH * 0.16;
        const winW = colW - winPadX * 1.85;
        const winH = bayH * 0.68;
        const wx = fx + colW * 0.09 + winPadX * 0.55;
        const wy = bayY + winPadTop;

        // Recessed shadow surround
        ctx.fillStyle = "#6e3222";
        ctx.fillRect(wx - 3, wy - 3, winW + 6, winH + 6);

        // Classroom window glass
        const wg = ctx.createLinearGradient(wx, wy, wx + winW, wy + winH);
        if (night) {
          const lit = (r * 5 + c * 3) % 3 !== 0;
          if (lit) {
            wg.addColorStop(0, "#d97706");
            wg.addColorStop(0.55, "#fde68a");
            wg.addColorStop(1, "#b45309");
          } else {
            wg.addColorStop(0, "#152636");
            wg.addColorStop(1, "#0b1520");
          }
        } else {
          wg.addColorStop(0, "#182b38");
          wg.addColorStop(0.5, "#2b4d60");
          wg.addColorStop(1, "#13212c");
        }
        ctx.fillStyle = wg;
        ctx.fillRect(wx, wy, winW, winH);

        // Subtle daytime sky reflection streak
        if (!night) {
          ctx.fillStyle = "rgba(210, 236, 248, 0.20)";
          ctx.beginPath();
          ctx.moveTo(wx + winW * 0.12, wy);
          ctx.lineTo(wx + winW * 0.36, wy);
          ctx.lineTo(wx + winW * 0.14, wy + winH);
          ctx.lineTo(wx, wy + winH * 0.72);
          ctx.closePath();
          ctx.fill();
        }

        // Window frame mullions
        ctx.strokeStyle = "#dfd5be";
        ctx.lineWidth = Math.max(1.5, w * 0.0035);
        ctx.strokeRect(wx, wy, winW, winH);
        ctx.beginPath();
        ctx.moveTo(wx + winW / 2, wy);
        ctx.lineTo(wx + winW / 2, wy + winH);
        ctx.moveTo(wx, wy + winH * 0.62);
        ctx.lineTo(wx + winW, wy + winH * 0.62);
        ctx.stroke();

        // Thin cream sill below window
        ctx.fillStyle = "#efe5d1";
        ctx.fillRect(wx - 3, wy + winH + 1, winW + 6, Math.max(3, bayH * 0.06));
      }
    }

    // Top parapet cream cap stripe
    ctx.fillStyle = "#f2ead8";
    ctx.fillRect(0, 0, w, Math.max(14, rowH * 0.22));
    // Bottom plinth shadow
    ctx.fillStyle = "rgba(72, 42, 26, 0.18)";
    ctx.fillRect(0, h - 8, w, 8);

    const tex = new THREE.CanvasTexture(canvas);
    tex.encoding = THREE.sRGBEncoding;
    tex.anisotropy = 4;
    tex.userData = { sharedAsset: true };
    TEXTURE_CACHE.set(key, tex);
    return tex;
  }

  /* Deep blue-teal reflective glass curtain wall texture (AITM center bridge) */
  function createCurtainWallTexture(opts = {}) {
    const rows = Math.max(2, opts.rows || 3);
    const cols = Math.max(4, opts.cols || 14);
    const night = Boolean(opts.night);
    const key = `curtain-wall:${cols}x${rows}:${night ? 1 : 0}`;
    if (TEXTURE_CACHE.has(key)) return TEXTURE_CACHE.get(key);

    const w = 512;
    const h = 256;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");

    // Base deep blue-teal structural glass gradient
    const bg = ctx.createLinearGradient(0, 0, w, h);
    if (night) {
      bg.addColorStop(0, "#0b2430");
      bg.addColorStop(0.5, "#103242");
      bg.addColorStop(1, "#081b24");
    } else {
      bg.addColorStop(0, "#103b49");
      bg.addColorStop(0.32, "#1f6174");
      bg.addColorStop(0.55, "#175061");
      bg.addColorStop(0.82, "#246c7f");
      bg.addColorStop(1, "#0d323e");
    }
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle soft sky reflection bands (day) or glowing labs (night)
    const colW = w / cols;
    const rowH = h / rows;
    if (night) {
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if ((r * 7 + c * 3) % 4 === 0) {
            ctx.fillStyle = "rgba(251, 191, 36, 0.38)";
            ctx.fillRect(c * colW + 2, r * rowH + 6, colW - 4, rowH - 12);
          } else if ((r + c * 5) % 5 === 0) {
            ctx.fillStyle = "rgba(186, 230, 253, 0.16)";
            ctx.fillRect(c * colW + 2, r * rowH + 6, colW - 4, rowH - 12);
          }
        }
      }
    } else {
      // Diagonal cloud/sky reflection streaks matching real glass bridge
      ctx.fillStyle = "rgba(186, 230, 244, 0.16)";
      ctx.beginPath();
      ctx.moveTo(w * 0.08, 0);
      ctx.lineTo(w * 0.34, 0);
      ctx.lineTo(w * 0.22, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = "rgba(220, 244, 252, 0.13)";
      ctx.beginPath();
      ctx.moveTo(w * 0.48, 0);
      ctx.lineTo(w * 0.72, 0);
      ctx.lineTo(w * 0.56, h);
      ctx.lineTo(w * 0.36, h);
      ctx.closePath();
      ctx.fill();

      // Subtle horizon darkening along lower half
      const hg = ctx.createLinearGradient(0, h * 0.45, 0, h);
      hg.addColorStop(0, "rgba(8, 28, 36, 0)");
      hg.addColorStop(1, "rgba(8, 28, 36, 0.36)");
      ctx.fillStyle = hg;
      ctx.fillRect(0, h * 0.45, w, h * 0.55);
    }

    // Horizontal dark spandrel bands between floors
    for (let r = 0; r <= rows; r++) {
      const y = r * rowH;
      ctx.fillStyle = "#0a222c";
      ctx.fillRect(0, y - 3, w, r === 0 || r === rows ? 8 : 7);
      ctx.fillStyle = "rgba(130, 185, 200, 0.40)";
      ctx.fillRect(0, y + 4, w, 1.5);
    }

    // Crisp vertical aluminium mullions
    for (let c = 0; c <= cols; c++) {
      const x = c * colW;
      ctx.fillStyle = "#0c2833";
      ctx.fillRect(x - 1.5, 0, 3, h);
      ctx.fillStyle = "rgba(160, 210, 224, 0.32)";
      ctx.fillRect(x + 1.5, 0, 1, h);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.encoding = THREE.sRGBEncoding;
    tex.anisotropy = 4;
    tex.userData = { sharedAsset: true };
    TEXTURE_CACHE.set(key, tex);
    return tex;
  }

  function createSignTexture(text, bgColor, textColor, borderColor) {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 112;
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = bgColor || "#0e2240";
    ctx.fillRect(0, 0, 512, 112);

    ctx.strokeStyle = borderColor || "#e3b55b";
    ctx.lineWidth = 6;
    ctx.strokeRect(6, 6, 500, 100);

    ctx.fillStyle = textColor || "#f8fafc";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const label = String(text || "3D ULPIN").toUpperCase();
    const fontSize = label.length > 22 ? 24 : label.length > 16 ? 30 : 36;
    ctx.font = `700 ${fontSize}px Georgia, "DM Sans", sans-serif`;
    ctx.fillText(label.slice(0, 28), 256, 57);

    const tex = new THREE.CanvasTexture(canvas);
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  function createBadgeSpriteTexture(text, subText) {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 112;
    const ctx = canvas.getContext("2d");

    ctx.clearRect(0, 0, 512, 112);
    // Pill rounded box
    const x = 16;
    const y = 14;
    const w = 480;
    const h = 84;
    const r = 20;
    ctx.fillStyle = "rgba(9, 41, 74, 0.90)";
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = "#e3b55b";
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const title = String(text || "").slice(0, 44);
    let fontSize = title.length > 32 ? 18 : title.length > 24 ? 21 : 24;
    ctx.font = `700 ${fontSize}px "DM Sans", sans-serif`;
    while (fontSize > 14 && ctx.measureText(title).width > 444) {
      fontSize -= 1;
      ctx.font = `700 ${fontSize}px "DM Sans", sans-serif`;
    }
    ctx.fillText(title, 256, subText ? 44 : 56);

    if (subText) {
      ctx.fillStyle = "#cbd5e1";
      ctx.font = '600 18px "DM Sans", sans-serif';
      ctx.fillText(String(subText).slice(0, 40), 256, 74);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  function createDimensionTexture(label) {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
    ctx.fillRect(14, 10, 228, 44);
    ctx.strokeStyle = "#e3b55b";
    ctx.lineWidth = 3;
    ctx.strokeRect(14, 10, 228, 44);
    ctx.fillStyle = "#f8fafc";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = '700 24px "DM Sans", sans-serif';
    ctx.fillText(String(label), 128, 33);

    const tex = new THREE.CanvasTexture(canvas);
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  function createRadialShadowTexture() {
    const key = "ground-radial-shadow";
    if (TEXTURE_CACHE.has(key)) return TEXTURE_CACHE.get(key);
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext("2d");
    const grad = ctx.createRadialGradient(64, 64, 10, 64, 64, 62);
    grad.addColorStop(0, "rgba(15, 23, 42, 0.34)");
    grad.addColorStop(0.65, "rgba(15, 23, 42, 0.14)");
    grad.addColorStop(1, "rgba(15, 23, 42, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(canvas);
    tex.userData = { sharedAsset: true };
    TEXTURE_CACHE.set(key, tex);
    return tex;
  }

  /* ==================== BASIC PRIMITIVE HELPERS ==================== */
  function makeMesh(geo, mat, opts = {}) {
    const mesh = new THREE.Mesh(geo, mat);
    if (opts.x !== undefined || opts.y !== undefined || opts.z !== undefined) {
      mesh.position.set(opts.x || 0, opts.y || 0, opts.z || 0);
    }
    if (opts.ry) mesh.rotation.y = opts.ry;
    if (opts.rx) mesh.rotation.x = opts.rx;
    if (opts.rz) mesh.rotation.z = opts.rz;
    mesh.castShadow = opts.castShadow !== false;
    mesh.receiveShadow = opts.receiveShadow !== false;
    if (opts.floorIndex !== undefined) mesh.userData.floorIndex = opts.floorIndex;
    if (opts.baseY !== undefined) mesh.userData.baseY = opts.baseY;
    return mesh;
  }

  function makeBox(w, h, d, colorOrMat, opts = {}) {
    const geo = new THREE.BoxGeometry(w, h, d);
    const mat =
      colorOrMat && colorOrMat.isMaterial
        ? colorOrMat
        : new THREE.MeshStandardMaterial({
            color: colorOrMat,
            roughness: opts.roughness !== undefined ? opts.roughness : 0.72,
            metalness: opts.metalness !== undefined ? opts.metalness : 0.0,
          });
    return makeMesh(geo, mat, opts);
  }

  function makeCyl(rt, rb, h, segs, colorOrMat, opts = {}) {
    const geo = new THREE.CylinderGeometry(rt, rb, h, segs);
    const mat =
      colorOrMat && colorOrMat.isMaterial
        ? colorOrMat
        : new THREE.MeshStandardMaterial({
            color: colorOrMat,
            roughness: opts.roughness !== undefined ? opts.roughness : 0.65,
            metalness: opts.metalness !== undefined ? opts.metalness : 0.0,
          });
    return makeMesh(geo, mat, opts);
  }

  function addGroundShadow(root, rx, rz, y = 0.012) {
    const geo = new THREE.PlaneGeometry(rx * 2, rz * 2);
    const mat = new THREE.MeshBasicMaterial({
      map: createRadialShadowTexture(),
      transparent: true,
      depthWrite: false,
    });
    const m = new THREE.Mesh(geo, mat);
    m.rotation.x = -Math.PI / 2;
    m.position.y = y;
    m.renderOrder = 1;
    root.add(m);
    return m;
  }

  function createFloatingLabel(title, subTitle, yPos) {
    const spriteMat = new THREE.SpriteMaterial({
      map: createBadgeSpriteTexture(title, subTitle),
      transparent: true,
      depthTest: false,
    });
    const sprite = new THREE.Sprite(spriteMat);
    sprite.position.set(0, yPos || 7.2, 0);
    sprite.scale.set(6.2, 1.36, 1);
    sprite.renderOrder = 10;
    return sprite;
  }

  /* ==================== 1. setupLighting ==================== */
  function setupLighting(scene, renderer, opts = {}) {
    const night = Boolean(opts.night);
    const lowDetail = Boolean(opts.lowDetail);

    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = night ? 1.05 : 1.08;
    renderer.shadowMap.enabled = !lowDetail;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowDetail ? 1.5 : 2));

    // Remove previous setup lights if re-applying Day/Night
    for (let i = scene.children.length - 1; i >= 0; i--) {
      const c = scene.children[i];
      if (c.userData && c.userData.isRealisticLight) {
        scene.remove(c);
      }
    }

    scene.background = createSkyTexture(night);
    scene.fog = new THREE.Fog(night ? 0x102846 : 0xd9eefb, 36, 115);

    const hemi = new THREE.HemisphereLight(
      night ? 0x6488b8 : 0xeaf6ff,
      night ? 0x1e293b : 0x8fb87a,
      night ? 0.58 : 0.85
    );
    hemi.userData.isRealisticLight = true;
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(
      night ? 0x93c5fd : 0xfff5e4,
      night ? 0.65 : 1.18
    );
    sun.position.set(18, 26, 16);
    if (!lowDetail) {
      sun.castShadow = true;
      sun.shadow.mapSize.width = 1024;
      sun.shadow.mapSize.height = 1024;
      sun.shadow.camera.near = 4;
      sun.shadow.camera.far = 75;
      sun.shadow.camera.left = -22;
      sun.shadow.camera.right = 22;
      sun.shadow.camera.top = 22;
      sun.shadow.camera.bottom = -22;
      sun.shadow.bias = -0.0005;
    }
    sun.userData.isRealisticLight = true;
    scene.add(sun);

    const fill = new THREE.DirectionalLight(
      night ? 0x38bdf8 : 0xdbeafe,
      night ? 0.25 : 0.35
    );
    fill.position.set(-16, 12, -14);
    fill.userData.isRealisticLight = true;
    scene.add(fill);

    return { hemi, sun, fill };
  }

  /* ==================== 2. setupControls ==================== */
  function setupControls(canvas, camera, opts = {}) {
    const initial = {
      target: new THREE.Vector3(...(opts.target || [0, 2.5, 0])),
      radius: opts.radius || 18,
      theta: opts.theta !== undefined ? opts.theta : 0.28,
      phi: opts.phi !== undefined ? opts.phi : 1.18,
    };

    const state = {
      target: initial.target.clone(),
      goalTarget: initial.target.clone(),
      radius: initial.radius,
      goalRadius: initial.radius,
      minRadius: opts.minRadius || 6,
      maxRadius: opts.maxRadius || 48,
      theta: initial.theta,
      goalTheta: initial.theta,
      phi: initial.phi,
      goalPhi: initial.phi,
      autoRotate: opts.autoRotate !== false && !prefersReducedMotion(),
      autoRotateSpeed: opts.autoRotateSpeed || 0.16,
      isDragging: false,
      lastInteractAt: 0,
      lastX: 0,
      lastY: 0,
      pinchDist: 0,
      disposed: false,
    };

    function applyCameraImmediate() {
      const sinP = Math.sin(state.phi);
      camera.position.set(
        state.target.x + state.radius * sinP * Math.sin(state.theta),
        state.target.y + state.radius * Math.cos(state.phi),
        state.target.z + state.radius * sinP * Math.cos(state.theta)
      );
      camera.lookAt(state.target);
    }

    function update(dt) {
      if (state.disposed) return;
      const now = performance.now();
      const idlePaused = state.isDragging || now - state.lastInteractAt < 2200;
      if (state.autoRotate && !idlePaused && !prefersReducedMotion()) {
        state.goalTheta += state.autoRotateSpeed * Math.min(dt, 0.08);
      }

      const damp = prefersReducedMotion() ? 1 : Math.min(1, dt * 8.5);
      state.theta += (state.goalTheta - state.theta) * damp;
      state.phi += (state.goalPhi - state.phi) * damp;
      state.radius += (state.goalRadius - state.radius) * damp;
      state.target.lerp(state.goalTarget, damp);

      applyCameraImmediate();
    }

    function setTarget(x, y, z) {
      state.goalTarget.set(x, y, z);
    }

    function reset(custom) {
      const c = custom || {};
      if (c.target) state.goalTarget.set(...c.target);
      else state.goalTarget.copy(initial.target);
      state.goalRadius = c.radius !== undefined ? c.radius : initial.radius;
      state.goalTheta = c.theta !== undefined ? c.theta : initial.theta;
      state.goalPhi = c.phi !== undefined ? c.phi : initial.phi;
      if (prefersReducedMotion()) {
        state.target.copy(state.goalTarget);
        state.radius = state.goalRadius;
        state.theta = state.goalTheta;
        state.phi = state.goalPhi;
        applyCameraImmediate();
      }
    }

    function onMouseDown(e) {
      state.isDragging = true;
      state.lastInteractAt = performance.now();
      state.lastX = e.clientX;
      state.lastY = e.clientY;
    }

    function onMouseMove(e) {
      if (!state.isDragging) return;
      state.lastInteractAt = performance.now();
      const dx = e.clientX - state.lastX;
      const dy = e.clientY - state.lastY;
      state.lastX = e.clientX;
      state.lastY = e.clientY;
      state.goalTheta -= dx * 0.008;
      state.goalPhi = Math.max(0.28, Math.min(1.46, state.goalPhi - dy * 0.007));
    }

    function onMouseUp() {
      state.isDragging = false;
    }

    function onWheel(e) {
      e.preventDefault();
      state.lastInteractAt = performance.now();
      state.goalRadius = Math.max(
        state.minRadius,
        Math.min(state.maxRadius, state.goalRadius + e.deltaY * 0.016)
      );
    }

    function onTouchStart(e) {
      state.lastInteractAt = performance.now();
      if (e.touches.length === 1) {
        state.isDragging = true;
        state.lastX = e.touches[0].clientX;
        state.lastY = e.touches[0].clientY;
      } else if (e.touches.length === 2) {
        state.isDragging = false;
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        state.pinchDist = Math.hypot(dx, dy);
      }
    }

    function onTouchMove(e) {
      state.lastInteractAt = performance.now();
      if (e.touches.length === 1 && state.isDragging) {
        const dx = e.touches[0].clientX - state.lastX;
        const dy = e.touches[0].clientY - state.lastY;
        state.lastX = e.touches[0].clientX;
        state.lastY = e.touches[0].clientY;
        state.goalTheta -= dx * 0.009;
        state.goalPhi = Math.max(0.28, Math.min(1.46, state.goalPhi - dy * 0.007));
      } else if (e.touches.length === 2 && state.pinchDist > 0) {
        e.preventDefault();
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.hypot(dx, dy);
        const delta = state.pinchDist - dist;
        state.pinchDist = dist;
        state.goalRadius = Math.max(
          state.minRadius,
          Math.min(state.maxRadius, state.goalRadius + delta * 0.045)
        );
      }
    }

    function onTouchEnd() {
      state.isDragging = false;
      state.pinchDist = 0;
    }

    canvas.addEventListener("mousedown", onMouseDown);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("touchstart", onTouchStart, { passive: true });
    canvas.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", onTouchEnd);

    applyCameraImmediate();

    return {
      state,
      update,
      reset,
      setTarget,
      setAutoRotate(val) {
        state.autoRotate = Boolean(val) && !prefersReducedMotion();
      },
      dispose() {
        state.disposed = true;
        canvas.removeEventListener("mousedown", onMouseDown);
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", onMouseUp);
        canvas.removeEventListener("wheel", onWheel);
        canvas.removeEventListener("touchstart", onTouchStart);
        canvas.removeEventListener("touchmove", onTouchMove);
        window.removeEventListener("touchend", onTouchEnd);
      },
    };
  }

  /* ==================== ENVIRONMENT PRIMITIVES ==================== */
  function addLayeredTree(group, x, z, scale = 1, lowDetail = false) {
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0xa4805c, roughness: 0.9 });
    const trunk = makeCyl(0.11 * scale, 0.16 * scale, 1.3 * scale, lowDetail ? 6 : 8, trunkMat, {
      x,
      y: 0.65 * scale,
      z,
    });
    group.add(trunk);

    const greens = [0x6bb85c, 0x7fd06f, 0x5ca44e];
    const blobs = lowDetail ? 2 : 3;
    const offsets = [
      { ox: 0, oy: 1.55, oz: 0, r: 0.88 },
      { ox: 0.25, oy: 2.15, oz: -0.1, r: 0.68 },
      { ox: -0.22, oy: 2.58, oz: 0.08, r: 0.52 },
    ];
    for (let i = 0; i < blobs; i++) {
      const o = offsets[i];
      const geo = sharedGeo(`ico-tree-${i}-${lowDetail ? 0 : 1}`, () =>
        new THREE.IcosahedronGeometry(o.r, lowDetail ? 0 : 1)
      );
      const mat = new THREE.MeshStandardMaterial({
        color: greens[i % greens.length],
        roughness: 0.84,
      });
      const m = makeMesh(geo, mat, {
        x: x + o.ox * scale,
        y: o.oy * scale,
        z: z + o.oz * scale,
      });
      m.scale.setScalar(scale);
      group.add(m);
    }
  }

  function addHedgeSphere(group, x, y, z, r = 0.28) {
    const geo = sharedGeo("hedge-sphere", () => new THREE.IcosahedronGeometry(1, 1));
    const mat = new THREE.MeshStandardMaterial({ color: 0x458548, roughness: 0.88 });
    const m = makeMesh(geo, mat, { x, y, z });
    m.scale.setScalar(r);
    group.add(m);
  }

  function addLampPost(group, x, z, h = 2.1, night = false) {
    const poleMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.45,
      metalness: 0.45,
    });
    group.add(makeCyl(0.055, 0.075, h, 8, poleMat, { x, y: h / 2, z }));
    group.add(makeBox(0.22, 0.08, 0.22, poleMat, { x, y: 0.04, z }));

    const globeGeo = sharedGeo("lamp-globe", () => new THREE.SphereGeometry(0.14, 10, 10));
    const globeMat = new THREE.MeshStandardMaterial({
      color: night ? 0xfef3c7 : 0xf8fafc,
      emissive: night ? 0xfde047 : 0xe2e8f0,
      emissiveIntensity: night ? 1.15 : 0.22,
      roughness: 0.2,
    });
    group.add(makeMesh(globeGeo, globeMat, { x, y: h + 0.1, z, castShadow: false }));
  }

  function addFlagPole(group, x, z, h = 3.8, flagColor = 0xe8c24a) {
    const metal = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.35,
      metalness: 0.6,
    });
    group.add(makeCyl(0.045, 0.06, h, 8, metal, { x, y: h / 2, z }));
    const finial = new THREE.MeshStandardMaterial({
      color: 0xe3b55b,
      roughness: 0.3,
      metalness: 0.65,
    });
    group.add(
      makeMesh(sharedGeo("flag-finial", () => new THREE.SphereGeometry(0.08, 8, 8)), finial, {
        x,
        y: h + 0.06,
        z,
      })
    );
    const flag = makeBox(1.05, 0.56, 0.04, flagColor, {
      x: x + 0.55,
      y: h - 0.34,
      z,
      roughness: 0.6,
    });
    flag.userData.isFlagBanner = true;
    group.add(flag);
  }

  function addCar(group, x, z, color, ry = 0) {
    const car = new THREE.Group();
    const paint = new THREE.MeshStandardMaterial({
      color: color || 0x1d4ed8,
      roughness: 0.32,
      metalness: 0.35,
    });
    const glass = new THREE.MeshStandardMaterial({
      color: 0x93c5fd,
      roughness: 0.15,
      metalness: 0.3,
    });
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
    car.add(makeBox(1.75, 0.44, 0.86, paint, { y: 0.34 }));
    car.add(makeBox(0.95, 0.34, 0.76, glass, { x: -0.05, y: 0.68 }));
    [
      [-0.54, 0.44],
      [0.54, 0.44],
      [-0.54, -0.44],
      [0.54, -0.44],
    ].forEach(([wx, wz]) => {
      car.add(
        makeCyl(0.16, 0.16, 0.12, 10, wheelMat, { x: wx, y: 0.16, z: wz, rx: Math.PI / 2 })
      );
    });
    car.position.set(x, 0, z);
    car.rotation.y = ry;
    group.add(car);
  }

  function addSolarArray(group, x, y, z, cols = 3, rows = 2) {
    const panelMat = new THREE.MeshStandardMaterial({
      color: 0x1e3a8a,
      roughness: 0.25,
      metalness: 0.45,
    });
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const px = x + (c - (cols - 1) / 2) * 0.96;
        const pz = z + (r - (rows - 1) / 2) * 0.68;
        const panel = makeBox(0.84, 0.05, 0.56, panelMat, {
          x: px,
          y: y + 0.16,
          z: pz,
          rx: 0.32,
        });
        group.add(panel);
      }
    }
  }

  /* ==================== 3. buildEnvironment ==================== */
  function buildEnvironment(root, opts = {}) {
    const lowDetail = Boolean(opts.lowDetail);
    const night = Boolean(opts.night);
    const size = opts.size || 32;
    const roadZ = opts.roadZ !== undefined ? opts.roadZ : size * 0.38;

    const grassMat = new THREE.MeshStandardMaterial({
      map: createGrassTexture(opts.grassVariant || "campus"),
      roughness: 0.94,
    });
    const lawn = makeBox(size, 0.18, size * 0.85, grassMat, {
      y: -0.09,
      castShadow: false,
      receiveShadow: true,
    });
    root.add(lawn);

    if (opts.withRoad !== false) {
      const roadMat = new THREE.MeshStandardMaterial({
        map: createAsphaltTexture(),
        roughness: 0.85,
      });
      root.add(
        makeBox(size, 0.06, 3.2, roadMat, {
          y: 0.02,
          z: roadZ,
          castShadow: false,
          receiveShadow: true,
        })
      );
    }

    if (opts.withPlaza) {
      const pavingMat = new THREE.MeshStandardMaterial({
        map: createPavingTexture(),
        roughness: 0.82,
      });
      const curbMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.78 });
      // Central paved plaza
      root.add(
        makeBox(6.8, 0.08, 7.6, pavingMat, {
          y: 0.04,
          z: 5.4,
          castShadow: false,
          receiveShadow: true,
        })
      );
      root.add(makeBox(0.24, 0.11, 7.6, curbMat, { x: -3.52, y: 0.055, z: 5.4, castShadow: false }));
      root.add(makeBox(0.24, 0.11, 7.6, curbMat, { x: 3.52, y: 0.055, z: 5.4, castShadow: false }));
      // Front walkway across lawns
      root.add(
        makeBox(size * 0.86, 0.07, 1.4, pavingMat, {
          y: 0.035,
          z: 1.9,
          castShadow: false,
          receiveShadow: true,
        })
      );
    }

    if (!opts.skipTrees) {
      const treeCount = lowDetail ? 4 : 8;
      const coords = [
        [-10.2, 4.8, 1.05],
        [-7.2, 6.2, 0.92],
        [7.4, 5.8, 0.95],
        [10.4, 4.6, 1.12],
        [-12.0, 0.6, 0.88],
        [12.2, 0.9, 0.95],
        [-8.8, -5.2, 0.9],
        [9.4, -4.8, 0.98],
      ];
      for (let i = 0; i < Math.min(treeCount, coords.length); i++) {
        const [tx, tz, ts] = coords[i];
        addLayeredTree(root, tx, tz, ts, lowDetail);
      }
    }

    if (opts.withLamps) {
      [
        [-3.25, 4.2],
        [3.25, 4.2],
        [-3.25, 6.6],
        [3.25, 6.6],
      ].forEach(([lx, lz]) => addLampPost(root, lx, lz, 2.05, night));
    }
  }

  /* ==================== HELPER: WING WITH FACADE TEXTURE ==================== */
  function buildTexturedBlock(opts) {
    const {
      w,
      h,
      d,
      x = 0,
      y = 0,
      z = 0,
      ry = 0,
      wallHex = "#eceae2",
      rows = 4,
      cols = 6,
      night = false,
      warmWindow = false,
      parapet = true,
      roofColor = 0xe7e5de,
    } = opts;

    const grp = new THREE.Group();
    const frontMat = new THREE.MeshStandardMaterial({
      map: createFacadeTexture({ wallHex, rows, cols, night, warmWindow }),
      roughness: 0.42,
      metalness: 0.14,
    });
    const sideMat = new THREE.MeshStandardMaterial({
      map: createFacadeTexture({
        wallHex,
        rows,
        cols: Math.max(2, Math.round(cols * (d / w))),
        night,
        warmWindow,
      }),
      roughness: 0.46,
      metalness: 0.1,
    });
    const topMat = new THREE.MeshStandardMaterial({
      color: roofColor,
      roughness: 0.8,
    });

    const materials = [sideMat, sideMat, topMat, topMat, frontMat, frontMat];
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), materials);
    body.position.y = h / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    grp.add(body);

    // Subtle ground plinth & cornice overhang
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.65 });
    grp.add(makeBox(w + 0.16, 0.22, d + 0.16, trimMat, { y: 0.11 }));
    grp.add(makeBox(w + 0.36, 0.24, d + 0.36, trimMat, { y: h + 0.12 }));

    if (parapet) {
      const pMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.72 });
      const pH = 0.26;
      const t = 0.14;
      grp.add(makeBox(w + 0.32, pH, t, pMat, { y: h + 0.24 + pH / 2, z: d / 2 + 0.08 }));
      grp.add(makeBox(w + 0.32, pH, t, pMat, { y: h + 0.24 + pH / 2, z: -d / 2 - 0.08 }));
      grp.add(makeBox(t, pH, d + 0.16, pMat, { x: -w / 2 - 0.08, y: h + 0.24 + pH / 2 }));
      grp.add(makeBox(t, pH, d + 0.16, pMat, { x: w / 2 + 0.08, y: h + 0.24 + pH / 2 }));
    }

    grp.position.set(x, y, z);
    grp.rotation.y = ry;
    return grp;
  }

  /* ==================== 4. buildCollege (ANGADI COLLEGE / AITM) ==================== */
  function buildTerracottaWing(opts) {
    const {
      w,
      h,
      d,
      x = 0,
      y = 0,
      z = 0,
      ry = 0,
      rows = 4,
      cols = 5,
      night = false,
    } = opts;

    const grp = new THREE.Group();
    const frontMat = new THREE.MeshStandardMaterial({
      map: createTerracottaBandTexture({ rows, cols, night }),
      roughness: 0.62,
      metalness: 0.06,
    });
    const sideMat = new THREE.MeshStandardMaterial({
      map: createTerracottaBandTexture({
        rows,
        cols: Math.max(2, Math.round(cols * (d / w))),
        night,
      }),
      roughness: 0.66,
      metalness: 0.04,
    });
    const topMat = new THREE.MeshStandardMaterial({
      color: 0xdccfb9,
      roughness: 0.85,
    });

    const body = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      [sideMat, sideMat, topMat, topMat, frontMat, frontMat]
    );
    body.position.y = h / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    grp.add(body);

    // Cream ground plinth & clean flat parapet coping (no dome, no HVAC clutter)
    const creamMat = new THREE.MeshStandardMaterial({ color: 0xf1e7d3, roughness: 0.72 });
    const terracottaMat = new THREE.MeshStandardMaterial({ color: 0xa45139, roughness: 0.78 });

    grp.add(makeBox(w + 0.16, 0.22, d + 0.16, creamMat, { y: 0.11 }));
    grp.add(makeBox(w + 0.26, 0.22, d + 0.26, creamMat, { y: h + 0.11 }));

    const pH = 0.28;
    const t = 0.14;
    grp.add(makeBox(w + 0.22, pH, t, creamMat, { y: h + 0.22 + pH / 2, z: d / 2 + 0.05 }));
    grp.add(makeBox(w + 0.22, pH, t, creamMat, { y: h + 0.22 + pH / 2, z: -d / 2 - 0.05 }));
    grp.add(makeBox(t, pH, d + 0.14, creamMat, { x: -w / 2 - 0.05, y: h + 0.22 + pH / 2 }));
    grp.add(makeBox(t, pH, d + 0.14, creamMat, { x: w / 2 + 0.05, y: h + 0.22 + pH / 2 }));
    // Subtle dark-terracotta parapet cap edge
    grp.add(makeBox(w + 0.26, 0.06, 0.18, terracottaMat, { y: h + 0.52, z: d / 2 + 0.05 }));

    grp.position.set(x, y, z);
    grp.rotation.y = ry;
    return grp;
  }

  function addPalmTree(group, x, z, h = 3.2, lowDetail = false) {
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x7a5c43, roughness: 0.92 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x2f6e3a, roughness: 0.78 });
    const leafLightMat = new THREE.MeshStandardMaterial({ color: 0x438a49, roughness: 0.76 });

    const trunk = makeCyl(0.065, 0.11, h, lowDetail ? 6 : 8, trunkMat, {
      x,
      y: h / 2,
      z,
    });
    group.add(trunk);

    const frondCount = lowDetail ? 5 : 7;
    for (let i = 0; i < frondCount; i++) {
      const ang = (i / frondCount) * Math.PI * 2;
      const frond = new THREE.Mesh(
        sharedGeo("palm-frond", () => new THREE.BoxGeometry(0.18, 0.06, 1.32)),
        i % 2 === 0 ? leafMat : leafLightMat
      );
      frond.position.set(
        x + Math.sin(ang) * 0.52,
        h + 0.06,
        z + Math.cos(ang) * 0.52
      );
      frond.rotation.y = ang;
      frond.rotation.x = 0.42;
      frond.castShadow = !lowDetail;
      group.add(frond);
    }
  }

  function buildCollege(root, item = {}, opts = {}) {
    const lowDetail = Boolean(opts.lowDetail);
    const night = Boolean(opts.night);
    const floors = Math.max(3, Math.min(7, Number(item.floors || 4)));
    const explodeOffset = Number(opts.explodeOffset || 0);
    const highlightFloor = Number(opts.highlightFloor || 1);

    const floorH = 1.28;
    const rightH = floors * floorH;
    const leftFloors = Math.max(3, floors - 1);
    const leftH = leftFloors * floorH + 0.35;
    const bridgeGroundH = floorH * 1.18;
    const bridgeUpperH = floorH * 2.15;
    const bridgeTopY = bridgeGroundH + bridgeUpperH;

    // Campus Ground, Road, Front Walkway, Plaza & Lamp Posts
    buildEnvironment(root, {
      lowDetail,
      night,
      size: opts.compactEnvironment ? 32 : 38,
      withRoad: !opts.compactEnvironment,
      roadZ: 10.6,
      withPlaza: true,
      withLamps: true,
      skipTrees: true, // Custom AITM campus trees & palms below
    });

    const buildingGroup = new THREE.Group();
    const creamMat = new THREE.MeshStandardMaterial({ color: 0xf1e7d3, roughness: 0.68 });
    const creamDarkMat = new THREE.MeshStandardMaterial({ color: 0xe3d6bd, roughness: 0.72 });
    const terracottaMat = new THREE.MeshStandardMaterial({ color: 0xa45139, roughness: 0.74 });
    const courtyardMat = new THREE.MeshStandardMaterial({ color: 0x993d2d, roughness: 0.76 });
    const fasciaMat = new THREE.MeshStandardMaterial({
      color: 0x2c4b57,
      roughness: 0.45,
      metalness: 0.28,
    });
    const doorMat = new THREE.MeshStandardMaterial({
      color: 0x164e63,
      roughness: 0.22,
      metalness: 0.38,
    });
    const stairwellGlassMat = new THREE.MeshStandardMaterial({
      color: night ? 0xf59e0b : 0x1d3f4d,
      emissive: night ? 0xd97706 : 0x000000,
      emissiveIntensity: night ? 0.45 : 0,
      roughness: 0.22,
      metalness: 0.42,
    });

    // ---- 1. LEFT WING (Terracotta & Cream Banded, Flat Parapet Roof) ----
    buildingGroup.add(
      buildTerracottaWing({
        w: 5.5,
        h: leftH,
        d: 3.1,
        x: -9.35,
        z: -1.45,
        rows: leftFloors,
        cols: 6,
        night,
      })
    );

    // Slightly taller terracotta stair/transition pier between Left Wing & Glass Bridge
    const leftPierH = bridgeTopY + 0.35;
    buildingGroup.add(
      makeBox(1.15, leftPierH, 3.35, terracottaMat, {
        x: -6.15,
        y: leftPierH / 2,
        z: -1.35,
      })
    );
    // Horizontal cream ledges across left pier
    for (let i = 1; i <= 3; i++) {
      buildingGroup.add(
        makeBox(1.22, 0.14, 3.44, creamMat, {
          x: -6.15,
          y: i * (leftPierH / 4),
          z: -1.35,
        })
      );
    }
    buildingGroup.add(
      makeBox(1.24, 0.22, 3.44, creamMat, { x: -6.15, y: leftPierH + 0.11, z: -1.35 })
    );
    buildingGroup.add(
      makeBox(0.32, leftPierH * 0.72, 0.1, stairwellGlassMat, {
        x: -6.15,
        y: leftPierH * 0.5,
        z: 0.34,
      })
    );

    // ---- 2. CENTER GLASS CURTAIN-WALL BRIDGE & OPEN PILLARED PORTICO ----
    const bridgeX = -2.25;
    const bridgeW = 7.15;
    const bridgeD = 3.2;
    const bridgeZ = -1.35;

    // Ground floor raised entrance deck & steps
    buildingGroup.add(
      makeBox(bridgeW + 0.2, 0.14, bridgeD + 1.2, creamMat, {
        x: bridgeX,
        y: 0.07,
        z: bridgeZ + 0.45,
      })
    );
    buildingGroup.add(
      makeBox(bridgeW - 0.6, 0.12, bridgeD + 0.85, creamDarkMat, {
        x: bridgeX,
        y: 0.2,
        z: bridgeZ + 0.35,
      })
    );

    // Deep recessed terracotta-red courtyard back wall inside the portico
    buildingGroup.add(
      makeBox(bridgeW, bridgeGroundH, 0.45, courtyardMat, {
        x: bridgeX,
        y: bridgeGroundH / 2,
        z: bridgeZ - bridgeD / 2 + 0.25,
      })
    );
    // Double glass entrance lobby doors in center back wall
    buildingGroup.add(
      makeBox(2.1, bridgeGroundH * 0.78, 0.14, doorMat, {
        x: bridgeX,
        y: 0.26 + bridgeGroundH * 0.36,
        z: bridgeZ - bridgeD / 2 + 0.52,
      })
    );

    // 6 crisp cream structural columns supporting the glass bridge above
    for (let i = 0; i < 6; i++) {
      const cx = bridgeX - 2.95 + i * 1.18;
      buildingGroup.add(
        makeBox(0.24, bridgeGroundH, 0.24, creamMat, {
          x: cx,
          y: bridgeGroundH / 2,
          z: bridgeZ + bridgeD / 2 - 0.18,
        })
      );
    }

    // Cantilevered cream soffit slab carrying the upper curtain wall
    buildingGroup.add(
      makeBox(bridgeW + 0.12, 0.24, bridgeD + 0.24, creamMat, {
        x: bridgeX,
        y: bridgeGroundH + 0.06,
        z: bridgeZ,
      })
    );

    // Continuous Deep Blue-Teal Reflective Glass Curtain Wall (front & back)
    const curtainMat = new THREE.MeshStandardMaterial({
      map: createCurtainWallTexture({ rows: 2, cols: 14, night }),
      roughness: 0.16,
      metalness: 0.52,
    });
    const bridgeCore = new THREE.Mesh(
      new THREE.BoxGeometry(bridgeW, bridgeUpperH, bridgeD - 0.08),
      [terracottaMat, terracottaMat, fasciaMat, creamMat, curtainMat, curtainMat]
    );
    bridgeCore.position.set(bridgeX, bridgeGroundH + 0.18 + bridgeUpperH / 2 + explodeOffset * 0.4, bridgeZ);
    bridgeCore.castShadow = true;
    bridgeCore.receiveShadow = true;
    buildingGroup.add(bridgeCore);

    // Clean flat dark-teal overhanging fascia roof slab (NO dome, NO spire, NO HVAC boxes!)
    const bridgeRoofY = bridgeGroundH + 0.18 + bridgeUpperH + explodeOffset * 0.7;
    buildingGroup.add(
      makeBox(bridgeW + 0.26, 0.28, bridgeD + 0.32, fasciaMat, {
        x: bridgeX,
        y: bridgeRoofY + 0.14,
        z: bridgeZ + 0.04,
      })
    );
    buildingGroup.add(
      makeBox(bridgeW + 0.22, 0.09, bridgeD + 0.26, creamMat, {
        x: bridgeX,
        y: bridgeRoofY + 0.31,
        z: bridgeZ + 0.02,
      })
    );

    // Subtle crisp college signboard placed neatly on the cream soffit beam above portico
    const signText =
      item.title && !/campus demo/i.test(item.title) ? item.title : "ANGADI COLLEGE";
    const signMat = new THREE.MeshStandardMaterial({
      map: createSignTexture(signText, "#0e2240", "#ffffff", "#e3b55b"),
      roughness: 0.38,
    });
    buildingGroup.add(
      makeMesh(new THREE.BoxGeometry(3.2, 0.46, 0.12), signMat, {
        x: bridgeX,
        y: bridgeGroundH + 0.04,
        z: bridgeZ + bridgeD / 2 + 0.14,
      })
    );

    // ---- 3. RIGHT HERO WING (Longer, Slightly Stepped Forward, Terracotta & Cream) ----
    const rightGroup = new THREE.Group();

    // Proud left-corner stair bay framing the junction with the glass bridge
    const cornerH = rightH + 0.38;
    rightGroup.add(
      makeBox(1.38, cornerH, 3.45, terracottaMat, {
        x: 0.69,
        y: cornerH / 2,
        z: 0,
      })
    );
    rightGroup.add(
      makeBox(0.32, cornerH, 3.56, creamMat, { x: 0.16, y: cornerH / 2, z: 0 })
    );
    rightGroup.add(
      makeBox(0.32, cornerH, 3.56, creamMat, { x: 1.24, y: cornerH / 2, z: 0 })
    );
    rightGroup.add(
      makeBox(1.5, 0.28, 3.6, creamMat, { x: 0.69, y: cornerH + 0.14, z: 0 })
    );
    rightGroup.add(
      makeBox(0.56, cornerH * 0.78, 0.1, stairwellGlassMat, {
        x: 0.7,
        y: cornerH * 0.5,
        z: 1.75,
      })
    );

    // Section A of Right Wing
    rightGroup.add(
      buildTerracottaWing({
        w: 4.55,
        h: rightH,
        d: 3.15,
        x: 3.65,
        z: -0.05,
        rows: floors,
        cols: 5,
        night,
      })
    );

    // Central Cream Vertical Stairwell Shaft separating Sections A & B
    const midShaftH = rightH + 0.16;
    rightGroup.add(
      makeBox(1.06, midShaftH, 3.36, creamMat, {
        x: 6.45,
        y: midShaftH / 2,
        z: 0.02,
      })
    );
    rightGroup.add(
      makeBox(0.46, midShaftH * 0.82, 0.1, stairwellGlassMat, {
        x: 6.45,
        y: midShaftH * 0.5,
        z: 1.72,
      })
    );
    rightGroup.add(
      makeBox(1.2, 0.22, 3.48, creamMat, { x: 6.45, y: midShaftH + 0.11, z: 0.02 })
    );

    // Section B of Right Wing
    rightGroup.add(
      buildTerracottaWing({
        w: 4.75,
        h: rightH,
        d: 3.15,
        x: 9.35,
        z: -0.05,
        rows: floors,
        cols: 5,
        night,
      })
    );

    // Far-right elevated corner rooftop signboard ("AITM") matching the real photo
    const legMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.4,
      metalness: 0.6,
    });
    const signTopY = rightH + 0.5;
    rightGroup.add(makeCyl(0.04, 0.04, 0.55, 6, legMat, { x: 10.65, y: signTopY + 0.27, z: 0.65 }));
    rightGroup.add(makeCyl(0.04, 0.04, 0.55, 6, legMat, { x: 11.45, y: signTopY + 0.27, z: 0.65 }));
    const rooftopSignMat = new THREE.MeshStandardMaterial({
      map: createSignTexture("AITM", "#153d47", "#f8fafc", "#cbd5e1"),
      roughness: 0.35,
    });
    rightGroup.add(
      makeMesh(new THREE.BoxGeometry(1.45, 0.68, 0.14), rooftopSignMat, {
        x: 11.05,
        y: signTopY + 0.82,
        z: 0.65,
      })
    );

    // Slight forward angle matching the real-life campus perspective (anchored at bridge junction)
    rightGroup.position.set(1.15, 0, -0.78);
    rightGroup.rotation.y = -0.06;
    buildingGroup.add(rightGroup);

    // Optional floor highlight ring when user cycles +/- Floor in modal
    if (opts.showFloorHighlight && highlightFloor >= 1 && highlightFloor <= floors) {
      const ringY = (highlightFloor - 1) * floorH + floorH * 0.5;
      const hlMat = new THREE.MeshStandardMaterial({
        color: 0xe3b55b,
        emissive: 0xe3b55b,
        emissiveIntensity: 0.45,
        roughness: 0.4,
      });
      buildingGroup.add(
        makeBox(11.6, 0.09, 3.55, hlMat, {
          x: 6.45,
          y: ringY,
          z: -0.92,
          ry: -0.06,
        })
      );
    }

    // ---- 4. SIGNATURE AITM CAMPUS TREES, PALMS, SHRUBS & FLAGPOLE ----
    // Slender palm trees in front of the center glass curtain wall
    const palmCoords = lowDetail
      ? [
          [-4.8, 2.55, 3.0],
          [0.0, 2.65, 3.2],
        ]
      : [
          [-5.4, 2.65, 3.0],
          [-4.05, 3.15, 3.3],
          [-0.45, 3.05, 3.15],
          [0.75, 2.55, 2.95],
        ];
    palmCoords.forEach(([px, pz, ph]) => addPalmTree(buildingGroup, px, pz, ph, lowDetail));

    // Lush green campus canopy trees framing the lawn & front road edges
    const treeCoords = lowDetail
      ? [
          [-11.8, 4.4, 1.0],
          [11.8, 4.2, 1.02],
          [-8.8, 6.4, 0.95],
          [8.2, 5.8, 0.98],
        ]
      : [
          [-12.2, 4.1, 1.05],
          [-9.6, 6.0, 0.95],
          [-6.4, 6.8, 0.92],
          [4.8, 6.4, 1.0],
          [8.4, 5.8, 1.05],
          [11.9, 4.6, 1.1],
          [-13.0, -0.6, 0.95],
          [13.4, -0.4, 0.98],
          [13.0, -4.4, 0.9],
          [-11.4, -4.8, 0.92],
        ];
    treeCoords.forEach(([tx, tz, ts]) => addLayeredTree(buildingGroup, tx, tz, ts, lowDetail));

    // Low trimmed entrance hedges framing the plaza
    [-5.3, -4.7, 0.45, 1.05].forEach((hx) => addHedgeSphere(buildingGroup, hx, 0.25, 1.45, 0.26));

    // Flagpole left of entrance plaza
    addFlagPole(buildingGroup, -6.9, 3.4, 4.1, 0xe8c24a);

    root.add(buildingGroup);

    if (opts.showLabel) {
      root.add(
        createFloatingLabel(
          "Angadi College Campus",
          `${floors} Floors · 145,000 sq ft`,
          rightH + 2.35
        )
      );
    }
  }

  /* ==================== 5. buildHouse (HOUSE / PG / HOSTEL / APARTMENT) ==================== */
  function resolveBuildingArchetype(item) {
    const raw = `${item.buildingStyle || ""} ${item.buildingType || ""} ${
      item.propertyType || ""
    } ${item.type || ""} ${item.title || ""}`.toLowerCase();
    if (raw.includes("hostel") || raw.includes("dorm")) return "hostel";
    if (raw.includes("apart") || raw.includes("flat")) return "apartment";
    if (raw.includes("pg") || raw.includes("sharing")) return "pg";
    return "house";
  }

  function buildHouse(root, item = {}, opts = {}) {
    const lowDetail = Boolean(opts.lowDetail);
    const night = Boolean(opts.night);
    const arch = resolveBuildingArchetype(item);
    const seed = hashSeed(item.id || item.title || item.ulpin || "house");
    const rng = seededRand(seed);

    const floors = Math.max(
      1,
      Math.min(7, Number(item.floors || (arch === "house" ? 2 : arch === "apartment" ? 4 : 3)))
    );
    const areaSqft = Math.max(600, Number(item.area || 1800));
    const scaleFactor = Math.max(0.88, Math.min(1.25, Math.sqrt(areaSqft / 2200)));
    const explode = Number(opts.explodeOffset || 0);
    const highlightFloor = Number(opts.highlightFloor || 1);

    const palettes = [
      { wall: "#f1efe9", accent: 0x0f766e, roof: 0xb45309 },
      { wall: "#ece8df", accent: 0x1e40af, roof: 0x991b1b },
      { wall: "#eff2f6", accent: 0x0369a1, roof: 0x334155 },
      { wall: "#f5efe6", accent: 0x0f7b6c, roof: 0x7c2d12 },
    ];
    const pal = palettes[seed % palettes.length];
    const accentHex = hexFromNum(pal.accent);

    // Base environment with grass, road, trees
    buildEnvironment(root, {
      lowDetail,
      night,
      size: 28,
      withRoad: true,
      roadZ: 9.2,
      withPlaza: false,
    });

    // Paved residential driveway & compound wall perimeter
    const pavingMat = new THREE.MeshStandardMaterial({
      map: createPavingTexture(),
      roughness: 0.85,
    });
    const wallW = arch === "hostel" || arch === "apartment" ? 13.6 : 11.4;
    const wallD = 12.2;
    root.add(makeBox(wallW, 0.1, wallD, pavingMat, { y: 0.05, z: -0.6, castShadow: false }));
    root.add(makeBox(2.8, 0.08, 4.4, pavingMat, { x: wallW * 0.25, y: 0.04, z: 6.4, castShadow: false }));

    const compMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.8 });
    const postMat = new THREE.MeshStandardMaterial({ color: pal.accent, roughness: 0.65 });
    // Back, left, right compound walls + front gated opening
    root.add(makeBox(wallW, 0.72, 0.18, compMat, { y: 0.36, z: -0.6 - wallD / 2 }));
    root.add(makeBox(0.18, 0.72, wallD, compMat, { x: -wallW / 2, y: 0.36, z: -0.6 }));
    root.add(makeBox(0.18, 0.72, wallD, compMat, { x: wallW / 2, y: 0.36, z: -0.6 }));
    const gateZ = -0.6 + wallD / 2;
    root.add(makeBox(wallW * 0.36, 0.72, 0.18, compMat, { x: -wallW * 0.32, y: 0.36, z: gateZ }));
    root.add(makeBox(wallW * 0.26, 0.72, 0.18, compMat, { x: wallW * 0.37, y: 0.36, z: gateZ }));
    // Gate pillars
    root.add(makeBox(0.32, 1.05, 0.32, postMat, { x: -wallW * 0.13, y: 0.52, z: gateZ }));
    root.add(makeBox(0.32, 1.05, 0.32, postMat, { x: wallW * 0.23, y: 0.52, z: gateZ }));

    // Small lawn strips inside compound
    const gardenMat = new THREE.MeshStandardMaterial({
      map: createGrassTexture("campus"),
      roughness: 0.9,
    });
    root.add(makeBox(3.4, 0.12, 2.5, gardenMat, { x: -wallW * 0.28, y: 0.08, z: 3.6, castShadow: false }));
    addHedgeSphere(root, -wallW * 0.36, 0.36, 4.1, 0.28);
    addHedgeSphere(root, -wallW * 0.2, 0.36, 4.1, 0.28);

    // Dimensions scaled by floor count & area
    const floorH = arch === "house" ? 1.55 : 1.42;
    const bW = (arch === "hostel" ? 8.6 : arch === "apartment" ? 7.6 : arch === "pg" ? 7.2 : 6.2) * scaleFactor;
    const bD = (arch === "hostel" ? 4.4 : 4.2) * scaleFactor;
    const bGroup = new THREE.Group();

    // Stack individual floor blocks cleanly so Explode Floors works smoothly
    const glassRailMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.48,
      roughness: 0.15,
      metalness: 0.25,
    });
    const slabMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.7 });

    for (let f = 0; f < floors; f++) {
      const fy = f * (floorH + explode);
      const isHighlighted = f + 1 === highlightFloor;
      const fMat = new THREE.MeshStandardMaterial({
        map: createFacadeTexture({
          wallHex: pal.wall,
          rows: 1,
          cols: arch === "hostel" ? 7 : arch === "house" ? 4 : 6,
          night,
          warmWindow: arch === "house",
        }),
        roughness: 0.44,
        metalness: 0.12,
        emissive: isHighlighted ? new THREE.Color(pal.accent) : new THREE.Color(0x000000),
        emissiveIntensity: isHighlighted ? 0.1 : 0,
      });
      const sideMat = new THREE.MeshStandardMaterial({
        map: createFacadeTexture({
          wallHex: pal.wall,
          rows: 1,
          cols: 3,
          night,
          warmWindow: arch === "house",
        }),
        roughness: 0.48,
      });
      const fBox = new THREE.Mesh(new THREE.BoxGeometry(bW, floorH, bD), [
        sideMat,
        sideMat,
        slabMat,
        slabMat,
        fMat,
        fMat,
      ]);
      fBox.position.set(0, fy + floorH / 2, -0.8);
      fBox.castShadow = true;
      fBox.receiveShadow = true;
      bGroup.add(fBox);

      // Horizontal cornice trim
      bGroup.add(
        makeBox(bW + 0.22, 0.14, bD + 0.22, slabMat, {
          y: fy + floorH + 0.04,
          z: -0.8,
        })
      );

      // Projecting glass-railed balconies on upper floors
      if (f >= 1) {
        const balW = arch === "house" ? bW * 0.42 : bW * 0.54;
        const balZ = -0.8 + bD / 2 + 0.38;
        bGroup.add(makeBox(balW, 0.1, 0.78, slabMat, { y: fy + 0.05, z: balZ }));
        bGroup.add(makeBox(balW, 0.44, 0.06, glassRailMat, { y: fy + 0.32, z: balZ + 0.35 }));
        bGroup.add(makeBox(balW, 0.05, 0.09, pal.accent, { y: fy + 0.56, z: balZ + 0.35 }));
      }
    }

    // Optional L-wing for Hostels & larger PGs
    if (arch === "hostel" || (arch === "pg" && rng() > 0.35)) {
      const wingH = Math.max(1, floors - 1) * (floorH + explode);
      const wing = buildTexturedBlock({
        w: 3.1,
        h: Math.max(floorH, wingH),
        d: 3.4,
        x: -bW / 2 - 1.15,
        z: 0.45,
        wallHex: pal.wall,
        rows: Math.max(1, floors - 1),
        cols: 3,
        night,
      });
      bGroup.add(wing);
    }

    // Entrance Portico & Main Door on Ground Floor
    const doorZ = -0.8 + bD / 2;
    const doorMat = new THREE.MeshStandardMaterial({ color: 0x3f2a1d, roughness: 0.55 });
    bGroup.add(makeBox(1.2, 1.12, 0.12, doorMat, { y: 0.56, z: doorZ + 0.04 }));
    bGroup.add(makeBox(2.3, 0.16, 1.1, slabMat, { y: floorH * 0.94, z: doorZ + 0.52 }));
    bGroup.add(makeBox(2.5, 0.12, 1.25, slabMat, { y: 0.06, z: doorZ + 0.55 }));
    bGroup.add(makeCyl(0.065, 0.075, floorH * 0.9, 10, slabMat, { x: -0.95, y: floorH * 0.45, z: doorZ + 0.96 }));
    bGroup.add(makeCyl(0.065, 0.075, floorH * 0.9, 10, slabMat, { x: 0.95, y: floorH * 0.45, z: doorZ + 0.96 }));

    // Roof style: Pitched terracotta/slate hip roof for Houses, Flat parapet + HVAC/Tank/Solar for PG/Hostel/Apartment
    const topY = floors * (floorH + explode);
    if (arch === "house" && floors <= 3) {
      const roofGeo = new THREE.ConeGeometry(Math.max(bW, bD) * 0.78, 1.65, 4);
      const roofMat = new THREE.MeshStandardMaterial({ color: pal.roof, roughness: 0.68 });
      const roof = makeMesh(roofGeo, roofMat, {
        y: topY + 0.88,
        z: -0.8,
        ry: Math.PI / 4,
      });
      roof.scale.set(bW / Math.max(bW, bD), 1, bD / Math.max(bW, bD));
      bGroup.add(roof);
    } else {
      // Parapet wall
      const pMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.7 });
      bGroup.add(makeBox(bW + 0.2, 0.3, 0.14, pMat, { y: topY + 0.2, z: -0.8 + bD / 2 }));
      bGroup.add(makeBox(bW + 0.2, 0.3, 0.14, pMat, { y: topY + 0.2, z: -0.8 - bD / 2 }));
      bGroup.add(makeBox(0.14, 0.3, bD, pMat, { x: -bW / 2 - 0.03, y: topY + 0.2, z: -0.8 }));
      bGroup.add(makeBox(0.14, 0.3, bD, pMat, { x: bW / 2 + 0.03, y: topY + 0.2, z: -0.8 }));

      // Stairhead + water tank + solar array
      bGroup.add(makeBox(1.5, 0.85, 1.4, pal.wall, { x: -bW * 0.24, y: topY + 0.45, z: -1.1 }));
      bGroup.add(makeCyl(0.42, 0.42, 0.9, 12, 0x0ea5e9, { x: -bW * 0.24, y: topY + 1.32, z: -1.1 }));
      addSolarArray(bGroup, bW * 0.2, topY + 0.12, -0.8, 3, 2);
    }

    // Building Signboard
    const signLabel = String(item.title || (arch === "house" ? "RESIDENCE" : "PG & HOSTEL")).slice(0, 26);
    const signMat = new THREE.MeshStandardMaterial({
      map: createSignTexture(signLabel, "#0e2240", "#ffffff", accentHex),
      roughness: 0.4,
    });
    bGroup.add(
      makeMesh(new THREE.BoxGeometry(Math.min(4.2, bW * 0.65), 0.56, 0.12), signMat, {
        y: Math.max(floorH + 0.55, topY - 0.55),
        z: doorZ + 0.12,
      })
    );

    // Parked car in driveway & lamp
    if (!lowDetail) {
      addCar(root, wallW * 0.25, 6.2, pal.accent, Math.PI / 2);
    }
    addLampPost(root, -wallW * 0.16, gateZ - 0.6, 1.85, night);

    root.add(bGroup);
    addGroundShadow(root, bW * 0.72, bD * 0.8, 0.11);

    if (opts.showLabel) {
      const sub = `${floors} Floors · ${Number(item.area || 1800).toLocaleString("en-IN")} sq ft`;
      root.add(createFloatingLabel(item.title || "3D Property", sub, topY + 2.4));
    }
  }

  /* ==================== 6. buildPlot (ULPIN LAND PARCEL) ==================== */
  function buildPlot(root, item = {}, opts = {}) {
    const lowDetail = Boolean(opts.lowDetail);
    const night = Boolean(opts.night);
    const areaSqft = Math.max(800, Number(item.area || 2400));
    const sideMeters = Math.round(Math.sqrt(areaSqft * 0.0929));
    const widthM = Math.max(9, Math.round(sideMeters * 1.15));
    const depthM = Math.max(8, Math.round(areaSqft * 0.0929 / Math.max(1, widthM)));

    const plotW = Math.max(7.2, Math.min(12.2, Math.sqrt(areaSqft / 160)));
    const plotD = Math.max(5.8, Math.min(9.6, plotW * 0.78));
    const landType = String(item.landType || "Residential").toLowerCase();

    // Base soil/grass surrounding context
    const baseGrass = new THREE.MeshStandardMaterial({
      map: createGrassTexture(landType.includes("agri") ? "agri" : "campus"),
      roughness: 0.94,
    });
    root.add(makeBox(30, 0.16, 26, baseGrass, { y: -0.08, castShadow: false }));

    // Lighter neighbouring cadastral plots around selected ULPIN parcel
    const neighborMat = new THREE.MeshStandardMaterial({
      color: 0xd8e4cf,
      roughness: 0.88,
    });
    const neighborWireMat = new THREE.LineBasicMaterial({ color: 0x94a3b8 });
    [
      [-plotW - 0.8, 0, plotW * 0.82, plotD],
      [plotW + 0.8, 0, plotW * 0.82, plotD],
      [0, -plotD - 0.8, plotW, plotD * 0.72],
    ].forEach(([nx, nz, nw, nd]) => {
      const nBox = makeBox(nw, 0.18, nd, neighborMat, {
        x: nx,
        y: 0.09,
        z: nz,
        castShadow: false,
      });
      root.add(nBox);
      const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(nw, 0.19, nd));
      const line = new THREE.LineSegments(edges, neighborWireMat);
      line.position.set(nx, 0.095, nz);
      root.add(line);
    });

    // Selected Parcel Soil Cross-Section Strata + Textured Turf Surface
    const stratum1 = new THREE.MeshStandardMaterial({ color: 0x5c3d28, roughness: 0.95 });
    const stratum2 = new THREE.MeshStandardMaterial({ color: 0x8b6239, roughness: 0.92 });
    const topPlotMat = new THREE.MeshStandardMaterial({
      map: createGrassTexture(landType.includes("agri") ? "agri" : "campus"),
      roughness: 0.84,
      emissive: 0x0f766e,
      emissiveIntensity: 0.06,
    });

    root.add(makeBox(plotW, 0.34, plotD, stratum1, { y: 0.17 }));
    root.add(makeBox(plotW, 0.24, plotD, stratum2, { y: 0.46 }));
    root.add(makeBox(plotW + 0.04, 0.14, plotD + 0.04, topPlotMat, { y: 0.65 }));

    // Thin Gold (#E3B55B) Boundary Outline & Soft Selection Glow Halo
    const pts = [
      new THREE.Vector3(-plotW / 2 - 0.05, 0.76, -plotD / 2 - 0.05),
      new THREE.Vector3(plotW / 2 + 0.05, 0.76, -plotD / 2 - 0.05),
      new THREE.Vector3(plotW / 2 + 0.05, 0.76, plotD / 2 + 0.05),
      new THREE.Vector3(-plotW / 2 - 0.05, 0.76, plotD / 2 + 0.05),
      new THREE.Vector3(-plotW / 2 - 0.05, 0.76, -plotD / 2 - 0.05),
    ];
    const goldMat = new THREE.LineBasicMaterial({ color: 0xe3b55b });
    root.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), goldMat));

    const glowMat = new THREE.MeshStandardMaterial({
      color: 0xe3b55b,
      emissive: 0xe3b55b,
      emissiveIntensity: 0.55,
      transparent: true,
      opacity: 0.55,
      roughness: 0.3,
    });
    root.add(makeBox(plotW + 0.28, 0.05, 0.14, glowMat, { y: 0.74, z: plotD / 2 + 0.1 }));
    root.add(makeBox(plotW + 0.28, 0.05, 0.14, glowMat, { y: 0.74, z: -plotD / 2 - 0.1 }));
    root.add(makeBox(0.14, 0.05, plotD + 0.28, glowMat, { x: -plotW / 2 - 0.1, y: 0.74 }));
    root.add(makeBox(0.14, 0.05, plotD + 0.28, glowMat, { x: plotW / 2 + 0.1, y: 0.74 }));

    // 4 Survey Corner Boundary Pillars
    const stonePost = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.55 });
    const capGold = new THREE.MeshStandardMaterial({
      color: 0xe3b55b,
      roughness: 0.35,
      metalness: 0.55,
    });
    [
      [-plotW / 2, -plotD / 2],
      [plotW / 2, -plotD / 2],
      [-plotW / 2, plotD / 2],
      [plotW / 2, plotD / 2],
    ].forEach(([cx, cz]) => {
      root.add(makeBox(0.28, 0.72, 0.28, stonePost, { x: cx, y: 1.0, z: cz }));
      root.add(makeBox(0.32, 0.12, 0.32, capGold, { x: cx, y: 1.4, z: cz }));
    });

    // Land Use Context Props
    if (landType.includes("agri")) {
      const cropMat = new THREE.MeshStandardMaterial({ color: 0x4d8c3f, roughness: 0.85 });
      for (let rx = -plotW * 0.35; rx <= plotW * 0.35; rx += 0.9) {
        root.add(makeBox(0.28, 0.34, plotD * 0.74, cropMat, { x: rx, y: 0.89 }));
      }
      addLayeredTree(root, -plotW * 0.34, -plotD * 0.32, 0.85, lowDetail);
    } else if (item.propertyType === "House") {
      // Compact scale cottage preview inside parcel
      const wallMat = new THREE.MeshStandardMaterial({
        map: createFacadeTexture({ wallHex: "#f1efe9", rows: 1, cols: 3, night, warmWindow: true }),
        roughness: 0.45,
      });
      root.add(makeBox(3.4, 1.5, 2.8, wallMat, { y: 1.46 }));
      const roof = makeMesh(
        new THREE.ConeGeometry(2.7, 1.15, 4),
        new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.7 }),
        { y: 2.78, ry: Math.PI / 4 }
      );
      root.add(roof);
      addLayeredTree(root, plotW * 0.32, -plotD * 0.26, 0.78, lowDetail);
    } else {
      // Open developed residential/commercial plot with access driveway + perimeter trees
      const roadMat = new THREE.MeshStandardMaterial({
        map: createAsphaltTexture(),
        roughness: 0.85,
      });
      root.add(makeBox(24, 0.06, 2.6, roadMat, { y: 0.03, z: plotD / 2 + 2.2, castShadow: false }));
      addLayeredTree(root, -plotW * 0.36, -plotD * 0.3, 0.8, lowDetail);
      addLayeredTree(root, plotW * 0.36, -plotD * 0.3, 0.75, lowDetail);
    }

    // Dimension Label Sprites on Front and Right Edges
    const frontDim = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: createDimensionTexture(`${widthM} m (${Math.round(widthM * 3.28)} ft)`),
        transparent: true,
      })
    );
    frontDim.position.set(0, 1.35, plotD / 2 + 0.85);
    frontDim.scale.set(2.8, 0.7, 1);
    root.add(frontDim);

    const sideDim = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: createDimensionTexture(`${depthM} m (${Math.round(depthM * 3.28)} ft)`),
        transparent: true,
      })
    );
    sideDim.position.set(plotW / 2 + 1.45, 1.35, 0);
    sideDim.scale.set(2.8, 0.7, 1);
    root.add(sideDim);

    // 3D Compass Rose (N / E / S / W) beside parcel
    const compX = -plotW / 2 - 1.9;
    const compZ = plotD / 2 - 0.5;
    root.add(makeCyl(0.85, 0.9, 0.08, 20, 0x0f172a, { x: compX, y: 0.08, z: compZ }));
    root.add(makeBox(0.14, 0.14, 1.3, 0xe3b55b, { x: compX, y: 0.16, z: compZ }));
    root.add(makeBox(1.3, 0.14, 0.14, 0xcbd5e1, { x: compX, y: 0.16, z: compZ }));
    const northBadge = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: createDimensionTexture("N ↑"),
        transparent: true,
      })
    );
    northBadge.position.set(compX, 0.75, compZ - 0.95);
    northBadge.scale.set(1.4, 0.38, 1);
    root.add(northBadge);

    // Survey Marker Signpost
    const ulpinSign = new THREE.MeshStandardMaterial({
      map: createSignTexture(
        item.ulpin ? `ULPIN ${String(item.ulpin).slice(-8)}` : `SY ${item.surveyNumber || "142/3A"}`,
        "#0e2240",
        "#ffffff",
        "#e3b55b"
      ),
      roughness: 0.45,
    });
    root.add(makeCyl(0.05, 0.05, 1.5, 8, 0x334155, { x: -plotW * 0.32, y: 1.4, z: plotD / 2 - 0.2 }));
    root.add(
      makeMesh(new THREE.BoxGeometry(2.1, 0.48, 0.08), ulpinSign, {
        x: -plotW * 0.32,
        y: 2.15,
        z: plotD / 2 - 0.2,
      })
    );

    if (opts.showLabel) {
      root.add(
        createFloatingLabel(
          item.title || "ULPIN Land Parcel",
          `${areaSqft.toLocaleString("en-IN")} sq ft · Survey ${item.surveyNumber || "Verified"}`,
          4.1
        )
      );
    }
  }

  /* ==================== 7. buildInteriorCutaway ==================== */
  function buildInteriorCutaway(root, item = {}, opts = {}) {
    const isLand = Boolean(item.surveyNumber || item.propertyType === "Land");
    const highlightFloor = Number(opts.highlightFloor || 1);
    const seed = hashSeed(item.id || item.title || "room");
    const arch = resolveBuildingArchetype(item);

    // If pure land parcel, show detailed cadastral top-down soil/plot view
    if (isLand && item.propertyType !== "House") {
      buildPlot(root, item, { ...opts, showLabel: false });
      return;
    }

    const roomW = arch === "apartment" ? 9.2 : 8.0;
    const roomD = arch === "apartment" ? 7.2 : 6.4;
    const wallH = 3.1;

    // Subtle ground base pad
    const floorWoodMat = new THREE.MeshStandardMaterial({
      map: createFloorWoodTexture(),
      roughness: 0.62,
    });
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xf4f2ec, roughness: 0.78 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x0e2240, roughness: 0.6 });

    root.add(makeBox(roomW, 0.24, roomD, floorWoodMat, { y: 0.12 }));
    // Cutaway back & left walls (open front & right for clear inspection)
    root.add(makeBox(roomW, wallH, 0.22, wallMat, { y: 0.24 + wallH / 2, z: -roomD / 2 }));
    root.add(makeBox(0.22, wallH, roomD, wallMat, { x: -roomW / 2, y: 0.24 + wallH / 2 }));
    // Low cutaway front/right plinth wall lines
    root.add(makeBox(roomW, 0.32, 0.14, trimMat, { y: 0.38, z: roomD / 2 }));
    root.add(makeBox(0.14, 0.32, roomD, trimMat, { x: roomW / 2, y: 0.38 }));

    // Panoramic window on back wall
    const winGlass = new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      roughness: 0.15,
      metalness: 0.25,
    });
    root.add(makeBox(3.4, 1.5, 0.1, winGlass, { x: 0.8, y: 1.9, z: -roomD / 2 + 0.08 }));
    root.add(makeBox(3.6, 0.1, 0.18, 0x334155, { x: 0.8, y: 1.12, z: -roomD / 2 + 0.08 }));

    // Warm Bed Setup (1 or 2 beds for shared PG / Hostel)
    const numBeds =
      String(item.occupancy || "").toLowerCase().includes("double") ||
      arch === "hostel"
        ? 2
        : 1;
    const bedFrameMat = new THREE.MeshStandardMaterial({ color: 0x5c3d28, roughness: 0.6 });
    const mattressMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.8 });
    const blanketColors = [0x0f766e, 0x0284c7, 0xb45309, 0x334155];
    const blanketMat = new THREE.MeshStandardMaterial({
      color: blanketColors[seed % blanketColors.length],
      roughness: 0.78,
    });

    for (let b = 0; b < numBeds; b++) {
      const bx = -roomW / 2 + 1.55 + b * 2.55;
      const bz = -roomD / 2 + 1.45;
      root.add(makeBox(1.5, 0.32, 2.35, bedFrameMat, { x: bx, y: 0.4, z: bz }));
      root.add(makeBox(1.38, 0.2, 2.22, mattressMat, { x: bx, y: 0.65, z: bz }));
      root.add(makeBox(1.4, 0.22, 1.42, blanketMat, { x: bx, y: 0.67, z: bz + 0.38 }));
      root.add(makeBox(0.82, 0.14, 0.44, 0xffffff, { x: bx, y: 0.8, z: bz - 0.8 }));
      root.add(makeBox(1.5, 0.82, 0.12, bedFrameMat, { x: bx, y: 0.88, z: bz - 1.15 }));
    }

    // Study Desk + Chair + Laptop
    const deskMat = new THREE.MeshStandardMaterial({ color: 0x926239, roughness: 0.55 });
    root.add(makeBox(2.1, 0.1, 0.95, deskMat, { x: roomW / 2 - 1.5, y: 1.05, z: -roomD / 2 + 0.75 }));
    root.add(makeBox(0.1, 0.85, 0.85, deskMat, { x: roomW / 2 - 2.45, y: 0.6, z: -roomD / 2 + 0.75 }));
    root.add(makeBox(0.1, 0.85, 0.85, deskMat, { x: roomW / 2 - 0.55, y: 0.6, z: -roomD / 2 + 0.75 }));
    // Laptop & study chair
    root.add(makeBox(0.62, 0.04, 0.42, 0x334155, { x: roomW / 2 - 1.5, y: 1.12, z: -roomD / 2 + 0.72 }));
    root.add(makeBox(0.62, 0.42, 0.04, 0x0f172a, { x: roomW / 2 - 1.5, y: 1.34, z: -roomD / 2 + 0.52 }));
    root.add(makeBox(0.64, 0.1, 0.64, 0x0f766e, { x: roomW / 2 - 1.5, y: 0.68, z: -roomD / 2 + 1.55 }));

    // Wardrobe & Area Rug
    root.add(makeBox(1.5, 2.25, 0.82, 0x475569, { x: -roomW / 2 + 0.55, y: 1.36, z: 1.65 }));
    root.add(makeBox(3.4, 0.03, 2.2, 0x0f766e, { x: 0.5, y: 0.26, z: 1.25, roughness: 0.95 }));

    // Facility-driven interior equipment (AC, WiFi router)
    const facs = (item.facilities || []).map((f) => String(f).toLowerCase());
    if (facs.some((f) => f.includes("ac"))) {
      root.add(makeBox(1.35, 0.34, 0.32, 0xffffff, { x: 0.8, y: 2.95, z: -roomD / 2 + 0.28 }));
    }
    if (facs.some((f) => f.includes("wifi"))) {
      root.add(makeBox(0.32, 0.08, 0.22, 0x0f172a, { x: roomW / 2 - 0.85, y: 1.14, z: -roomD / 2 + 0.55 }));
    }

    addGroundShadow(root, roomW * 0.6, roomD * 0.6, 0.01);

    if (opts.showLabel) {
      root.add(
        createFloatingLabel(
          `${item.title || "Room Interior"} · Floor ${highlightFloor}`,
          `${numBeds} Bed${numBeds > 1 ? "s" : ""} · Cutaway Plan`,
          wallH + 1.35
        )
      );
    }
  }

  window.ThreeRealistic = {
    prefersReducedMotion,
    isLowPowerDevice,
    isWebGLAvailable,
    showWebGLFallback,
    clearWebGLFallback,
    disposeObject3D,
    clearGroup,
    setupLighting,
    setupControls,
    buildEnvironment,
    buildCollege,
    buildHouse,
    buildPlot,
    buildInteriorCutaway,
    createFloatingLabel,
    addGroundShadow,
  };
})();
