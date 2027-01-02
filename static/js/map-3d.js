/**
 * 3Dulpin 3D Map Engine
 * Supports Mapbox GL JS (when MAPBOX_ACCESS_TOKEN is configured) and
 * automatic MapLibre GL JS + OpenFreeMap 3D extruded buildings fallback.
 */
(function () {
  "use strict";

  const ANGADI_CENTER = [74.4879, 15.8135]; // Savagaon Road, Belagavi

  // Real multi-wing footprint GeoJSON for Angadi College 3D Showcase (DEMO)
  const ANGADI_DEMO_GEOJSON = {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {
          name: "Angadi College Academic Block A (Demo)",
          height: 16.5,
          base: 0,
          floors: 4,
          areaSqFt: 85000,
          color: "#e6e2d8",
        },
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [74.48735, 15.81385],
              [74.48845, 15.81385],
              [74.48845, 15.81358],
              [74.48735, 15.81358],
              [74.48735, 15.81385],
            ],
          ],
        },
      },
      {
        type: "Feature",
        properties: {
          name: "Angadi College Central Dome Cupola (Demo)",
          height: 22.0,
          base: 16.5,
          floors: 4,
          areaSqFt: 4200,
          color: "#2ea39c",
        },
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [74.48778, 15.81379],
              [74.48802, 15.81379],
              [74.48802, 15.81363],
              [74.48778, 15.81363],
              [74.48778, 15.81379],
            ],
          ],
        },
      },
      {
        type: "Feature",
        properties: {
          name: "Angadi Engineering Wing B (Demo)",
          height: 14.5,
          base: 0,
          floors: 4,
          areaSqFt: 35000,
          color: "#d8d4ca",
        },
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [74.48735, 15.81358],
              [74.48768, 15.81358],
              [74.48768, 15.81305],
              [74.48735, 15.81305],
              [74.48735, 15.81358],
            ],
          ],
        },
      },
      {
        type: "Feature",
        properties: {
          name: "Angadi Library & Labs Wing C (Demo)",
          height: 12.2,
          base: 0,
          floors: 3,
          areaSqFt: 25000,
          color: "#cbd5e1",
        },
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [74.48812, 15.81358],
              [74.48845, 15.81358],
              [74.48845, 15.81305],
              [74.48812, 15.81305],
              [74.48812, 15.81358],
            ],
          ],
        },
      },
    ],
  };

  function getLib(mapboxToken) {
    if (mapboxToken && typeof mapboxgl !== "undefined") {
      mapboxgl.accessToken = mapboxToken;
      return { lib: mapboxgl, isMapbox: true };
    }
    if (typeof maplibregl !== "undefined") {
      return { lib: maplibregl, isMapbox: false };
    }
    return null;
  }

  function createRadiusPolygon(lng, lat, radiusKm) {
    const points = 64;
    const coords = [];
    const earthR = 6371;
    const latRad = (lat * Math.PI) / 180;
    const d = radiusKm / earthR;
    for (let i = 0; i <= points; i++) {
      const bearing = (i / points) * 2 * Math.PI;
      const pLat = Math.asin(
        Math.sin(latRad) * Math.cos(d) +
          Math.cos(latRad) * Math.sin(d) * Math.cos(bearing)
      );
      const pLng =
        ((lng * Math.PI) / 180) +
        Math.atan2(
          Math.sin(bearing) * Math.sin(d) * Math.cos(latRad),
          Math.cos(d) - Math.sin(latRad) * Math.sin(pLat)
        );
      coords.push([(pLng * 180) / Math.PI, (pLat * 180) / Math.PI]);
    }
    return {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: { type: "Polygon", coordinates: [coords] },
        },
      ],
    };
  }

  function haversineKm(lat1, lng1, lat2, lng2) {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function createCompactPinElement(color, labelText, isSelected = false) {
    const el = document.createElement("div");
    el.style.cssText =
      "display:flex;flex-direction:column;align-items:center;cursor:pointer;transform:translateY(-85%);";
    const badge = document.createElement("div");
    badge.textContent = labelText;
    badge.style.cssText = `background:${color};color:#fff;font-family:Inter,sans-serif;font-weight:800;font-size:${isSelected ? "12px" : "11px"};padding:${isSelected ? "4px 10px" : "3px 8px"};border-radius:6px;box-shadow:0 4px 14px rgba(15,23,42,0.45);border:2px solid #fff;white-space:nowrap;`;
    const stem = document.createElement("div");
    stem.style.cssText = `width:2.5px;height:14px;background:${color};`;
    const dot = document.createElement("div");
    dot.style.cssText = `width:8px;height:8px;border-radius:50%;background:${color};border:2px solid #fff;`;
    el.append(badge, stem, dot);
    return el;
  }

  function makeBuildingPolygon(lng, lat, item = {}) {
    const bType = String(item.buildingType || item.type || item.landType || "").toLowerCase();
    const isLand = Boolean(item.surveyNumber || item.propertyType);

    if (bType.includes("hostel")) {
      // U-shaped or wide multi-wing hostel footprint on the 3D map
      const hw = 0.00024;
      const hh = 0.00018;
      return [[
        [lng - hw, lat - hh],
        [lng + hw, lat - hh],
        [lng + hw, lat + hh],
        [lng + hw * 0.35, lat + hh],
        [lng + hw * 0.35, lat],
        [lng - hw * 0.35, lat],
        [lng - hw * 0.35, lat + hh],
        [lng - hw, lat + hh],
        [lng - hw, lat - hh],
      ]];
    }
    if (bType.includes("pg")) {
      // L-shaped PG footprint
      const hw = 0.00020;
      const hh = 0.00017;
      return [[
        [lng - hw, lat - hh],
        [lng + hw, lat - hh],
        [lng + hw, lat],
        [lng, lat],
        [lng, lat + hh],
        [lng - hw, lat + hh],
        [lng - hw, lat - hh],
      ]];
    }
    if (bType.includes("apart")) {
      // Chamfered octagon tower footprint
      const r = 0.00021;
      const k = 0.55;
      return [[
        [lng - r * k, lat - r],
        [lng + r * k, lat - r],
        [lng + r, lat - r * k],
        [lng + r, lat + r * k],
        [lng + r * k, lat + r],
        [lng - r * k, lat + r],
        [lng - r, lat + r * k],
        [lng - r, lat - r * k],
        [lng - r * k, lat - r],
      ]];
    }
    const halfW = isLand ? 0.00023 : 0.00015;
    const halfH = isLand ? 0.00019 : 0.00014;
    return [[
      [lng - halfW, lat - halfH],
      [lng + halfW, lat - halfH],
      [lng + halfW, lat + halfH],
      [lng - halfW, lat + halfH],
      [lng - halfW, lat - halfH],
    ]];
  }

  function buildPopupHtml(item, flat2D = false) {
    const isLand = Boolean(item.surveyNumber || item.propertyType);
    const photo =
      item.photos && item.photos.length
        ? `<img src="${item.photos[0]}" alt="" style="width:100%;height:105px;object-fit:cover;border-radius:6px;margin-bottom:8px;" />`
        : "";
    const priceLabel = isLand
      ? `Rs ${Number(item.askingPrice ?? item.price ?? 0).toLocaleString("en-IN")}`
      : `Rs ${Number(item.rent || 0).toLocaleString("en-IN")}/mo`;
    const ratingText = item.rating ? `${item.rating} / 5.0` : isLand ? (item.verified ? "Verified" : "Submitted") : "4.5 / 5.0";

    const ulpinLine = isLand && item.ulpin
      ? `<div style="font-size:11px;font-weight:700;color:#0f766e;margin-bottom:4px;">ULPIN: ${escapeHtml(item.ulpin)}</div>`
      : "";

    const btn3d = flat2D
      ? ""
      : `<button type="button" data-map-3d-id="${item.id}" style="flex:1;background:#1f2937;color:#fff;border:none;border-radius:6px;padding:6px 8px;font-size:11px;font-weight:600;cursor:pointer;">3D Model</button>`;

    return `
      <div style="font-family:Inter,sans-serif;">
        ${photo}
        ${ulpinLine}
        <div style="font-weight:700;font-size:13px;margin-bottom:4px;">${escapeHtml(item.title || "Property")}</div>
        <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:6px;">
          <strong style="color:#0f766e;">${priceLabel}</strong>
          <span style="color:#475569;">${ratingText}</span>
        </div>
        <div style="font-size:11px;color:#64748b;margin-bottom:8px;">${escapeHtml(item.address || "")}, ${escapeHtml(item.city || "")}</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${btn3d}
          ${!isLand ? `<button type="button" data-map-route-id="${item.id}" style="flex:1;background:#334155;color:#fff;border:none;border-radius:6px;padding:6px 8px;font-size:11px;font-weight:600;cursor:pointer;">Route</button>` : ""}
          <button type="button" data-map-action-id="${item.id}" data-map-kind="${isLand ? "land" : "housing"}" style="flex:1;background:#0f766e;color:#fff;border:none;border-radius:6px;padding:6px 8px;font-size:11px;font-weight:600;cursor:pointer;">${isLand ? "Details" : "Book"}</button>
        </div>
      </div>
    `;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  class Map3DController {
    constructor(containerId, mapboxToken, options = {}) {
      this.containerId = containerId;
      this.mapboxToken = mapboxToken || "";
      this.options = options;
      this.map = null;
      this.lib = null;
      this.isMapbox = false;
      this.markers = [];
      this.userMarker = null;
      this.searchMarker = null;
      this.angadiMarker = null;
      this.userCoords = null;
      this.radiusKm = options.radiusKm || 10;
      this.itemsCache = [];
      this.selectedId = null;
      this.flat2D = Boolean(options.flat2D);
      this.ready = false;
      this._pendingFly = null;
    }

    init() {
      const container = document.getElementById(this.containerId);
      if (!container) return;
      const resolved = getLib(this.mapboxToken);
      if (!resolved) {
        container.innerHTML = `<div class="empty-state-sm">Map library failed to load. Check internet connectivity.</div>`;
        return;
      }

      this.lib = resolved.lib;
      this.isMapbox = resolved.isMapbox;

      const styleUrl = this.isMapbox
        ? "mapbox://styles/mapbox/standard"
        : "https://tiles.openfreemap.org/styles/liberty";

      this.map = new this.lib.Map({
        container: this.containerId,
        style: styleUrl,
        center: this.options.center || ANGADI_CENTER,
        zoom: this.options.zoom || 16.0,
        pitch: this.flat2D ? 0 : 62,
        bearing: this.flat2D ? 0 : -24,
        antialias: true,
      });

      this.map.addControl(new this.lib.NavigationControl(), "top-right");

      this.map.on("load", () => {
        this.ready = true;
        this.map.resize();
        this._add3DBuildingsAndDemo();
        if (this.itemsCache.length) {
          this.setItems(this.itemsCache);
        }
        if (this._pendingFly) {
          const { lng, lat, zoom, label } = this._pendingFly;
          this._pendingFly = null;
          this.flyTo(lng, lat, zoom, label);
        }
      });

      this.map.on("error", () => {
        if (!this.isMapbox && !this._fallbackUsed && this.map) {
          this._fallbackUsed = true;
          this.map.setStyle({
            version: 8,
            sources: {
              osm: {
                type: "raster",
                tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
                tileSize: 256,
                attribution: "© OpenStreetMap",
              },
            },
            layers: [{ id: "osm", type: "raster", source: "osm" }],
          });
          this.map.once("styledata", () => {
            this._add3DBuildingsAndDemo();
          });
        }
      });

      // Handle popup button clicks via container delegation
      container.addEventListener("click", (e) => {
        const modelBtn = e.target.closest("[data-map-3d-id]");
        if (modelBtn && this.options.onInspect3D) {
          this.options.onInspect3D(modelBtn.getAttribute("data-map-3d-id"));
        }
        const actionBtn = e.target.closest("[data-map-action-id]");
        if (actionBtn && this.options.onOpenAction) {
          this.options.onOpenAction(
            actionBtn.dataset.mapActionId,
            actionBtn.dataset.mapKind
          );
        }
        const routeBtn = e.target.closest("[data-map-route-id]");
        if (routeBtn && this.options.onRouteSelect) {
          this.options.onRouteSelect(routeBtn.dataset.mapRouteId);
        }
      });
    }

    _add3DBuildingsAndDemo() {
      if (!this.map) return;

      // Soft warm daylight directional illumination on 3D extruded buildings
      if (!this.flat2D && typeof this.map.setLight === "function") {
        try {
          this.map.setLight({
            anchor: "viewport",
            color: "#fff8eb",
            intensity: 0.45,
            position: [1.5, 195, 38],
          });
        } catch (_) {}
      }

      // Ensure 3D buildings layer for Mapbox classic styles if needed
      if (this.isMapbox && !this.map.getLayer("3d-buildings") && this.map.getSource("composite")) {
        this.map.addLayer({
          id: "3d-buildings",
          source: "composite",
          "source-layer": "building",
          filter: ["==", "extrude", "true"],
          type: "fill-extrusion",
          minzoom: 14,
          paint: {
            "fill-extrusion-color": "#94a3b8",
            "fill-extrusion-height": ["get", "height"],
            "fill-extrusion-base": ["get", "min_height"],
            "fill-extrusion-opacity": 0.72,
          },
        });
      }

      // Add Angadi College 3D Extruded Demo Campus Footprint
      if (!this.map.getSource("angadi-demo-source")) {
        this.map.addSource("angadi-demo-source", {
          type: "geojson",
          data: ANGADI_DEMO_GEOJSON,
        });
        this.map.addLayer({
          id: "angadi-demo-extrusion",
          type: "fill-extrusion",
          source: "angadi-demo-source",
          paint: {
            "fill-extrusion-color": ["get", "color"],
            "fill-extrusion-height": ["get", "height"],
            "fill-extrusion-base": ["get", "base"],
            "fill-extrusion-opacity": 0.9,
          },
        });
      }

      // Radius circle source
      if (!this.map.getSource("search-radius-source")) {
        this.map.addSource("search-radius-source", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });
        this.map.addLayer({
          id: "search-radius-fill",
          type: "fill",
          source: "search-radius-source",
          paint: {
            "fill-color": "#14b8a6",
            "fill-opacity": 0.1,
          },
        });
        this.map.addLayer({
          id: "search-radius-line",
          type: "line",
          source: "search-radius-source",
          paint: {
            "line-color": "#14b8a6",
            "line-width": 2,
          },
        });
      }

      // Route from Angadi College to selected Room/PG/Hostel
      if (!this.map.getSource("angadi-route-source")) {
        this.map.addSource("angadi-route-source", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });
        this.map.addLayer({
          id: "angadi-route-glow",
          type: "line",
          source: "angadi-route-source",
          layout: { "line-join": "round", "line-cap": "round" },
          paint: {
            "line-color": "#ffffff",
            "line-width": 8,
            "line-opacity": 0.75,
          },
        });
        this.map.addLayer({
          id: "angadi-route-core",
          type: "line",
          source: "angadi-route-source",
          layout: { "line-join": "round", "line-cap": "round" },
          paint: {
            "line-color": "#ef4444",
            "line-width": 4.5,
          },
        });
      }

      // 3D Extruded Building Footprints (skipped in flat2D PG route map)
      if (!this.flat2D && !this.map.getSource("items-3d-source")) {
        this.map.addSource("items-3d-source", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });
        this.map.addLayer({
          id: "items-3d-extrusion",
          type: "fill-extrusion",
          source: "items-3d-source",
          paint: {
            "fill-extrusion-color": ["get", "color"],
            "fill-extrusion-height": ["get", "height"],
            "fill-extrusion-base": 0,
            "fill-extrusion-opacity": 0.92,
          },
        });
      }

      // Angadi College Demo Marker
      if (!this.angadiMarker) {
        const el = createCompactPinElement("#f59e0b", "A · Angadi College", true);
        const popup = new this.lib.Popup({ offset: 24 }).setHTML(`
          <div style="font-family:Inter,sans-serif;">
            <span style="display:inline-block;background:#fef3c7;color:#b45309;font-weight:700;font-size:10px;padding:2px 7px;border-radius:6px;margin-bottom:6px;">DEMO SHOWCASE</span>
            <div style="font-weight:700;font-size:13px;">Angadi College of Engineering</div>
            <div style="font-size:12px;color:#475569;margin:4px 0;">Footprint Area: <strong>145,000 sq ft</strong><br/>Height: <strong>4 Floors (16.5 m)</strong></div>
            <button type="button" id="popup-angadi-3d" style="width:100%;margin-top:6px;background:#0f172a;color:#fff;border:none;border-radius:7px;padding:7px;font-size:11px;font-weight:600;cursor:pointer;">Inspect 3D Campus Model</button>
          </div>
        `);
        popup.on("open", () => {
          setTimeout(() => {
            document.getElementById("popup-angadi-3d")?.addEventListener("click", () => {
              if (window.open3DBuildingViewer) {
                window.open3DBuildingViewer({
                  isAngadiDemo: true,
                  title: "Angadi College 3D Campus Demo",
                  address: "Savagaon Road",
                  city: "Belagavi 590009",
                  floors: 4,
                  facilities: ["WiFi", "Security", "Parking", "Water"],
                });
              }
            });
          }, 20);
        });
        this.angadiMarker = new this.lib.Marker({ element: el })
          .setLngLat(ANGADI_CENTER)
          .setPopup(popup)
          .addTo(this.map);
      }
    }

    resize() {
      if (this.map) {
        this.map.resize();
      }
    }

    flyTo(lng, lat, zoom = 16.2, label = "") {
      const nLng = Number(lng);
      const nLat = Number(lat);
      if (!Number.isFinite(nLng) || !Number.isFinite(nLat)) return false;
      if (!this.map) return false;

      if (!this.ready) {
        this._pendingFly = { lng: nLng, lat: nLat, zoom, label };
      }

      try {
        this.map.resize();
      } catch (_) {}

      if (label && this.lib) {
        if (this.searchMarker) {
          this.searchMarker.remove();
          this.searchMarker = null;
        }
        const shortLabel = String(label).split(",")[0].trim() || "Destination";
        const el = createCompactPinElement("#0d9488", shortLabel, true);
        const popup = new this.lib.Popup({ offset: 24 }).setHTML(
          `<div style="font-family:Inter,sans-serif;max-width:220px;">
            <div style="font-weight:700;font-size:13px;color:#0f172a;margin-bottom:4px;">${escapeHtml(shortLabel)}</div>
            <div style="font-size:11px;color:#475569;margin-bottom:4px;">${escapeHtml(label)}</div>
            <div style="font-size:11px;color:#0f766e;font-weight:600;">${nLat.toFixed(5)}, ${nLng.toFixed(5)}</div>
          </div>`
        );
        this.searchMarker = new this.lib.Marker({ element: el })
          .setLngLat([nLng, nLat])
          .setPopup(popup)
          .addTo(this.map);
        try {
          this.searchMarker.togglePopup();
        } catch (_) {}
      }

      this.map.flyTo({
        center: [nLng, nLat],
        zoom: Number(zoom) || 15.5,
        pitch: this.flat2D ? 0 : 58,
        bearing: this.flat2D ? 0 : -20,
        essential: true,
        duration: 1200,
      });
      return true;
    }

    flyToAngadiDemo() {
      this.flyTo(ANGADI_CENTER[0], ANGADI_CENTER[1], 17.1);
    }

    clearRoute() {
      this.selectedId = null;
      if (this.map && this.map.getSource("angadi-route-source")) {
        this.map.getSource("angadi-route-source").setData({
          type: "FeatureCollection",
          features: [],
        });
      }
      this.setItems(this.itemsCache);
    }

    async drawRouteFromAngadi(item) {
      if (!item || item.lat == null || item.lng == null) return null;
      this.selectedId = item.id;
      const destLng = Number(item.lng);
      const destLat = Number(item.lat);
      let geometry = {
        type: "LineString",
        coordinates: [ANGADI_CENTER, [destLng, destLat]],
      };
      let distanceKm = haversineKm(ANGADI_CENTER[1], ANGADI_CENTER[0], destLat, destLng);

      try {
        const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${ANGADI_CENTER[0]},${ANGADI_CENTER[1]};${destLng},${destLat}?overview=full&geometries=geojson`;
        const res = await fetch(osrmUrl);
        if (res.ok) {
          const data = await res.json();
          if (data.routes && data.routes.length) {
            geometry = data.routes[0].geometry;
            distanceKm = data.routes[0].distance / 1000;
          }
        }
      } catch (_) {
        // Offline/blocked OSRM cleanly falls back to direct geodesic line
      }

      const roundedKm = Math.round(distanceKm * 100) / 100;
      const walkMins = Math.max(2, Math.round((roundedKm / 4.8) * 60));
      const driveMins = Math.max(1, Math.round((roundedKm / 26) * 60));
      const destQuery = item.address
        ? `${destLat},${destLng}`
        : `${destLat},${destLng}`;
      const googleMapsUrl = `https://www.google.com/maps/dir/?api=1&origin=${ANGADI_CENTER[1]},${ANGADI_CENTER[0]}&destination=${destQuery}&travelmode=driving`;

      const applyRoute = () => {
        this.setItems(this.itemsCache);
        if (this.map && this.map.getSource("angadi-route-source")) {
          this.map.getSource("angadi-route-source").setData({
            type: "FeatureCollection",
            features: [{ type: "Feature", geometry }],
          });
        }
        if (this.map && this.lib) {
          const bounds = new this.lib.LngLatBounds();
          bounds.extend(ANGADI_CENTER);
          bounds.extend([destLng, destLat]);
          this.map.fitBounds(bounds, {
            padding: 75,
            pitch: this.flat2D ? 0 : 62,
            bearing: this.flat2D ? 0 : -24,
            maxZoom: 16.8,
            duration: 1100,
          });
        }
      };

      if (this.ready) {
        applyRoute();
      } else if (this.map) {
        this.map.once("load", applyRoute);
      }

      return { distanceKm: roundedKm, walkMins, driveMins, googleMapsUrl };
    }

    setRadiusFilter(lng, lat, radiusKm) {
      this.userCoords = { lng, lat };
      this.radiusKm = radiusKm;
      if (this.map && this.map.getSource("search-radius-source")) {
        this.map
          .getSource("search-radius-source")
          .setData(createRadiusPolygon(lng, lat, radiusKm));
      }
      if (this.userMarker) this.userMarker.remove();
      const el = createCompactPinElement("#22c55e", "You");
      this.userMarker = new this.lib.Marker({ element: el })
        .setLngLat([lng, lat])
        .addTo(this.map);

      this.setItems(this.itemsCache);
    }

    setItems(items) {
      this.itemsCache = items || [];
      if (!this.map || !this.lib) return;

      this.markers.forEach((m) => m.remove());
      this.markers = [];

      const visible = this.itemsCache.filter((item) => {
        if (item.lat == null || item.lng == null) return false;
        if (this.userCoords && this.radiusKm) {
          const dist = haversineKm(
            this.userCoords.lat,
            this.userCoords.lng,
            Number(item.lat),
            Number(item.lng)
          );
          return dist <= this.radiusKm;
        }
        return true;
      });

      const features3D = [];
      visible.forEach((item, idx) => {
        const isLand = Boolean(item.surveyNumber || item.propertyType);
        const isSelected = this.selectedId && item.id === this.selectedId;
        const bType = String(item.buildingType || item.type || "").toLowerCase();
        const color = isSelected
          ? "#ef4444"
          : isLand
            ? "#0284c7"
            : bType.includes("hostel")
              ? "#0369a1"
              : bType.includes("apart")
                ? "#0f766e"
                : bType.includes("home") || bType.includes("room")
                  ? "#d97706"
                  : "#0d9488";
        const floors = Math.max(1, Number(item.floors || (isLand ? 1 : 3)));
        const height = isLand && item.propertyType === "Land" ? 4.5 : floors * 5.2;

        features3D.push({
          type: "Feature",
          properties: {
            id: item.id,
            color,
            height,
          },
          geometry: {
            type: "Polygon",
            coordinates: makeBuildingPolygon(Number(item.lng), Number(item.lat), item),
          },
        });

        // Clean compact numbered pin without giant overlapping price pills
        const shortTag = isLand
          ? `${item.ulpin ? item.ulpin.slice(-4) : "Land"}`
          : `#${item.rank || idx + 1} · ${item.type || "PG"}`;

        const el = createCompactPinElement(color, shortTag, isSelected);
        const popup = new this.lib.Popup({ offset: 24 }).setHTML(buildPopupHtml(item, this.flat2D));
        const marker = new this.lib.Marker({ element: el })
          .setLngLat([Number(item.lng), Number(item.lat)])
          .setPopup(popup)
          .addTo(this.map);
        this.markers.push(marker);
      });

      if (this.map.getSource("items-3d-source")) {
        this.map.getSource("items-3d-source").setData({
          type: "FeatureCollection",
          features: features3D,
        });
      }
    }
  }

  // Instant built-in directory for Belagavi, Karnataka & major Indian cities/PIN codes
  const KNOWN_PLACES = [
    { keys: ["angadi", "aitm", "angadi college", "angadi institute"], lng: 74.4879, lat: 15.8135, zoom: 17.0, label: "Angadi College (AITM), Savagaon Rd, Belagavi" },
    { keys: ["590009", "savagaon", "savagaon road", "bhagya nagar"], lng: 74.4890, lat: 15.8145, zoom: 15.6, label: "Savagaon Road, Belagavi 590009" },
    { keys: ["belagavi", "belgaum", "590001", "rani chennamma", "camp"], lng: 74.4977, lat: 15.8497, zoom: 13.8, label: "Belagavi, Karnataka 590001" },
    { keys: ["tilakwadi", "590006", "rpd", "rpd cross", "bhagyanagar"], lng: 74.5015, lat: 15.8336, zoom: 15.4, label: "Tilakwadi, Belagavi 590006" },
    { keys: ["hindwadi", "590011", "goaves"], lng: 74.4988, lat: 15.8424, zoom: 15.4, label: "Hindwadi, Belagavi 590011" },
    { keys: ["udyambag", "590008", "bemco"], lng: 74.4932, lat: 15.8165, zoom: 15.2, label: "Udyambag, Belagavi 590008" },
    { keys: ["shahapur", "590003", "vadgaon", "khasbag", "590005"], lng: 74.5210, lat: 15.8405, zoom: 15.0, label: "Shahapur / Vadgaon, Belagavi 590003" },
    { keys: ["mandoli", "mandoli road"], lng: 74.4775, lat: 15.8180, zoom: 15.2, label: "Mandoli, Belagavi 590008" },
    { keys: ["peeranwadi", "piranwadi", "590014"], lng: 74.4810, lat: 15.7990, zoom: 15.2, label: "Peeranwadi, Belagavi 590014" },
    { keys: ["benakanahalli", "591108"], lng: 74.4550, lat: 15.8420, zoom: 14.8, label: "Benakanahalli, Belagavi" },
    { keys: ["hanuman nagar", "590019", "sadashivnagar", "sadashiv nagar", "590010"], lng: 74.5135, lat: 15.8750, zoom: 15.0, label: "Sadashivnagar / Hanuman Nagar, Belagavi" },
    { keys: ["nehru nagar", "mahantesh nagar", "590016", "590017"], lng: 74.5245, lat: 15.8685, zoom: 15.0, label: "Nehru Nagar / Mahantesh Nagar, Belagavi" },
    { keys: ["bogarves", "club road", "590002"], lng: 74.5060, lat: 15.8575, zoom: 15.4, label: "Club Road / Bogarves, Belagavi" },
    { keys: ["gokak", "591307"], lng: 74.8239, lat: 16.1680, zoom: 13.8, label: "Gokak, Belagavi" },
    { keys: ["nipani", "nippani", "591237"], lng: 74.3818, lat: 16.3987, zoom: 13.8, label: "Nipani, Belagavi" },
    { keys: ["chikkodi", "chikodi", "591201"], lng: 74.5880, lat: 16.4290, zoom: 13.8, label: "Chikkodi, Belagavi" },
    { keys: ["khanapur", "591302"], lng: 74.5082, lat: 15.6393, zoom: 13.8, label: "Khanapur, Belagavi" },
    { keys: ["bailhongal", "591102"], lng: 74.8594, lat: 15.8147, zoom: 13.8, label: "Bailhongal, Belagavi" },
    { keys: ["saundatti", "591126"], lng: 75.1180, lat: 15.7747, zoom: 13.8, label: "Saundatti, Belagavi" },
    { keys: ["athani", "591304"], lng: 75.0630, lat: 16.7260, zoom: 13.8, label: "Athani, Belagavi" },
    { keys: ["bengaluru", "bangalore", "560001", "560002"], lng: 77.5946, lat: 12.9716, zoom: 12.8, label: "Bengaluru, Karnataka" },
    { keys: ["hubballi", "hubli", "580020", "580021", "580030", "vidyanagar"], lng: 75.1240, lat: 15.3647, zoom: 13.2, label: "Hubballi, Karnataka" },
    { keys: ["dharwad", "580001", "580003"], lng: 75.0078, lat: 15.4589, zoom: 13.4, label: "Dharwad, Karnataka" },
    { keys: ["mysuru", "mysore", "570001"], lng: 76.6394, lat: 12.2958, zoom: 13.0, label: "Mysuru, Karnataka" },
    { keys: ["mangaluru", "mangalore", "575001"], lng: 74.8560, lat: 12.9141, zoom: 13.0, label: "Mangaluru, Karnataka" },
    { keys: ["kalaburagi", "gulbarga", "585101"], lng: 76.8343, lat: 17.3297, zoom: 13.0, label: "Kalaburagi, Karnataka" },
    { keys: ["vijayapura", "bijapur", "586101"], lng: 75.7100, lat: 16.8302, zoom: 13.2, label: "Vijayapura, Karnataka" },
    { keys: ["ballari", "bellary", "583101"], lng: 76.9214, lat: 15.1394, zoom: 13.2, label: "Ballari, Karnataka" },
    { keys: ["davangere", "577001"], lng: 75.9218, lat: 14.4644, zoom: 13.2, label: "Davangere, Karnataka" },
    { keys: ["shivamogga", "shimoga", "577201"], lng: 75.5681, lat: 13.9299, zoom: 13.2, label: "Shivamogga, Karnataka" },
    { keys: ["udupi", "manipal", "576101", "576104"], lng: 74.7421, lat: 13.3409, zoom: 13.4, label: "Udupi / Manipal, Karnataka" },
    { keys: ["karwar", "581301"], lng: 74.1240, lat: 14.8136, zoom: 13.4, label: "Karwar, Karnataka" },
    { keys: ["gadag", "582101"], lng: 75.6355, lat: 15.4319, zoom: 13.4, label: "Gadag, Karnataka" },
    { keys: ["kolhapur", "416001"], lng: 74.2433, lat: 16.7050, zoom: 13.0, label: "Kolhapur, Maharashtra" },
    { keys: ["pune", "411001"], lng: 73.8567, lat: 18.5204, zoom: 12.6, label: "Pune, Maharashtra" },
    { keys: ["mumbai", "400001"], lng: 72.8777, lat: 19.0760, zoom: 12.4, label: "Mumbai, Maharashtra" },
    { keys: ["goa", "panaji", "panjim", "403001"], lng: 73.8278, lat: 15.4909, zoom: 13.2, label: "Panaji, Goa" },
    { keys: ["hyderabad", "500001"], lng: 78.4867, lat: 17.3850, zoom: 12.5, label: "Hyderabad, Telangana" },
    { keys: ["chennai", "600001"], lng: 80.2707, lat: 13.0827, zoom: 12.5, label: "Chennai, Tamil Nadu" },
    { keys: ["delhi", "new delhi", "110001"], lng: 77.2090, lat: 28.6139, zoom: 12.2, label: "New Delhi, India" },
  ];

  async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 6000) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const res = await fetch(url, {
        ...options,
        signal: controller ? controller.signal : undefined,
      });
      if (!res.ok) return null;
      return await res.json();
    } catch (_) {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function matchLocalItem(trimmed, items) {
    if (!Array.isArray(items) || !items.length) return null;
    const low = trimmed.toLowerCase();
    for (const item of items) {
      if (item.lat == null || item.lng == null) continue;
      const ulpin = String(item.ulpin || "").toLowerCase();
      const title = String(item.title || "").toLowerCase();
      if (ulpin && ulpin === low) {
        return { lng: Number(item.lng), lat: Number(item.lat), zoom: 16.8, label: `${item.title || item.ulpin} (${item.ulpin})` };
      }
      if (title && title.includes(low) && low.length >= 4) {
        return { lng: Number(item.lng), lat: Number(item.lat), zoom: 16.5, label: `${item.title}${item.city ? `, ${item.city}` : ""}` };
      }
    }
    return null;
  }

  function matchKnownPlace(trimmed) {
    const low = trimmed.toLowerCase().replace(/\s+/g, " ");
    // Exact key match first
    for (const p of KNOWN_PLACES) {
      if (p.keys.includes(low)) {
        return { lng: p.lng, lat: p.lat, zoom: p.zoom, label: p.label };
      }
    }
    // Contains match for queries like "590009, Belagavi" or "Savagaon Rd"
    for (const p of KNOWN_PLACES) {
      if (p.keys.some((k) => k.length >= 4 && low.includes(k))) {
        return { lng: p.lng, lat: p.lat, zoom: p.zoom, label: p.label };
      }
    }
    return null;
  }

  async function geocodePlace(query, mapboxToken, items = []) {
    const trimmed = String(query || "").trim();
    if (!trimmed) return null;

    // 1. Exact/title match against loaded parcels, properties, PGs & ULPINs
    const localItem = matchLocalItem(trimmed, items);
    if (localItem) return localItem;

    // 2. Instant built-in Belagavi / Karnataka / India directory (zero latency, works offline)
    const known = matchKnownPlace(trimmed);
    if (known) return known;

    // 3. Mapbox Geocoding (when token is configured)
    if (mapboxToken) {
      const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(
        trimmed
      )}.json?limit=1&access_token=${encodeURIComponent(mapboxToken)}`;
      const data = await fetchJsonWithTimeout(url, {}, 5500);
      if (data?.features?.length) {
        const [lng, lat] = data.features[0].center;
        return { lng, lat, zoom: 15.0, label: data.features[0].place_name };
      }
    }

    // 4. Same-origin Flask geocoding proxy (avoids browser CORS/User-Agent blocks + PIN fallback)
    const proxy = await fetchJsonWithTimeout(
      `/api/geocode?q=${encodeURIComponent(trimmed)}`,
      { headers: { Accept: "application/json" } },
      7000
    );
    if (proxy && Number.isFinite(Number(proxy.lng)) && Number.isFinite(Number(proxy.lat))) {
      return {
        lng: Number(proxy.lng),
        lat: Number(proxy.lat),
        zoom: Number(proxy.zoom) || 15.0,
        label: proxy.label || trimmed,
      };
    }

    // 5. Direct Photon / Nominatim fallback if proxy unavailable
    const ph = await fetchJsonWithTimeout(
      `https://photon.komoot.io/api/?limit=1&q=${encodeURIComponent(trimmed)}`,
      { headers: { Accept: "application/json" } },
      5500
    );
    if (ph?.features?.length) {
      const coords = ph.features[0].geometry?.coordinates || [];
      const props = ph.features[0].properties || {};
      if (coords.length >= 2) {
        const label = [props.name, props.city || props.county, props.state, props.country]
          .filter(Boolean)
          .join(", ");
        return {
          lng: Number(coords[0]),
          lat: Number(coords[1]),
          zoom: 14.5,
          label: label || trimmed,
        };
      }
    }

    const nom = await fetchJsonWithTimeout(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=in&q=${encodeURIComponent(trimmed)}`,
      { headers: { Accept: "application/json" } },
      5500
    );
    if (Array.isArray(nom) && nom.length) {
      return {
        lng: parseFloat(nom[0].lon),
        lat: parseFloat(nom[0].lat),
        zoom: 14.8,
        label: nom[0].display_name || trimmed,
      };
    }

    return null;
  }

  // ==================== PIN PICKER MODAL ====================
  let pickerMap = null;
  let pickerMarker = null;
  let pickerCallback = null;
  let pickerSelected = { lat: ANGADI_CENTER[1], lng: ANGADI_CENTER[0] };

  window.openMapPinPicker = function (mapboxToken, lat, lng, onConfirm) {
    const modal = document.getElementById("pin-picker-modal");
    if (!modal) return;
    modal.classList.remove("hidden");
    pickerCallback = onConfirm;

    const startLat = Number(lat) || ANGADI_CENTER[1];
    const startLng = Number(lng) || ANGADI_CENTER[0];
    pickerSelected = { lat: startLat, lng: startLng };
    document.getElementById("pin-picker-coords").textContent =
      `Selected: ${startLat.toFixed(5)}, ${startLng.toFixed(5)}`;

    const resolved = getLib(mapboxToken);
    if (!resolved) return;

    if (!pickerMap) {
      pickerMap = new resolved.lib.Map({
        container: "pin-picker-map",
        style: resolved.isMapbox
          ? "mapbox://styles/mapbox/streets-v12"
          : "https://tiles.openfreemap.org/styles/liberty",
        center: [startLng, startLat],
        zoom: 14.5,
      });

      pickerMap.on("click", (e) => {
        pickerSelected = { lat: e.lngLat.lat, lng: e.lngLat.lng };
        if (pickerMarker) pickerMarker.remove();
        pickerMarker = new resolved.lib.Marker({ color: "#14b8a6" })
          .setLngLat([e.lngLat.lng, e.lngLat.lat])
          .addTo(pickerMap);
        document.getElementById("pin-picker-coords").textContent =
          `Selected: ${e.lngLat.lat.toFixed(5)}, ${e.lngLat.lng.toFixed(5)}`;
      });
    } else {
      pickerMap.setCenter([startLng, startLat]);
    }

    if (pickerMarker) pickerMarker.remove();
    pickerMarker = new resolved.lib.Marker({ color: "#14b8a6" })
      .setLngLat([startLng, startLat])
      .addTo(pickerMap);

    setTimeout(() => pickerMap.resize(), 60);
  };

  function bindPinPicker() {
    document.getElementById("pin-picker-confirm")?.addEventListener("click", () => {
      document.getElementById("pin-picker-modal")?.classList.add("hidden");
      if (pickerCallback) {
        pickerCallback(
          Number(pickerSelected.lat.toFixed(6)),
          Number(pickerSelected.lng.toFixed(6))
        );
      }
    });
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindPinPicker);
  } else {
    bindPinPicker();
  }

  window.Map3DController = Map3DController;
  window.geocodePlace = geocodePlace;
  window.ANGADI_CENTER = ANGADI_CENTER;
})();
