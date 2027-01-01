/* =========================================================================
   3DULPIN — Interactive 3D Building, Land Parcel & Room Visualizer (Three.js)
   Uses window.ThreeRealistic helpers cleanly and manages WebGL lifecycle,
   ResizeObserver, disposal on modal close, and WebGL fallback.
   ========================================================================= */
(function () {
  "use strict";

  const ARCH_LABELS = {
    angadi_demo: "Campus Architecture (Terracotta Wings · Glass Curtain Wall · Plaza)",
    hostel: "Multi-Wing Hostel Complex",
    pg: "Student PG & Terrace Residence",
    apartment: "Urban Balcony Apartment Block",
    house: "Gated Courtyard House & Villa",
    land_plot: "ULPIN Geodetic Cadastral Parcel",
  };

  function resolveArchLabel(item) {
    if (!item) return ARCH_LABELS.pg;
    if (item.isAngadiDemo) return ARCH_LABELS.angadi_demo;
    if (item.surveyNumber || item.propertyType === "Land") return ARCH_LABELS.land_plot;
    const raw = `${item.buildingStyle || ""} ${item.buildingType || ""} ${
      item.propertyType || ""
    } ${item.type || ""} ${item.title || ""}`.toLowerCase();
    if (raw.includes("hostel") || raw.includes("dorm")) return ARCH_LABELS.hostel;
    if (raw.includes("apart") || raw.includes("flat")) return ARCH_LABELS.apartment;
    if (raw.includes("house") || raw.includes("villa") || raw.includes("home")) return ARCH_LABELS.house;
    return ARCH_LABELS.pg;
  }

  /* ==================== 1. MINI 3D CAMPUS PREVIEW ==================== */
  let miniPreviewState = null;

  function disposeMiniPreview() {
    if (!miniPreviewState) return;
    if (miniPreviewState.rafId) cancelAnimationFrame(miniPreviewState.rafId);
    if (miniPreviewState.resizeObserver) miniPreviewState.resizeObserver.disconnect();
    if (miniPreviewState.controls) miniPreviewState.controls.dispose();
    if (miniPreviewState.scene && window.ThreeRealistic) {
      window.ThreeRealistic.disposeObject3D(miniPreviewState.scene);
    }
    if (miniPreviewState.renderer) miniPreviewState.renderer.dispose();
    miniPreviewState = null;
  }

  window.initMiniCampusPreview = function (canvasId) {
    const canvas = document.getElementById(canvasId);
    const TR = window.ThreeRealistic;
    if (!canvas || !TR) return;

    disposeMiniPreview();

    if (!TR.isWebGLAvailable(canvas)) {
      TR.showWebGLFallback(canvas, "WebGL is required for the 3D Campus Showcase.");
      return;
    }
    TR.clearWebGLFallback(canvas);

    const lowDetail = TR.isLowPowerDevice();
    const wrap = canvas.parentElement || canvas;
    const width = Math.max(260, wrap.clientWidth || 480);
    const height = Math.max(200, wrap.clientHeight || 280);

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !lowDetail,
      powerPreference: "high-performance",
    });
    renderer.setSize(width, height, false);

    const scene = new THREE.Scene();
    TR.setupLighting(scene, renderer, { night: false, lowDetail });

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 140);
    const root = new THREE.Group();
    scene.add(root);

    TR.buildCollege(
      root,
      { title: "Angadi College", floors: 4, area: 145000 },
      { lowDetail, showLabel: false, compactEnvironment: true }
    );

    const controls = TR.setupControls(canvas, camera, {
      target: [0.25, 2.35, -0.6],
      radius: 26.5,
      minRadius: 12,
      maxRadius: 42,
      theta: 0.14,
      phi: 1.28,
      autoRotate: true,
      autoRotateSpeed: 0.1,
    });

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            const w = Math.max(260, wrap.clientWidth || 480);
            const h = Math.max(200, wrap.clientHeight || 280);
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
            renderer.setSize(w, h, false);
          })
        : null;
    if (resizeObserver) resizeObserver.observe(wrap);

    let lastTime = performance.now();
    const state = {
      renderer,
      scene,
      camera,
      controls,
      resizeObserver,
      rafId: 0,
    };
    miniPreviewState = state;

    function animate(now) {
      if (miniPreviewState !== state) return;
      state.rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      controls.update(dt);
      if (!TR.prefersReducedMotion()) {
        root.traverse((obj) => {
          if (obj.userData && obj.userData.isFlagBanner) {
            obj.rotation.y = Math.sin(now * 0.003) * 0.12;
          }
        });
      }
      renderer.render(scene, camera);
    }
    state.rafId = requestAnimationFrame(animate);
  };

  /* ==================== 2. FULL INTERACTIVE 3D MODAL VIEWER ==================== */
  let viewerState = null;

  const modalSession = {
    item: null,
    mode: "exterior",
    currentFloor: 1,
    maxFloors: 4,
    exploded: false,
    night: false,
    autoRotate: true,
  };

  function disposeModalViewer() {
    if (!viewerState) return;
    if (viewerState.rafId) cancelAnimationFrame(viewerState.rafId);
    if (viewerState.resizeObserver) viewerState.resizeObserver.disconnect();
    if (viewerState.controls) viewerState.controls.dispose();
    if (viewerState.scene && window.ThreeRealistic) {
      window.ThreeRealistic.disposeObject3D(viewerState.scene);
    }
    if (viewerState.renderer) viewerState.renderer.dispose();
    viewerState = null;
  }

  function ensureModalViewerInitialized() {
    const canvas = document.getElementById("building-3d-canvas");
    const TR = window.ThreeRealistic;
    if (!canvas || !TR) return null;

    if (viewerState) return viewerState;

    if (!TR.isWebGLAvailable(canvas)) {
      TR.showWebGLFallback(canvas, "WebGL is required to inspect 3D models.");
      return null;
    }
    TR.clearWebGLFallback(canvas);

    const lowDetail = TR.isLowPowerDevice();
    const stage = canvas.parentElement || canvas;
    const width = Math.max(320, stage.clientWidth || 720);
    const height = Math.max(280, stage.clientHeight || 460);

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !lowDetail,
      powerPreference: "high-performance",
    });
    renderer.setSize(width, height, false);

    const scene = new THREE.Scene();
    TR.setupLighting(scene, renderer, { night: modalSession.night, lowDetail });

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 160);
    const modelGroup = new THREE.Group();
    scene.add(modelGroup);

    const controls = TR.setupControls(canvas, camera, {
      target: [0, 2.4, 0],
      radius: 19,
      minRadius: 6.5,
      maxRadius: 46,
      theta: 0.42,
      phi: 1.15,
      autoRotate: modalSession.autoRotate,
      autoRotateSpeed: 0.18,
    });

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            const w = Math.max(320, stage.clientWidth || 720);
            const h = Math.max(280, stage.clientHeight || 460);
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
            renderer.setSize(w, h, false);
          })
        : null;
    if (resizeObserver) resizeObserver.observe(stage);

    const state = {
      renderer,
      scene,
      camera,
      modelGroup,
      controls,
      resizeObserver,
      rafId: 0,
    };
    viewerState = state;

    let lastTime = performance.now();
    function animate(now) {
      if (viewerState !== state) return;
      state.rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      controls.update(dt);
      if (!TR.prefersReducedMotion()) {
        modelGroup.traverse((obj) => {
          if (obj.userData && obj.userData.isFlagBanner) {
            obj.rotation.y = Math.sin(now * 0.0032) * 0.12;
          }
        });
      }
      renderer.render(scene, camera);
    }
    state.rafId = requestAnimationFrame(animate);

    return state;
  }

  function renderCurrentModel() {
    const state = ensureModalViewerInitialized();
    const TR = window.ThreeRealistic;
    if (!state || !TR || !modalSession.item) return;

    const item = modalSession.item;
    const lowDetail = TR.isLowPowerDevice();

    TR.clearGroup(state.modelGroup);
    TR.setupLighting(state.scene, state.renderer, {
      night: modalSession.night,
      lowDetail,
    });

    const isLand = Boolean(item.surveyNumber || item.propertyType === "Land");
    const isCollege = Boolean(item.isAngadiDemo);

    const buildOpts = {
      lowDetail,
      night: modalSession.night,
      explodeOffset: modalSession.exploded ? 1.05 : 0,
      highlightFloor: modalSession.currentFloor,
      showFloorHighlight: modalSession.currentFloor > 1 || modalSession.exploded,
      showLabel: true,
    };

    if (modalSession.mode === "interior") {
      TR.buildInteriorCutaway(state.modelGroup, item, buildOpts);
      state.controls.reset({
        target: [0, 1.35, 0],
        radius: 13.5,
        theta: 0.64,
        phi: 0.96,
      });
    } else if (isCollege) {
      TR.buildCollege(state.modelGroup, item, buildOpts);
      state.controls.reset({
        target: [0.25, 2.45, -0.6],
        radius: 27.5,
        theta: 0.18,
        phi: 1.24,
      });
    } else if (isLand && item.propertyType !== "House") {
      TR.buildPlot(state.modelGroup, item, buildOpts);
      state.controls.reset({
        target: [0, 1.1, 0],
        radius: 17.5,
        theta: 0.45,
        phi: 1.05,
      });
    } else {
      TR.buildHouse(state.modelGroup, item, buildOpts);
      const floors = Math.max(1, Number(item.floors || modalSession.maxFloors || 2));
      state.controls.reset({
        target: [0, floors * 0.65, 0],
        radius: 18.5 + floors * 1.1,
        theta: 0.46,
        phi: 1.14,
      });
    }

    syncViewerUI();
  }

  function supportsCutawayMode(item) {
    if (!item || item.isAngadiDemo || item.surveyNumber || item.ulpin) return false;
    const propMeta = `${item.propertyType || ""} ${item.landType || ""}`;
    if (
      item.propertyType === "Land" ||
      /\b(land|farm|agri|agricultural|commercial|residential)\b/i.test(propMeta)
    ) {
      return false;
    }
    const housingMeta = `${item.type || ""} ${item.buildingType || ""}`;
    return item.rent != null || /\b(room|pg|hostel|dorm|sharing|studio)\b/i.test(housingMeta);
  }

  function syncViewerUI() {
    const item = modalSession.item;
    if (!item) return;

    const propMeta = `${item.propertyType || ""} ${item.landType || ""}`;
    const isLand = Boolean(
      !item.isAngadiDemo && (
        item.propertyType === "Land" ||
        (item.surveyNumber && item.propertyType !== "House") ||
        (/\b(land|farm|agri|agricultural)\b/i.test(propMeta) && item.propertyType !== "House")
      )
    );
    const floorLabel = document.getElementById("v3d-floor-label");
    if (floorLabel) {
      floorLabel.textContent = isLand
        ? modalSession.mode === "interior"
          ? "Soil Strata"
          : "Plot Boundary"
        : `Floor ${modalSession.currentFloor} / ${modalSession.maxFloors}`;
    }

    // Hide Floor / Explode controls for Land & Farm plots; keep for Houses, PGs, Hostels, Rooms & Campus
    document.getElementById("v3d-floor-down")?.classList.toggle("hidden", isLand);
    document.getElementById("v3d-floor-up")?.classList.toggle("hidden", isLand);
    document.getElementById("v3d-explode-btn")?.classList.toggle("hidden", isLand);
    const exteriorLabel = document.querySelector('[data-v3d-mode="exterior"] span');
    if (exteriorLabel) {
      exteriorLabel.textContent = isLand ? "Plot Boundary" : "Building Exterior";
    }

    const archTag = document.getElementById("v3d-arch-tag");
    if (archTag) archTag.textContent = resolveArchLabel(item);

    const specs = document.getElementById("v3d-specs-overlay");
    if (specs) {
      if (item.isAngadiDemo) {
        specs.innerHTML =
          `<strong>Angadi College Campus</strong><br/>` +
          `Floors: <b>4</b> · Footprint: <b>145,000 sq ft</b><br/>` +
          `Terracotta Wings + Glass Curtain Wall + Portico`;
      } else if (isLand) {
        specs.innerHTML =
          `<strong>ULPIN:</strong> ${item.ulpin || "Verified"}<br/>` +
          `<strong>Survey #:</strong> ${item.surveyNumber || "N/A"}<br/>` +
          `<strong>Area:</strong> ${Number(item.area || 0).toLocaleString("en-IN")} sq ft · ${
            item.landType || "Land"
          }`;
      } else if (item.askingPrice != null || item.price != null) {
        specs.innerHTML =
          `<strong>${item.propertyType || "Property"}</strong> · ${modalSession.maxFloors} Floors<br/>` +
          `<strong>Price:</strong> ₹${Number(item.askingPrice ?? item.price ?? 0).toLocaleString("en-IN")}<br/>` +
          `<strong>Area:</strong> ${Number(item.area || 0).toLocaleString("en-IN")} ${
            item.areaUnit || "sq ft"
          } · ${item.city || "Karnataka"}`;
      } else {
        specs.innerHTML =
          `<strong>${item.type || "PG / Room"}</strong> · ${modalSession.maxFloors} Floors<br/>` +
          `<strong>Rent:</strong> ₹${Number(item.rent || item.price || 0).toLocaleString("en-IN")}<br/>` +
          `<strong>Distance:</strong> ${item.distanceKm || "—"} km · ★ ${item.rating || "4.5"}`;
      }
    }

    const interiorBtn = document.querySelector('[data-v3d-mode="interior"]');
    if (interiorBtn) {
      interiorBtn.classList.toggle("hidden", !supportsCutawayMode(item));
    }

    document.querySelectorAll("[data-v3d-mode]").forEach((btn) => {
      const active = btn.dataset.v3dMode === modalSession.mode;
      btn.classList.toggle("btn-teal", active);
      btn.classList.toggle("btn-outline", !active);
    });

    document.getElementById("v3d-explode-btn")?.classList.toggle("active", modalSession.exploded);
    document.getElementById("v3d-daynight-btn")?.classList.toggle("active", modalSession.night);
    document.getElementById("v3d-autorotate-btn")?.classList.toggle("active", modalSession.autoRotate);
  }

  window.open3DBuildingViewer = function (item) {
    const modal = document.getElementById("viewer-3d-modal");
    if (!modal || !item) return;

    modalSession.item = item;
    modalSession.maxFloors = Math.max(1, Number(item.floors || 3));
    modalSession.currentFloor = 1;
    modalSession.exploded = false;
    modalSession.night = false;
    modalSession.autoRotate = !window.ThreeRealistic?.prefersReducedMotion();
    modalSession.mode =
      supportsCutawayMode(item) && item.defaultInterior ? "interior" : "exterior";

    const badge = document.getElementById("v3d-badge");
    const title = document.getElementById("v3d-title");
    const subtitle = document.getElementById("v3d-subtitle");
    const facsBar = document.getElementById("v3d-facilities-bar");

    if (badge) {
      badge.textContent = item.isAngadiDemo
        ? "CAMPUS SHOWCASE"
        : item.surveyNumber
          ? `ULPIN ${item.ulpin || ""}`
          : String(item.type || "3D VIEW").toUpperCase();
    }
    if (title) title.textContent = item.title || "Interactive 3D Model";
    if (subtitle) {
      const addr = String(item.address || "").trim();
      const city = String(item.city || "").trim();
      const loc =
        city && !addr.toLowerCase().includes(city.toLowerCase())
          ? (addr ? `${addr}, ${city}` : city)
          : addr || city;
      subtitle.textContent = `${loc} · Drag to orbit · Scroll to zoom`;
    }

    if (facsBar) {
      const facs = item.facilities || [];
      facsBar.innerHTML = facs.length
        ? facs.map((f) => `<span class="tag">${f}</span>`).join("")
        : '<span class="muted-sm">Verified 3D architectural dimensions & orientation</span>';
    }

    modal.classList.remove("hidden");

    setTimeout(() => {
      const st = ensureModalViewerInitialized();
      if (st) {
        const stage = document.getElementById("building-3d-canvas")?.parentElement;
        if (stage) {
          const w = Math.max(320, stage.clientWidth || 720);
          const h = Math.max(280, stage.clientHeight || 460);
          st.camera.aspect = w / h;
          st.camera.updateProjectionMatrix();
          st.renderer.setSize(w, h, false);
        }
        st.controls.setAutoRotate(modalSession.autoRotate);
        renderCurrentModel();
      }
    }, 35);
  };

  function bindViewerControls() {
    document.querySelectorAll("[data-v3d-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!supportsCutawayMode(modalSession.item) && btn.dataset.v3dMode === "interior") return;
        modalSession.mode = btn.dataset.v3dMode || "exterior";
        renderCurrentModel();
      });
    });

    document.getElementById("v3d-floor-up")?.addEventListener("click", () => {
      modalSession.currentFloor = Math.min(modalSession.maxFloors, modalSession.currentFloor + 1);
      renderCurrentModel();
    });

    document.getElementById("v3d-floor-down")?.addEventListener("click", () => {
      modalSession.currentFloor = Math.max(1, modalSession.currentFloor - 1);
      renderCurrentModel();
    });

    document.getElementById("v3d-explode-btn")?.addEventListener("click", () => {
      modalSession.exploded = !modalSession.exploded;
      modalSession.mode = "exterior";
      renderCurrentModel();
    });

    document.getElementById("v3d-daynight-btn")?.addEventListener("click", () => {
      modalSession.night = !modalSession.night;
      renderCurrentModel();
    });

    document.getElementById("v3d-autorotate-btn")?.addEventListener("click", () => {
      modalSession.autoRotate = !modalSession.autoRotate;
      if (viewerState && viewerState.controls) {
        viewerState.controls.setAutoRotate(modalSession.autoRotate);
      }
      syncViewerUI();
    });

    document.getElementById("v3d-reset-btn")?.addEventListener("click", () => {
      if (viewerState && viewerState.controls) {
        renderCurrentModel();
      }
    });

    document.getElementById("v3d-close-btn")?.addEventListener("click", () => {
      document.getElementById("viewer-3d-modal")?.classList.add("hidden");
      disposeModalViewer();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindViewerControls);
  } else {
    bindViewerControls();
  }
})();
