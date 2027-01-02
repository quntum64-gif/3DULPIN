/**
 * 3Dulpin Authenticated Dashboard Controller
 */

import {
  initSupabaseClient,
  subscribeAuthState,
  logoutUser,
  navigateTo,
  uploadFilesToStorage,
} from "./supabase-client.js?v=57";
import { apiRequest, downloadAuthenticatedPdf } from "./api-client.js?v=57";

const state = {
  publicConfig: null,
  profile: null,
  savedIds: new Set(),
  lands: [],
  saleListings: [],
  housing: [],
  bookings: [],
  payments: [],
  userCoords: null,
  mainMap: null,
  housingMap: null,
  mini3dBooted: false,
  activeBookingItem: null,
};

// ==================== HELPERS ====================
function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 4200);
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatInr(amount) {
  return `Rs ${Math.round(Number(amount || 0)).toLocaleString("en-IN")}`;
}

function formatDate(iso) {
  if (!iso) return "-";
  return String(iso).slice(0, 10);
}

function switchView(viewName) {
  document.querySelectorAll(".view-section").forEach((sec) => {
    sec.classList.toggle("active", sec.id === `view-${viewName}`);
  });
  document.querySelectorAll(".nav-item[data-view]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === viewName);
  });

  // Close drawer when switching view
  document.getElementById("sidebar")?.classList.remove("open");
  document.getElementById("sidebar-backdrop")?.classList.add("hidden");
  document.getElementById("open-sidebar-btn")?.setAttribute("aria-expanded", "false");
  window.scrollTo({ top: 0, behavior: "smooth" });

  if (viewName === "map-3d") {
    ensureMainMap();
    setTimeout(() => state.mainMap?.resize(), 60);
  } else if (viewName === "find-housing") {
    ensureHousingMap();
    setTimeout(() => state.housingMap?.resize(), 60);
    searchHousing(false);
  } else if (viewName === "bookings" || viewName === "payments") {
    loadBookingsAndPayments();
  } else if (viewName === "land-records") {
    loadLands();
  } else if (viewName === "buy-sell-land") {
    loadSaleListings();
    loadMyLandsAndInquiries();
  }
}

// ==================== MAP INITIALIZATION ====================
function findItemById(id) {
  if (state.lastLookupLand && (state.lastLookupLand.id === id || state.lastLookupLand.ulpin === id)) {
    return state.lastLookupLand;
  }
  return (
    state.lands.find((x) => x.id === id || x.ulpin === id) ||
    state.saleListings.find((x) => x.id === id) ||
    state.housing.find((x) => x.id === id) ||
    null
  );
}

function ensureMainMap() {
  if (!state.mainMap && window.Map3DController) {
    state.mainMap = new window.Map3DController(
      "main-3d-map",
      state.publicConfig?.mapboxToken || "",
      {
        onInspect3D: (id) => {
          const item = findItemById(id);
          if (item && window.open3DBuildingViewer) {
            window.open3DBuildingViewer(item);
          }
        },
        onOpenAction: (id, kind) => {
          const item = findItemById(id);
          if (!item) return;
          if (kind === "land") {
            openLandDetailModal(item);
          } else {
            openBookingModal(item);
          }
        },
        onRouteSelect: (id) => {
          const item = findItemById(id);
          if (item) selectHousingRoute(item, "full");
        },
      }
    );
    state.mainMap.init();
  }
  state.mainMap?.setItems([...state.lands, ...state.saleListings, ...state.housing]);
}

function ensureHousingMap() {
  if (!state.housingMap && window.Map3DController) {
    state.housingMap = new window.Map3DController(
      "housing-inline-map",
      state.publicConfig?.mapboxToken || "",
      {
        zoom: 14.5,
        flat2D: true,
        onInspect3D: null,
        onOpenAction: (id) => {
          const item = findItemById(id);
          if (item) openBookingModal(item);
        },
        onRouteSelect: (id) => {
          const item = findItemById(id);
          if (item) selectHousingRoute(item, "inline");
        },
      }
    );
    state.housingMap.init();
  }
  state.housingMap?.setItems(state.housing);
}

function applyRoleExperience(role) {
  const pill = document.getElementById("role-hero-pill");
  const title = document.getElementById("role-hero-title");
  const sub = document.getElementById("role-hero-sub");
  const actions = document.getElementById("role-hero-actions");

  const navMap = {
    overview: document.querySelectorAll('.nav-item[data-view="overview"]'),
    lands: document.querySelectorAll('.nav-item[data-view="land-records"]'),
    sell: document.querySelectorAll('.nav-item[data-view="buy-sell-land"]'),
    housing: document.querySelectorAll('.nav-item[data-view="find-housing"]'),
    map: document.querySelectorAll('.nav-item[data-view="map-3d"]'),
    bookings: document.querySelectorAll('.nav-item[data-view="bookings"]'),
    payments: document.querySelectorAll('.nav-item[data-view="payments"]'),
  };

  Object.values(navMap).forEach((list) => list.forEach((el) => el?.classList.remove("hidden")));

  if (role === "Student") {
    pill.textContent = "STUDENT PORTAL";
    title.innerHTML = 'Digital 3D Land Records &amp; <span class="hero-highlight">3D Student Rental, PG &amp; Hostel.</span>';
    sub.textContent = "Verify 3D ULPIN land records, trade property directly without brokers, and book budget-wise student rentals, PGs, and hostels.";
    actions.innerHTML = `
      <button class="btn btn-hero-primary" data-goto="find-housing" type="button"><i data-lucide="building-2"></i><span>Find Rental / PG / Hostel</span></button>
      <button class="btn btn-hero-glass" data-goto="land-records" type="button"><i data-lucide="shield-check"></i><span>Verify ULPIN Vault</span></button>
    `;
  } else if (role === "Land Owner") {
    pill.textContent = "LAND OWNER PORTAL";
    title.innerHTML = '3DULPIN Digital Land Vault &amp; <span class="hero-highlight">Direct Property Portal.</span>';
    sub.textContent = "Store digital ULPIN records with QR certificates, or list land and houses directly for sale.";
    actions.innerHTML = `
      <button class="btn btn-hero-primary" data-goto="land-records" type="button"><i data-lucide="shield-check"></i><span>ULPIN Land Vault</span></button>
      <button class="btn btn-hero-glass" data-goto="buy-sell-land" type="button"><i data-lucide="landmark"></i><span>Sell Land / House</span></button>
    `;
  } else {
    pill.textContent = "PG & RENTAL OWNER HUB";
    title.innerHTML = '3D Student Rental, PG &amp; <span class="hero-highlight">Hostel Management.</span>';
    sub.textContent = "Publish student rooms, rentals, PGs & hostels with 3D building views and digital receipts.";
    actions.innerHTML = `
      <button class="btn btn-hero-primary" data-goto="find-housing" type="button"><i data-lucide="building-2"></i><span>Add / Manage PG &amp; Hostel</span></button>
      <button class="btn btn-hero-glass" data-goto="bookings" type="button"><i data-lucide="calendar-check"></i><span>View Student Bookings</span></button>
    `;
  }

  actions.querySelectorAll("[data-goto]").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.goto));
  });
  if (window.lucide) window.lucide.createIcons();
}

// ==================== DATA LOADERS ====================
async function loadProfile() {
  const res = await apiRequest("/api/auth/profile");
  state.profile = res.profile;
  if (!state.profile?.role) {
    navigateTo("/");
    return;
  }
  const name = state.profile.name || state.profile.email || "User";
  document.getElementById("user-display-name").textContent = name;
  document.getElementById("user-role-badge").textContent = state.profile.role;
  document.getElementById("user-avatar").textContent = name.charAt(0).toUpperCase();
  applyRoleExperience(state.profile.role);

  // Pre-fill profile & contact fields
  document.getElementById("prof-name").value = state.profile.name || "";
  document.getElementById("prof-email").value = state.profile.email || "";
  document.getElementById("prof-role").value = state.profile.role || "Student";
  document.getElementById("prof-phone").value = state.profile.phone || "";
  document.getElementById("prof-city").value = state.profile.city || "";
  document.getElementById("prof-pin").value = state.profile.pinCode || "";

  document.getElementById("land-contact-name").value = name;
  document.getElementById("land-contact-phone").value = state.profile.phone || "";
  if (document.getElementById("sale-contact-name")) document.getElementById("sale-contact-name").value = name;
  if (document.getElementById("sale-contact-phone")) document.getElementById("sale-contact-phone").value = state.profile.phone || "";
  document.getElementById("acc-owner-name").value = name;
  document.getElementById("acc-owner-phone").value = state.profile.phone || "";
}

async function loadDashboardSummary() {
  const data = await apiRequest("/api/dashboard/summary");
  state.savedIds = new Set(data.savedIds || []);
  state.lands = data.mapItems?.lands || [];
  state.saleListings = data.mapItems?.saleListings || [];
  state.housing = data.mapItems?.housing || [];

  const stats = data.stats || {};
  document.getElementById("stat-listings").textContent = stats.totalListings ?? 0;
  document.getElementById("stat-listings-sub").textContent =
    `${stats.landsCount ?? 20} ULPIN Certs · ${stats.housingCount ?? 32} Rooms/PGs`;
  document.getElementById("stat-bookings").textContent = stats.bookingsCount ?? 0;
  document.getElementById("stat-saved").textContent = stats.savedCount ?? 0;

  const badge = document.getElementById("notif-badge");
  const unread = stats.unreadNotifications || 0;
  badge.textContent = unread;
  badge.classList.toggle("hidden", unread === 0);

  renderActivityList(data.recentActivity || []);
  renderLandsGrid(state.lands);
  renderSaleListingsGrid(state.saleListings);
  await searchHousing(false);

  if (state.mainMap) state.mainMap.setItems([...state.lands, ...state.saleListings, ...state.housing]);

  if (!state.mini3dBooted && window.initMiniCampusPreview) {
    state.mini3dBooted = true;
    window.initMiniCampusPreview("overview-mini-3d");
  }
}

function renderActivityList(items) {
  const container = document.getElementById("recent-activity-list");
  if (!items.length) {
    container.innerHTML =
      `<div class="empty-state-sm">No activity yet. Start by adding a land record or searching student housing.</div>`;
    return;
  }
  container.innerHTML = items
    .map(
      (act) => `
      <div class="activity-item">
        <span class="activity-dot"></span>
        <div>
          <strong>${escapeHtml(act.title)}</strong>
          <p>${escapeHtml(act.description)} · ${formatDate(act.createdAt)}</p>
        </div>
      </div>`
    )
    .join("");
}

// ==================== ULPIN LAND RECORDS VAULT ====================
async function loadLands() {
  const params = new URLSearchParams();
  const q = document.getElementById("land-filter-q")?.value.trim() || "";
  const propertyType = document.getElementById("land-filter-type")?.value || "All";
  const scope = document.getElementById("land-filter-scope")?.value || "all";

  if (q) params.set("q", q);
  if (propertyType && propertyType !== "All") params.set("propertyType", propertyType);
  if (scope) params.set("scope", scope);

  const data = await apiRequest(`/api/lands?${params.toString()}`);
  state.lands = data.lands || [];
  renderLandsGrid(state.lands);
}

function renderLandsGrid(lands) {
  const countPill = document.getElementById("my-vault-count");
  if (countPill) countPill.textContent = `${lands.length} record${lands.length === 1 ? "" : "s"}`;

  const grid = document.getElementById("land-records-grid");
  if (!grid) return;
  if (!lands.length) {
    grid.innerHTML = `
      <div class="empty-state">
        <i data-lucide="shield-check" style="width:36px;height:36px;"></i>
        <h3>Your Private ULPIN Vault is Empty</h3>
        <p class="muted">For land record privacy, only your own registered or claimed ULPIN parcels appear here. Verify any ULPIN above (e.g., KA29BLG0000001) or register a new digital record.</p>
        <button class="btn btn-teal" style="margin-top:14px;" id="empty-add-land-btn" type="button">Add Land / House ULPIN Record</button>
      </div>`;
    document.getElementById("empty-add-land-btn")?.addEventListener("click", () => {
      document.getElementById("add-ulpin-panel")?.classList.remove("hidden");
      document.getElementById("land-title")?.focus();
    });
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  grid.innerHTML = lands
    .map((land) => {
      const saved = state.savedIds.has(land.id);
      const thumb =
        land.photos && land.photos.length
          ? `<img src="${escapeHtml(land.photos[0])}" alt="${escapeHtml(land.title)}" />`
          : `<div class="listing-thumb-placeholder"><i data-lucide="shield-check"></i><span>${escapeHtml(land.ulpin || land.surveyNumber)}</span></div>`;

      return `
        <article class="card listing-card">
          <div class="listing-thumb">
            ${thumb}
            <div class="badge-row-top">
              <div style="display:flex;gap:6px;">
                <span class="pill pill-type">${escapeHtml(land.propertyType || "Land")}</span>
                <span class="pill pill-verified">Digital Cert</span>
              </div>
              <button class="save-heart-btn ${saved ? "saved" : ""}" data-save-id="${land.id}" type="button" title="Save record">
                <i data-lucide="bookmark"></i>
              </button>
            </div>
          </div>

          <div class="listing-body">
            <div class="ulpin-code-badge">ULPIN: ${escapeHtml(land.ulpin || land.surveyNumber)}</div>
            <div class="listing-title-row">
              <h3>${escapeHtml(land.title)}</h3>
              <span class="chip">${escapeHtml(land.certificateNo || "KA-CERT")}</span>
            </div>

            <div class="listing-meta-chips">
              <span class="chip">Survey: ${escapeHtml(land.surveyNumber)}</span>
              <span class="chip">${escapeHtml(land.area)} ${escapeHtml(land.areaUnit || "sq ft")}</span>
              <span class="chip">${escapeHtml(land.city)} - ${escapeHtml(land.pinCode)}</span>
              <span class="chip">Chain: ${(land.ownerHistory || []).length} record(s)</span>
            </div>

            <p class="muted-sm">Holder: <strong>${escapeHtml(land.contactName)}</strong> · Khata: <strong>${escapeHtml(land.khataNumber || "Verified")}</strong></p>

            <div class="listing-actions">
              <button class="btn btn-sm btn-outline" data-land-3d="${land.id}" type="button">
                <i data-lucide="box"></i><span>3D View</span>
              </button>
              <button class="btn btn-sm btn-indigo" data-land-details="${land.id}" type="button">
                <i data-lucide="file-badge"></i><span>Digital Certificate</span>
              </button>
              <button class="btn btn-sm btn-teal" data-land-pdf="${land.id}" type="button">
                <i data-lucide="download"></i><span>Certificate PDF</span>
              </button>
            </div>
          </div>
        </article>`;
    })
    .join("");

  if (window.lucide) window.lucide.createIcons();
}

function formatCertDisplayDate(rawVal, fallback = "-") {
  if (!rawVal) return fallback;
  const d = new Date(rawVal);
  if (Number.isNaN(d.getTime())) return String(rawVal).slice(0, 12);
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

function renderDigitalCertificateHtml(land) {
  const ulpin = land.ulpin || land.id || "-";
  const certNo = land.certificateNo || `CERT-${ulpin}-0001`;
  const issueDate = formatCertDisplayDate(new Date().toISOString(), "09 Dec 2026");
  const createdDate = formatCertDisplayDate(land.createdAt, issueDate);
  const rawStatus = String(land.status || "Verified").trim();
  const statusLower = rawStatus.toLowerCase();

  let statusText = "Not yet verified by an administrator";
  let statusClass = "cert-status-pending";
  let verBadge = `<span class="pill pill-pending">PENDING</span>`;
  let verBy = "not verified";
  let verOn = "not verified";
  let verNote = "A badge appears here once an administrator verifies the documents.";

  if (statusLower === "verified") {
    statusText = "Verified by administrator";
    statusClass = "cert-status-verified";
    verBadge = `<span class="pill pill-verified">VERIFIED</span>`;
    verBy = land.verifiedBy === "demo_admin" ? "Quantum Admin (3D ULPIN)" : (land.verifiedBy || "3D ULPIN Registry Admin");
    verOn = formatCertDisplayDate(land.verifiedAt || land.createdAt, issueDate);
    verNote = `Hash: ${land.digitalSignatureHash || "SHA256:3DULPIN-VERIFIED"}`;
  } else if (statusLower === "disputed" || statusLower === "rejected") {
    statusText = `${rawStatus} by administrator`;
    statusClass = "cert-status-flagged";
    verBadge = `<span class="pill pill-danger">${escapeHtml(rawStatus.toUpperCase())}</span>`;
    verBy = land.verifiedBy || "3D ULPIN Registry Admin";
    verOn = formatCertDisplayDate(land.verifiedAt, issueDate);
    verNote = land.verificationNotes || "Flagged during administrator review.";
  }

  const areaNum = Number(land.area);
  const areaFmt = Number.isFinite(areaNum) ? areaNum.toLocaleString("en-IN") : String(land.area || "-");
  const areaStr = `${areaFmt} ${land.areaUnit || "sq ft"}`;
  const surveyStr = land.hissa ? `${land.surveyNumber || "-"} (Hissa ${land.hissa})` : (land.surveyNumber || "-");
  const localityStr = [land.village || land.locality || land.address, land.district || land.city].filter(Boolean).join(", ") || "Belagavi, Karnataka";
  const coordsStr = land.lat != null && land.lng != null ? `${Number(land.lat).toFixed(4)}, ${Number(land.lng).toFixed(4)}` : "-";
  const domain = state.publicConfig?.customDomain || window.location.host || "3dulpin.in";
  const verifyUrl = `${domain}/land/${ulpin}`;

  const hist = (land.ownerHistory && land.ownerHistory.length)
    ? land.ownerHistory.slice(0, 4)
    : [{ ownerName: `${land.contactName || "-"} (current)`, date: createdDate, transferType: "Current Registered Holder" }];

  const histRows = hist
    .map((h, i) => {
      const rawD = String(h.date || h.transferDate || createdDate);
      const yr = /^\d{4}/.test(rawD) ? rawD.slice(0, 4) : formatCertDisplayDate(rawD, "-");
      let nameTxt = h.ownerName || h.toName || "-";
      if (i === hist.length - 1 && !nameTxt.toLowerCase().includes("(current)")) {
        nameTxt = `${nameTxt} (current)`;
      }
      return `<tr><td><strong>${escapeHtml(yr)}</strong></td><td>${escapeHtml(nameTxt)}</td></tr>`;
    })
    .join("");

  return `
    <div class="cert-sheet">
      <div class="cert-sheet-inner">
        <div class="cert-watermark">DIGITAL COPY</div>
        <div class="cert-top-bar">
          <div class="cert-brand">
            <div class="cert-brand-mark"><span></span></div>
            <div>
              <div class="cert-brand-title">3D ULPIN</div>
              <div class="cert-brand-sub">Digital land and house records</div>
            </div>
          </div>
          <div class="cert-meta-right">
            <span class="cert-meta-label">CERTIFICATE NO.</span>
            <span class="cert-meta-value">${escapeHtml(certNo)}</span>
            <span class="cert-meta-label">DATE OF ISSUE</span>
            <span class="cert-meta-value" style="margin-bottom:0;">${escapeHtml(issueDate)}</span>
          </div>
        </div>

        <div class="cert-heading-block">
          <h2>Digital Land Record Certificate</h2>
          <p>Record of property details and ownership history stored on 3D ULPIN</p>
          <div class="cert-accent-line"></div>
        </div>

        <div class="cert-callouts">
          <div class="cert-callout">
            <span class="cert-meta-label">UNIQUE LAND PARCEL IDENTIFICATION NUMBER (ULPIN)</span>
            <div class="cert-callout-val">${escapeHtml(ulpin)}</div>
          </div>
          <div class="cert-callout navy-accent">
            <span class="cert-meta-label">REGISTERED OWNER</span>
            <div class="cert-callout-val">${escapeHtml(land.contactName || "-")}</div>
            <div class="cert-callout-sub">${land.isDemo ? "Verified registry holder" : "Registered account holder"} · Phone: ${escapeHtml(land.contactPhone || "-")}</div>
          </div>
        </div>

        <div class="cert-body-cols">
          <div class="cert-kv-grid">
            <div class="cert-kv-cell">
              <span class="cert-meta-label">PROPERTY TYPE</span>
              <div class="cert-kv-val">${escapeHtml(land.landType || land.propertyType || "Residential")}</div>
            </div>
            <div class="cert-kv-cell">
              <span class="cert-meta-label">SURVEY NUMBER</span>
              <div class="cert-kv-val">${escapeHtml(surveyStr)}</div>
            </div>
            <div class="cert-kv-cell">
              <span class="cert-meta-label">AREA</span>
              <div class="cert-kv-val">${escapeHtml(areaStr)}</div>
            </div>
            ${String(land.propertyType || "Land").toLowerCase() === "house" ? `
            <div class="cert-kv-cell">
              <span class="cert-meta-label">FLOORS</span>
              <div class="cert-kv-val">${escapeHtml(String(land.floors || 1))}</div>
            </div>` : ""}
            <div class="cert-kv-cell">
              <span class="cert-meta-label">LOCALITY</span>
              <div class="cert-kv-val">${escapeHtml(localityStr)}</div>
            </div>
            <div class="cert-kv-cell">
              <span class="cert-meta-label">LATITUDE, LONGITUDE</span>
              <div class="cert-kv-val">${escapeHtml(coordsStr)}</div>
            </div>
            <div class="cert-kv-cell no-border">
              <span class="cert-meta-label">RECORD CREATED</span>
              <div class="cert-kv-val">${escapeHtml(createdDate)}</div>
            </div>
            <div class="cert-kv-cell no-border">
              <span class="cert-meta-label">VERIFICATION STATUS</span>
              <div class="cert-kv-val ${statusClass}">${escapeHtml(statusText)}</div>
            </div>
          </div>

          <div>
            <span class="cert-meta-label">OWNERSHIP HISTORY</span>
            <table class="cert-hist-table">
              <thead><tr><th style="width:78px;">Year</th><th>Owner</th></tr></thead>
              <tbody>${histRows}</tbody>
            </table>
          </div>
        </div>

        <div class="cert-bottom-row">
          <div class="cert-qr-wrap">
            <img class="cert-qr-img" src="/api/lands/${encodeURIComponent(ulpin)}/qr" alt="QR code for ${escapeHtml(ulpin)}" />
            <div>
              <span class="cert-meta-label">VERIFY THIS RECORD</span>
              <div style="font-size:0.82rem;color:#0f172a;margin-top:2px;">Scan the code or search the ULPIN on the website.</div>
              <div class="cert-verify-url">${escapeHtml(verifyUrl)}</div>
              <div class="cert-callout-sub">Generated automatically by 3D ULPIN · Khata: ${escapeHtml(land.khataNumber || "KH-101")}</div>
            </div>
          </div>

          <div class="cert-admin-box">
            <div class="cert-admin-head">
              <span class="cert-meta-label" style="margin:0;">ADMINISTRATOR VERIFICATION</span>
              ${verBadge}
            </div>
            <div>Verified by: <strong>${escapeHtml(verBy)}</strong></div>
            <div>Verified on: <strong>${escapeHtml(verOn)}</strong></div>
            <div class="cert-callout-sub">${escapeHtml(verNote)}</div>
          </div>
        </div>

        <div class="cert-disclaimer-bar">
          Informational copy. 3D ULPIN is a student project, not an official government service. This certificate is not proof of title. · Powered by Quantum Coders
        </div>
      </div>
    </div>
  `;
}

async function lookupUlpin(pinQuery) {
  const panel = document.getElementById("ulpin-result-panel");
  if (!panel) return;
  const trimmed = String(pinQuery || "").trim().toUpperCase();
  if (!trimmed) {
    panel.classList.add("hidden");
    return;
  }

  try {
    const res = await apiRequest(`/api/lands/ulpin/${encodeURIComponent(trimmed)}`);
    const land = res.land;
    state.lastLookupLand = land;
    const isOwned = (state.lands || []).some((item) => item.id === land.id || item.ulpin === land.ulpin);
    panel.classList.remove("hidden");
    panel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:12px;">
        <strong>ULPIN Certificate Preview · ${escapeHtml(land.ulpin)}</strong>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-sm btn-outline" id="ulpin-open-3d" type="button"><i data-lucide="box"></i><span>3D Land View</span></button>
          ${
            isOwned
              ? `<span class="pill pill-verified" style="padding:8px 12px;">In ULPIN Vault</span>`
              : `<button class="btn btn-sm btn-indigo" id="ulpin-claim-btn" type="button"><i data-lucide="shield-check"></i><span>Save to My ULPIN Vault</span></button>`
          }
          <button class="btn btn-sm btn-teal" id="ulpin-pdf-btn" type="button"><i data-lucide="download"></i><span>Download Digital Certificate (PDF)</span></button>
        </div>
      </div>
      ${renderDigitalCertificateHtml(land)}
    `;
    document.getElementById("ulpin-open-3d")?.addEventListener("click", () => window.open3DBuildingViewer?.(land));
    document.getElementById("ulpin-claim-btn")?.addEventListener("click", async () => {
      try {
        await apiRequest("/api/lands/claim", {
          method: "POST",
          body: JSON.stringify({ ulpin: land.ulpin }),
        });
        showToast("ULPIN record added to your personal Land Vault!", "success");
        await loadLands();
        await lookupUlpin(land.ulpin);
      } catch (claimErr) {
        showToast(claimErr.message || "Could not claim ULPIN record.", "error");
      }
    });
    document.getElementById("ulpin-pdf-btn")?.addEventListener("click", () => handleLandPdfDownload(land.id, land.ulpin || land.surveyNumber));
    if (window.lucide) window.lucide.createIcons();
  } catch (err) {
    panel.classList.remove("hidden");
    panel.innerHTML = `<div class="form-alert error" style="margin:0;">${escapeHtml(err.message)}</div>`;
  }
}

async function selectHousingRoute(item, targetView = "inline") {
  if (!item) return;
  if (targetView === "inline") ensureHousingMap();
  else ensureMainMap();

  const mapCtrl = targetView === "inline" ? state.housingMap : state.mainMap;
  const routeBox = document.getElementById(
    targetView === "inline" ? "selected-room-route-box" : "fullmap-route-box"
  );

  const routeInfo = (await mapCtrl?.drawRouteFromAngadi(item)) || {
    distanceKm: item.distanceFromAngadiKm ?? item.distanceKm ?? 0.8,
    walkMins: 10,
    driveMins: 3,
    googleMapsUrl: `https://www.google.com/maps/dir/?api=1&origin=15.8135,74.4879&destination=${item.lat},${item.lng}&travelmode=driving`,
  };

  if (targetView === "inline") {
    const rTitle = document.getElementById("housing-route-title");
    const rSub = document.getElementById("housing-route-sub");
    const rLink = document.getElementById("housing-gmaps-link");
    if (rTitle) rTitle.textContent = `Angadi College → ${item.title}`;
    if (rSub) rSub.textContent = `${item.address}, ${item.city} · ${routeInfo.distanceKm} km (~${routeInfo.walkMins} min walk)`;
    if (rLink) rLink.href = routeInfo.googleMapsUrl;
  }

  if (routeBox) {
    routeBox.classList.remove("hidden");
    routeBox.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
        <div>
          <strong>Route: Angadi College → ${escapeHtml(item.title)}</strong>
          <div class="muted-sm">${escapeHtml(item.type)} · ${formatInr(item.rent)}/mo · ${item.rating || 4.5}/5.0</div>
        </div>
        <button type="button" class="icon-btn" id="close-route-box-${targetView}" style="width:28px;height:28px;"><i data-lucide="x"></i></button>
      </div>
      <div class="route-stats-row">
        <span class="route-stat-pill">Distance: ${routeInfo.distanceKm} km</span>
        <span class="route-stat-pill">Walk: ~${routeInfo.walkMins} min</span>
        <span class="route-stat-pill">Bike/Auto: ~${routeInfo.driveMins} min</span>
      </div>
      <div style="margin-bottom:8px;">
        <strong>Owner:</strong> ${escapeHtml(item.ownerName)} ·
        <a href="tel:${escapeHtml(item.ownerPhone)}" style="color:var(--teal);font-weight:700;">${escapeHtml(item.ownerPhone)}</a><br/>
        <span class="muted-sm">${escapeHtml(item.address)}, ${escapeHtml(item.city)}</span>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <a href="${routeInfo.googleMapsUrl}" target="_blank" rel="noopener" class="btn btn-xs btn-indigo">
          <i data-lucide="external-link"></i><span>Google Maps Route</span>
        </a>
        ${
          targetView !== "inline"
            ? `<button type="button" class="btn btn-xs btn-outline" id="route-box-3d-${targetView}">
                <i data-lucide="box"></i><span>View Room 3D</span>
               </button>`
            : ""
        }
        <button type="button" class="btn btn-xs btn-teal" id="route-box-book-${targetView}">
          <span>Book Now</span>
        </button>
      </div>
    `;
    document.getElementById(`close-route-box-${targetView}`)?.addEventListener("click", () => {
      routeBox.classList.add("hidden");
      mapCtrl?.clearRoute();
    });
    document.getElementById(`route-box-3d-${targetView}`)?.addEventListener("click", () => {
      window.open3DBuildingViewer?.({ ...item, defaultInterior: true });
    });
    document.getElementById(`route-box-book-${targetView}`)?.addEventListener("click", () => {
      openBookingModal(item);
    });
    if (window.lucide) window.lucide.createIcons();
  }
}

function openLandDetailModal(land) {
  const modal = document.getElementById("land-detail-modal");
  document.getElementById("land-detail-title").textContent = `${land.title || "Land Record"} · Digital Certificate`;

  const docsHtml = (land.documents || []).length
    ? land.documents
        .map(
          (url, i) =>
            `<a href="${escapeHtml(url)}" target="_blank" rel="noopener" class="btn btn-xs btn-outline">Document ${i + 1}</a>`
        )
        .join(" ")
    : `<span class="muted-sm">Platform-verified digital record entry.</span>`;

  document.getElementById("land-detail-body").innerHTML = `
    ${renderDigitalCertificateHtml(land)}
    <p style="margin:14px 0 8px;font-size:0.9rem;">${escapeHtml(land.description || "Digitally archived land parcel and ownership record.")}</p>
    <div style="margin-top:8px;"><strong>Archived Record Attachments:</strong> ${docsHtml}</div>
    <div class="modal-footer-end" style="gap:8px;">
      <button class="btn btn-outline" id="detail-open-3d" type="button">Inspect Parcel in 3D</button>
      <button class="btn btn-teal" id="detail-dl-pdf" type="button">Download Digital Certificate (PDF)</button>
    </div>
  `;

  document.getElementById("detail-open-3d")?.addEventListener("click", () => {
    modal.classList.add("hidden");
    window.open3DBuildingViewer?.(land);
  });
  document.getElementById("detail-dl-pdf")?.addEventListener("click", () => {
    handleLandPdfDownload(land.id, land.ulpin || land.surveyNumber);
  });

  modal.classList.remove("hidden");
}

function openContactSellerModal(listing) {
  document.getElementById("inq-land-id").value = listing.id;
  document.getElementById("inq-phone").value = state.profile?.phone || "";
  const ownerName = listing.sellerName || listing.contactName || "Property Owner";
  const ownerPhone = listing.sellerPhone || listing.contactPhone || "";
  const priceVal = listing.askingPrice ?? listing.price ?? 0;
  document.getElementById("contact-seller-info").innerHTML = `
    <strong>${escapeHtml(listing.title)}</strong> (${escapeHtml(listing.propertyType || "Property")} · ${escapeHtml(listing.area || "")} ${escapeHtml(listing.areaUnit || "sq ft")})<br/>
    Price: <strong>${formatInr(priceVal)}</strong> · Owner: <strong>${escapeHtml(ownerName)}</strong> · ${escapeHtml(ownerPhone)}
  `;
  document.getElementById("contact-seller-modal").classList.remove("hidden");
}

async function handleLandPdfDownload(landId, surveyNum) {
  try {
    showToast("Generating Digital Land Record Certificate PDF...");
    await downloadAuthenticatedPdf(
      `/api/lands/${landId}/pdf`,
      `3Dulpin_Certificate_${surveyNum || landId}.pdf`
    );
    showToast("Digital Land Record Certificate downloaded!", "success");
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ==================== SEPARATE BUY / SELL MARKETPLACE (NO ULPIN) ====================
async function loadSaleListings() {
  const grid = document.getElementById("sale-listings-grid");
  if (!grid) return;
  const params = new URLSearchParams();
  const q = document.getElementById("sale-filter-q")?.value.trim() || "";
  const propertyType = document.getElementById("sale-filter-type")?.value || "All";
  const maxPrice = document.getElementById("sale-filter-max-price")?.value || "";

  if (q) params.set("q", q);
  if (propertyType && propertyType !== "All") params.set("propertyType", propertyType);
  if (maxPrice) params.set("maxPrice", maxPrice);

  const data = await apiRequest(`/api/listings?${params.toString()}`);
  state.saleListings = data.listings || [];
  renderSaleListingsGrid(state.saleListings);
}

function renderSaleListingsGrid(listings) {
  const grid = document.getElementById("sale-listings-grid");
  if (!grid) return;
  if (!listings.length) {
    grid.innerHTML = `
      <div class="empty-state">
        <i data-lucide="home" style="width:36px;height:36px;"></i>
        <h3>No properties match your filter</h3>
        <p class="muted">Adjust filters or list your own Land or House using "Post Land / House".</p>
      </div>`;
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  grid.innerHTML = listings
    .map((item) => {
      const saved = state.savedIds.has(item.id);
      const priceVal = item.askingPrice ?? item.price ?? 0;
      const ownerName = item.sellerName || item.contactName || "Owner";
      const ownerPhone = item.sellerPhone || listingPhoneFallback(item);
      const thumb =
        item.photos && item.photos.length
          ? `<img src="${escapeHtml(item.photos[0])}" alt="${escapeHtml(item.title)}" />`
          : `<div class="listing-thumb-placeholder"><i data-lucide="building"></i><span>${escapeHtml(item.propertyType || "Property")} · 3D Ready</span></div>`;
      const isSold = item.status === "Sold" || item.status === "Reserved";
      const statusBadge =
        item.status === "Sold"
          ? `<span class="pill" style="background:#fee2e2;color:#b91c1c;">Sold Out</span>`
          : item.status === "Reserved"
            ? `<span class="pill" style="background:#fef3c7;color:#b45309;">Reserved</span>`
            : `<span class="pill pill-verified">Available · Direct Sale</span>`;

      return `
        <article class="card listing-card">
          <div class="listing-thumb">
            ${thumb}
            <div class="badge-row-top">
              <div style="display:flex;gap:6px;">
                <span class="pill pill-type">${escapeHtml(item.propertyType || "Land")}</span>
                ${statusBadge}
              </div>
              <button class="save-heart-btn ${saved ? "saved" : ""}" data-save-id="${item.id}" type="button" title="Save property">
                <i data-lucide="bookmark"></i>
              </button>
            </div>
          </div>

          <div class="listing-body">
            <div class="listing-title-row">
              <h3>${escapeHtml(item.title)}</h3>
              <span class="listing-price">${formatInr(priceVal)}</span>
            </div>

            <div class="listing-meta-chips">
              <span class="chip">${escapeHtml(item.area)} ${escapeHtml(item.areaUnit || "sq ft")}</span>
              ${String(item.propertyType || "Land").toLowerCase() !== "land" ? `<span class="chip">${escapeHtml(item.floors || 1)} Floor(s)</span>` : ""}
              <span class="chip">${escapeHtml(item.city || "Karnataka")}${item.pinCode ? " - " + escapeHtml(item.pinCode) : ""}</span>
            </div>

            <p class="muted-sm">${escapeHtml(item.address || "")}</p>
            <p class="muted-sm">Seller: <strong>${escapeHtml(ownerName)}</strong> · <a href="tel:${escapeHtml(ownerPhone)}">${escapeHtml(ownerPhone)}</a> (Zero Broker Fee)</p>

            <div class="listing-actions">
              <button class="btn btn-sm btn-outline" data-sale-3d="${item.id}" type="button">
                <i data-lucide="box"></i><span>3D View</span>
              </button>
              <button class="btn btn-sm btn-teal" data-sale-buy="${item.id}" type="button" ${isSold ? "disabled" : ""}>
                <i data-lucide="shopping-bag"></i><span>${isSold ? escapeHtml(item.status) : "Buy Property"}</span>
              </button>
              <button class="btn btn-sm btn-indigo" data-sale-contact="${item.id}" type="button">
                <i data-lucide="phone"></i><span>Contact Owner</span>
              </button>
            </div>
          </div>
        </article>`;
    })
    .join("");

  if (window.lucide) window.lucide.createIcons();
}

function openBuyPropertyModal(listing) {
  const modal = document.getElementById("buy-property-modal");
  if (!modal) return;
  const priceVal = listing.askingPrice ?? listing.price ?? 0;
  modal.dataset.priceVal = String(priceVal);
  modal.dataset.title = listing.title || "Property";
  document.getElementById("buy-listing-id").value = listing.id;
  document.getElementById("buy-buyer-phone").value = state.profile?.phone || "";
  document.getElementById("buy-property-summary").innerHTML = `
    <strong>${escapeHtml(listing.title)}</strong> (${escapeHtml(listing.propertyType || "Property")})<br/>
    Location: <strong>${escapeHtml(listing.address || "")}, ${escapeHtml(listing.city || "Karnataka")}</strong><br/>
    Area: <strong>${escapeHtml(listing.area || "")} ${escapeHtml(listing.areaUnit || "sq ft")}</strong> ·
    Total Price: <strong>${formatInr(priceVal)}</strong><br/>
    Seller: <strong>${escapeHtml(listing.sellerName || "Owner")}</strong> · ${escapeHtml(listing.sellerPhone || "")}
  `;
  modal.classList.remove("hidden");
  if (window.lucide) window.lucide.createIcons();
}

function listingPhoneFallback(item) {
  return item.contactPhone || "+91 9845000000";
}

async function loadMyLandsAndInquiries() {
  const [mineRes, purRes, inqRes] = await Promise.all([
    apiRequest("/api/listings?mineOnly=true"),
    apiRequest("/api/listings/purchases"),
    apiRequest("/api/lands/inquiries"),
  ]);

  const myList = document.getElementById("my-lands-list");
  const myListings = mineRes.listings || [];
  if (myList) {
    if (!myListings.length) {
      myList.innerHTML = `<div class="empty-state-sm">No sale listings posted yet. Use the "Post Land / House" tab to publish one.</div>`;
    } else {
      myList.innerHTML = myListings
        .map(
          (l) => `
          <div class="activity-item" style="justify-content:space-between;align-items:center;">
            <div>
              <strong>${escapeHtml(l.title)} (${escapeHtml(l.propertyType || "Property")})</strong>
              <p>${formatInr(l.askingPrice ?? l.price)} · ${escapeHtml(l.area)} ${escapeHtml(l.areaUnit || "sq ft")} · ${escapeHtml(l.status || "Active")}</p>
            </div>
            <div style="display:flex;gap:6px;">
              <button class="btn btn-xs btn-outline" data-sale-3d="${l.id}" type="button">3D View</button>
              <button class="btn btn-xs btn-danger-outline" data-delete-sale="${l.id}" type="button">Delete</button>
            </div>
          </div>`
        )
        .join("");
    }
  }

  const purList = document.getElementById("my-purchases-list");
  const myPurchases = purRes.purchases || [];
  if (purList) {
    if (!myPurchases.length) {
      purList.innerHTML = `<div class="empty-state-sm">No purchased or reserved properties yet. Click "Buy Property" on any listing to purchase.</div>`;
    } else {
      purList.innerHTML = myPurchases
        .map(
          (p) => `
          <div class="activity-item">
            <span class="activity-dot"></span>
            <div>
              <strong>${escapeHtml(p.propertyTitle)} (${escapeHtml(p.city || "Karnataka")})</strong>
              <p>${escapeHtml(p.purchaseType)} · Paid ${formatInr(p.amountPaid)} · Ref: <code>${escapeHtml(p.receiptNumber)}</code> · Status: <strong>${escapeHtml(p.status)}</strong></p>
            </div>
          </div>`
        )
        .join("");
    }
  }

  const inqList = document.getElementById("inquiries-list");
  const allInq = [...(inqRes.received || []), ...(inqRes.sent || [])];
  if (inqList) {
    if (!allInq.length) {
      inqList.innerHTML = `<div class="empty-state-sm">No direct owner inquiries yet.</div>`;
    } else {
      inqList.innerHTML = allInq
        .map(
          (inq) => `
          <div class="activity-item">
            <span class="activity-dot"></span>
            <div>
              <strong>${escapeHtml(inq.landTitle || inq.listingTitle || "Property Inquiry")}</strong>
              <p>From ${escapeHtml(inq.buyerName)} (${escapeHtml(inq.buyerPhone || inq.buyerEmail)}): "${escapeHtml(inq.message)}"</p>
            </div>
          </div>`
        )
        .join("");
    }
  }
}

// ==================== STUDENT HOUSING & 5-STAR PRIORITY AI RANKING ====================
async function searchHousing(useGeocode = false) {
  const q = document.getElementById("housing-q")?.value.trim() || "";
  const budget = document.getElementById("housing-budget")?.value || "";
  const budgetMode = document.getElementById("housing-budget-mode")?.value || "max";
  const type = document.getElementById("housing-type")?.value || "All";
  const radiusKm = document.getElementById("housing-radius")?.value || "10";
  const priority = document.getElementById("housing-priority-mode")?.value || "balanced";
  const priorityFacilities = Array.from(
    document.querySelectorAll("#search-priority-facilities input:checked")
  ).map((cb) => cb.value);

  const displayEl = document.getElementById("budget-slider-display");
  if (displayEl) {
    displayEl.textContent = budget ? `Rs ${Number(budget).toLocaleString("en-IN")}` : "All Budgets (32 Rooms)";
  }

  let lat = state.userCoords?.lat ?? null;
  let lng = state.userCoords?.lng ?? null;

  if (useGeocode && q && window.geocodePlace) {
    const geo = await window.geocodePlace(`${q}, Belagavi`, state.publicConfig?.mapboxToken || "");
    if (geo) {
      lat = geo.lat;
      lng = geo.lng;
      state.housingMap?.flyTo(geo.lng, geo.lat, 14.5);
    }
  }

  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (budget) {
    params.set("budget", budget);
    params.set("budgetMode", budgetMode);
  }
  if (type && type !== "All") params.set("type", type);
  if (priority) params.set("priority", priority);
  if (priorityFacilities.length) params.set("facilities", priorityFacilities.join(","));
  if (lat !== null && lng !== null) {
    params.set("lat", lat);
    params.set("lng", lng);
    params.set("radiusKm", radiusKm);
  }

  const data = await apiRequest(`/api/housing?${params.toString()}`);
  state.housing = data.listings || [];
  renderHousingList(state.housing, priorityFacilities);

  const housingVisible = document.getElementById("view-find-housing")?.classList.contains("active");
  if (housingVisible) {
    ensureHousingMap();
    state.housingMap?.setItems(state.housing);
  }

  // Automatically draw 3D route from Angadi College to #1 matching destination (or clear if 0 matches)
  if (state.housing.length > 0) {
    if (housingVisible) {
      await selectHousingRoute(state.housing[0], "inline");
    }
  } else {
    state.housingMap?.clearRoute();
    document.getElementById("selected-room-route-box")?.classList.add("hidden");
    const rTitle = document.getElementById("housing-route-title");
    const rSub = document.getElementById("housing-route-sub");
    if (rTitle) rTitle.textContent = "Angadi College → No matching rooms";
    if (rSub) rSub.textContent = budget ? `No rooms found at Rs ${budget}. Try Rs 1,500 – Rs 5,000.` : "Try another filter.";
  }
}

function renderStarsVisual(starRating) {
  const val = Math.max(0, Math.min(5, Number(starRating || 0)));
  const full = Math.round(val);
  let html = "";
  for (let i = 1; i <= 5; i++) {
    const filled = i <= full;
    html += `<i data-lucide="star" style="width:14px;height:14px;${filled ? "fill:#f59e0b;color:#f59e0b;" : "color:#94a3b8;"}"></i>`;
  }
  return html;
}

function getHousingPhotoUrl(item) {
  if (item.photos && item.photos.length) {
    const p = item.photos[0];
    if (!p.includes("pg_building.jpg") && !p.includes("hostel_building.jpg")) {
      return p;
    }
  }
  const rent = Number(item.rent || 0);
  const rating = Number(item.rating || 4.2);
  const facs = (item.facilities || []).map((f) => String(f).toLowerCase());
  const numMatch = String(item.id || "").match(/(\d+)/);
  const idx = numMatch ? Number(numMatch[1]) : 1;

  if (rent <= 2000) {
    const lowPool = [
      "/static/images/housing/room_simple_budget.jpg",
      "/static/images/housing/hostel_dorm.jpg",
      "/static/images/housing/room_single.jpg",
      "/static/images/housing/room_shared.jpg",
    ];
    return lowPool[idx % lowPool.length];
  }
  if (rent <= 3500) {
    if (facs.includes("ac")) {
      return idx % 2 === 0
        ? "/static/images/housing/room_ac_studio.jpg"
        : "/static/images/housing/room_high_ac.jpg";
    }
    const midPool = [
      "/static/images/housing/room_mid_pg.jpg",
      "/static/images/housing/room_shared.jpg",
      "/static/images/housing/room_single.jpg",
      "/static/images/housing/hostel_dorm.jpg",
    ];
    return midPool[idx % midPool.length];
  }
  if (rating >= 4.8 || rent >= 5000) {
    const bestPool = [
      "/static/images/housing/room_luxury_suite.jpg",
      "/static/images/housing/room_modern_ac_desk.jpg",
      "/static/images/housing/room_high_ac.jpg",
      "/static/images/housing/room_ac_studio.jpg",
    ];
    return bestPool[idx % bestPool.length];
  }
  const highPool = [
    "/static/images/housing/room_modern_ac_desk.jpg",
    "/static/images/housing/room_high_ac.jpg",
    "/static/images/housing/room_ac_studio.jpg",
    "/static/images/housing/room_luxury_suite.jpg",
  ];
  return highPool[idx % highPool.length];
}

function getRoomFeaturesList(item) {
  if (Array.isArray(item.roomInteriorFeatures) && item.roomInteriorFeatures.length) {
    return item.roomInteriorFeatures;
  }
  const rent = Number(item.rent || 0);
  const facs = (item.facilities || []).map((f) => String(f).toLowerCase());
  if (rent <= 2000) return ["Simple Metal Bed", "Basic Study Table & Chair", "Ceiling Fan"];
  if (rent <= 3500) {
    return ["Wooden Bed & Mattress", "Study Desk & Bookshelf", "Wardrobe", facs.includes("ac") ? "Split AC" : "Wi-Fi Ready"];
  }
  return ["Wall-Mounted Split AC", "Executive Study Desk & Lamp", "Modern Wardrobe", Number(item.rating || 0) >= 4.8 ? "Lounge & Balcony View" : "Attached Bath"];
}

function renderHousingList(listings, selectedFacilities = []) {
  const list = document.getElementById("housing-results-list");
  const countEl = document.getElementById("housing-results-count");
  if (countEl) {
    countEl.textContent = `${listings.length} matching listing${listings.length === 1 ? "" : "s"}`;
  }
  if (!list) return;

  if (!listings.length) {
    list.innerHTML = `
      <div class="empty-state">
        <i data-lucide="building-2" style="width:36px;height:36px;"></i>
        <h3>No listings match this filter</h3>
        <p class="muted">Try changing budget mode to "Up to Budget" or adjusting facilities.</p>
      </div>`;
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  const selectedSet = new Set(selectedFacilities.map((f) => f.toLowerCase()));

  list.innerHTML = listings
    .map((item) => {
      const saved = state.savedIds.has(item.id);
      const aiStars = Number(item.aiStarRating ?? item.rating ?? 4.2).toFixed(1);
      const matchedSet = new Set((item.matchedPriorityFacilities || []).map((f) => f.toLowerCase()));
      const photoUrl = getHousingPhotoUrl(item);
      const facs = (item.facilities || [])
        .map((f) => {
          const isMatch = matchedSet.has(f.toLowerCase()) || selectedSet.has(f.toLowerCase());
          return `<span class="chip ${isMatch ? "chip-match" : ""}">${escapeHtml(f)}</span>`;
        })
        .join("");

      return `
        <article class="card listing-card">
          <div class="housing-card-photo">
            <img src="${escapeHtml(photoUrl)}" alt="${escapeHtml(item.title)}" data-full-photo="${escapeHtml(photoUrl)}" data-full-title="${escapeHtml(item.title)}" title="Click to view full room image" loading="lazy" />
          </div>

          <div class="listing-body">
            <div class="housing-card-header-tags">
              <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                <span class="pill pill-type">${escapeHtml(item.type)}</span>
                <span class="pill pill-best">${escapeHtml(item.matchBadge || "Best Match")} · ${aiStars}/5.0 (${item.aiScore ?? "-"}%)</span>
              </div>
              <button class="save-heart-btn ${saved ? "saved" : ""}" data-save-id="${item.id}" type="button" title="Save listing" style="background:var(--surface-alt);color:${saved ? "#b45309" : "var(--text-muted)"};border:1px solid var(--border);">
                <i data-lucide="bookmark"></i>
              </button>
            </div>

            <div class="listing-title-row">
              <h3>${escapeHtml(item.title)}</h3>
              <span class="listing-price">${formatInr(item.rent)}/mo</span>
            </div>

            <div class="ai-star-row">
              <span class="ai-stars-glyphs" style="display:inline-flex;align-items:center;gap:2px;" title="Priority Rating out of 5.0">${renderStarsVisual(aiStars)}</span>
              <strong>${aiStars} / 5.0 Priority Rating</strong>
              <span class="muted-sm">(${item.rating || 4.3}/5.0 Base Score · ${item.aiScore ?? 85}% Match)</span>
            </div>

            <div class="ai-reason-box">
              <div><strong>In-Room Setup:</strong> ${escapeHtml(getRoomFeaturesList(item).join(" · "))}</div>
              <div class="muted-sm" style="margin-top:4px;">${escapeHtml(item.aiReason || "")}</div>
            </div>

            <div class="listing-meta-chips">
              <span class="chip">${item.distanceFromAngadiKm ?? item.distanceKm ?? "-"} km from Angadi College</span>
              <span class="chip">${item.floors || 2} Floors · ${item.bedsAvailable || 1} Beds</span>
              ${facs}
            </div>

            <p class="muted-sm">Owner: <strong>${escapeHtml(item.ownerName)}</strong> · <a href="tel:${escapeHtml(item.ownerPhone)}">${escapeHtml(item.ownerPhone)}</a> · ${escapeHtml(item.address)}</p>

            <div class="listing-actions">
              <button class="btn btn-sm btn-indigo" data-route-housing="${item.id}" type="button">
                <i data-lucide="navigation"></i><span>Route &amp; Distance</span>
              </button>
              <button class="btn btn-sm btn-teal" data-book-housing="${item.id}" type="button">
                <i data-lucide="calendar-check"></i><span>Book Now</span>
              </button>
            </div>
          </div>
        </article>`;
    })
    .join("");

  if (window.lucide) window.lucide.createIcons();
}

// ==================== BOOKING & RAZORPAY CHECKOUT ====================
function openRazorpayDemoCheckout({ merchant, description, amountInr, orderId, contact, onSuccess }) {
  const modal = document.getElementById("razorpay-demo-modal");
  if (!modal) return;

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  setTxt("rzp-demo-merchant", merchant || "3Dulpin Payments");
  setTxt("rzp-demo-desc", description || "Razorpay Demo Gateway");
  setTxt("rzp-demo-amount", formatInr(amountInr || 0));
  setTxt("rzp-demo-order-id", orderId || `order_demo_${Date.now()}`);
  setTxt("rzp-demo-contact", contact || state.profile?.phone || state.profile?.email || "Demo User");

  let activeMethod = "UPI";
  modal.querySelectorAll(".rzp-method-tab").forEach((tab) => {
    const isActive = tab.dataset.rzpMethod === activeMethod;
    tab.classList.toggle("active", isActive);
    tab.onclick = () => {
      activeMethod = tab.dataset.rzpMethod;
      modal.querySelectorAll(".rzp-method-tab").forEach((t) => t.classList.toggle("active", t === tab));
      ["UPI", "Card", "NetBanking"].forEach((m) => {
        document.getElementById(`rzp-pane-${m}`)?.classList.toggle("hidden", m !== activeMethod);
      });
    };
  });
  ["UPI", "Card", "NetBanking"].forEach((m) => {
    document.getElementById(`rzp-pane-${m}`)?.classList.toggle("hidden", m !== "UPI");
  });

  const payBtn = document.getElementById("rzp-demo-pay-btn");
  if (payBtn) {
    payBtn.disabled = false;
    payBtn.innerHTML = `<i data-lucide="shield-check"></i><span>Pay ${escapeHtml(formatInr(amountInr || 0))} (Razorpay Demo)</span>`;
    payBtn.onclick = async () => {
      payBtn.disabled = true;
      payBtn.innerHTML = `<span>Authorizing via ${escapeHtml(activeMethod)}...</span>`;
      const hex = Math.random().toString(16).slice(2, 12).padEnd(10, "0");
      const paymentResponse = {
        razorpay_order_id: orderId || `order_demo_${hex}`,
        razorpay_payment_id: `pay_demo_${hex}`,
        razorpay_signature: `sig_demo_${hex}`,
        paymentMethodLabel: `Razorpay Demo (${activeMethod})`,
      };
      try {
        await onSuccess(paymentResponse);
        modal.classList.add("hidden");
      } catch (err) {
        showToast(err.message || "Payment authorization failed.", "error");
        payBtn.disabled = false;
        payBtn.innerHTML = `<i data-lucide="shield-check"></i><span>Pay ${escapeHtml(formatInr(amountInr || 0))} (Razorpay Demo)</span>`;
      }
    };
  }

  modal.classList.remove("hidden");
  if (window.lucide) window.lucide.createIcons();
}

function openBookingModal(item) {
  state.activeBookingItem = item;
  document.getElementById("book-acc-id").value = item.id;
  document.getElementById("book-phone").value = state.profile?.phone || "";
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  document.getElementById("book-move-in").value = tomorrow;
  document.getElementById("book-months").value = "1";

  document.getElementById("booking-summary-box").innerHTML = `
    <strong>${escapeHtml(item.title)}</strong> (${escapeHtml(item.type)})<br/>
    Address: ${escapeHtml(item.address)}, ${escapeHtml(item.city)}<br/>
    Monthly Rent: <strong>${formatInr(item.rent)}</strong> · Broker Fee: <strong>Rs 0</strong> · Offline Deposit: <strong>Rs 0</strong>
  `;
  updateBookingTotal();
  document.getElementById("booking-modal").classList.remove("hidden");
}

function updateBookingTotal() {
  if (!state.activeBookingItem) return;
  const months = Number(document.getElementById("book-months").value || 1);
  const total = Number(state.activeBookingItem.rent || 0) * months;
  document.getElementById("book-total-amount").textContent = formatInr(total);
}

async function loadBookingsAndPayments() {
  const data = await apiRequest("/api/bookings");
  state.bookings = data.bookings || [];
  state.payments = data.payments || [];

  const bList = document.getElementById("bookings-list");
  if (!state.bookings.length) {
    bList.innerHTML = `
      <div class="empty-state">
        <i data-lucide="calendar-check" style="width:36px;height:36px;"></i>
        <h3>No bookings yet</h3>
        <p class="muted">Find a priority-ranked Room, PG, or Hostel and book securely via Razorpay.</p>
        <button class="btn btn-teal" style="margin-top:14px;" id="empty-find-pg-btn" type="button">Find PG / Hostel</button>
      </div>`;
    document.getElementById("empty-find-pg-btn")?.addEventListener("click", () => switchView("find-housing"));
  } else {
    bList.innerHTML = state.bookings
      .map(
        (b) => `
        <article class="card">
          <div class="card-header">
            <div>
              <span class="pill pill-verified">${escapeHtml(b.status)}</span>
              <h3 style="margin-top:8px;">${escapeHtml(b.accommodationTitle)}</h3>
            </div>
            <span class="listing-price">${formatInr(b.amount)}</span>
          </div>
          <p class="muted-sm">${escapeHtml(b.accommodationAddress)}</p>
          <div class="listing-meta-chips" style="margin:12px 0;">
            <span class="chip">Move-in: ${escapeHtml(b.moveInDate)}</span>
            <span class="chip">Duration: ${b.months} mo</span>
            <span class="chip">Role: ${escapeHtml(b.viewerRole || "student")}</span>
            <span class="chip">Offline Deposit: Rs 0</span>
          </div>
          <p class="muted-sm">Owner: ${escapeHtml(b.ownerName)} (${escapeHtml(b.ownerPhone)})<br/>Student: ${escapeHtml(b.studentName)}</p>
          <div style="margin-top:14px;">
            <button class="btn btn-sm btn-teal btn-full" data-download-receipt="${b.id}" type="button">
              <i data-lucide="download"></i><span>Download Receipt (PDF)</span>
            </button>
          </div>
        </article>`
      )
      .join("");
  }

  const pWrap = document.getElementById("payments-table-wrap");
  if (!state.payments.length) {
    pWrap.innerHTML = `<div class="empty-state-sm">No Razorpay transactions yet.</div>`;
  } else {
    pWrap.innerHTML = `
      <table>
        <thead>
          <tr>
            <th>Date</th>
            <th>Property</th>
            <th>Payment ID</th>
            <th>Amount</th>
            <th>Status</th>
            <th>Receipt</th>
          </tr>
        </thead>
        <tbody>
          ${state.payments
            .map(
              (p) => `
              <tr>
                <td>${formatDate(p.createdAt)}</td>
                <td>${escapeHtml(p.accommodationTitle)}</td>
                <td><code>${escapeHtml(p.razorpayPaymentId)}</code></td>
                <td><strong>${formatInr(p.amount)}</strong></td>
                <td><span class="pill pill-verified">${escapeHtml(p.status)}</span></td>
                <td><button class="btn btn-xs btn-teal" data-download-receipt="${p.bookingId}" type="button">Download Receipt</button></td>
              </tr>`
            )
            .join("")}
        </tbody>
      </table>`;
  }

  if (window.lucide) window.lucide.createIcons();
}

// ==================== NOTIFICATIONS ====================
async function loadNotifications() {
  const data = await apiRequest("/api/notifications");
  const list = document.getElementById("notif-list");
  const items = data.notifications || [];
  if (!items.length) {
    list.innerHTML = `<div class="empty-mini">No notifications yet.</div>`;
    return;
  }
  list.innerHTML = items
    .map(
      (n) => `
      <div class="notif-item ${n.read ? "" : "unread"}">
        <strong>${escapeHtml(n.title)}</strong>
        <p class="muted-sm">${escapeHtml(n.message)}</p>
      </div>`
    )
    .join("");
}

// ==================== EVENT WIRING ====================
function onReady(fn) {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", fn);
  } else {
    fn();
  }
}

onReady(async () => {
  if (window.lucide) window.lucide.createIcons();

  const initRes = await initSupabaseClient();
  state.publicConfig = initRes.config;

  if (!initRes.ready) {
    navigateTo("/");
    return;
  }

  let bootedUserId = null;
  let bootInFlight = false;
  subscribeAuthState(async (user) => {
    if (!user) {
      bootedUserId = null;
      navigateTo("/");
      return;
    }
    const uid = user.id || user.uid || user.email;
    if (bootInFlight || bootedUserId === uid) return;
    bootInFlight = true;
    // Kick off both requests immediately in parallel, but unlock the dashboard shell right away
    // once session is verified instead of trapping users on "Verifying your 3Dulpin session..."
    const profileReq = loadProfile();
    const summaryReq = loadDashboardSummary();
    try {
      await profileReq;
      bootedUserId = uid;
      document.getElementById("auth-gate").classList.add("hidden");
      document.getElementById("app-shell").classList.remove("hidden");
      summaryReq.catch((err) => {
        showToast(err.message || "Could not load dashboard summary.", "error");
      });
    } catch (err) {
      // Only api-client.js redirects on real HTTP 401; never trap user on spinner forever
      document.getElementById("auth-gate").classList.add("hidden");
      document.getElementById("app-shell").classList.remove("hidden");
      showToast(err.message || "Could not load dashboard.", "error");
      summaryReq.catch(() => {});
    } finally {
      bootInFlight = false;
    }
  });

  // Topbar Nav, Sidebar & Mobile Drawer
  document.querySelectorAll(".nav-item[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });
  document.querySelectorAll("[data-goto]").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.goto));
  });
  document.getElementById("topbar-profile-btn")?.addEventListener("click", () => switchView("profile"));

  const openDrawer = () => {
    document.getElementById("sidebar")?.classList.add("open");
    document.getElementById("sidebar-backdrop")?.classList.remove("hidden");
    document.getElementById("open-sidebar-btn")?.setAttribute("aria-expanded", "true");
  };
  const closeDrawer = () => {
    document.getElementById("sidebar")?.classList.remove("open");
    document.getElementById("sidebar-backdrop")?.classList.add("hidden");
    document.getElementById("open-sidebar-btn")?.setAttribute("aria-expanded", "false");
  };
  document.getElementById("open-sidebar-btn")?.addEventListener("click", () => {
    const isOpen = document.getElementById("sidebar")?.classList.contains("open");
    if (isOpen) closeDrawer();
    else openDrawer();
  });
  document.getElementById("close-sidebar-btn")?.addEventListener("click", closeDrawer);
  document.getElementById("sidebar-backdrop")?.addEventListener("click", closeDrawer);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeDrawer();
  });

  // Logout (Topbar & Drawer) — clear in-memory user state cleanly before switching accounts
  document.querySelectorAll(".js-logout-trigger, #logout-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.profile = null;
      state.savedIds = new Set();
      state.bookings = [];
      state.payments = [];
      state.lands = [];
      state.saleListings = [];
      await logoutUser();
      navigateTo("/");
    });
  });

  // Notifications
  document.getElementById("notif-btn")?.addEventListener("click", async () => {
    const dd = document.getElementById("notif-dropdown");
    dd.classList.toggle("hidden");
    if (!dd.classList.contains("hidden")) {
      await loadNotifications();
    }
  });
  document.getElementById("notif-read-all")?.addEventListener("click", async () => {
    await apiRequest("/api/notifications/read-all", { method: "POST" });
    document.getElementById("notif-badge").classList.add("hidden");
    await loadNotifications();
  });

  // Global search
  document.getElementById("global-search-input")?.addEventListener("keydown", async (e) => {
    if (e.key !== "Enter") return;
    const term = e.target.value.trim();
    if (!term) return;
    if (/^KA\d+/i.test(term)) {
      document.getElementById("ulpin-lookup-input").value = term.toUpperCase();
      switchView("land-records");
      await lookupUlpin(term.toUpperCase());
      return;
    }
    const hq = document.getElementById("housing-q");
    if (hq) hq.value = term;
    switchView("find-housing");
    await searchHousing(true);
  });

  // Overview Buttons
  document.getElementById("refresh-overview-btn")?.addEventListener("click", loadDashboardSummary);
  document.getElementById("preview-angadi-btn")?.addEventListener("click", () => {
    window.open3DBuildingViewer?.({
      isAngadiDemo: true,
      title: "Angadi College 3D Campus Demo",
      address: "Savagaon Road",
      city: "Belagavi 590009",
      floors: 4,
      facilities: ["WiFi", "Security", "Parking", "Water"],
    });
  });

  // ULPIN Vault Panel Toggle, Sample ULPIN Selector & Lookup
  document.getElementById("toggle-add-ulpin-btn")?.addEventListener("click", () => {
    document.getElementById("add-ulpin-panel")?.classList.toggle("hidden");
  });
  document.getElementById("close-add-ulpin-btn")?.addEventListener("click", () => {
    document.getElementById("add-ulpin-panel")?.classList.add("hidden");
  });
  document.getElementById("sample-ulpin-select")?.addEventListener("change", async (e) => {
    const pin = e.target.value;
    if (!pin) return;
    const inp = document.getElementById("ulpin-lookup-input");
    if (inp) inp.value = pin;
    await lookupUlpin(pin);
  });
  document.getElementById("ulpin-lookup-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    await lookupUlpin(document.getElementById("ulpin-lookup-input").value);
  });
  document.querySelectorAll("[data-sample-ulpin]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const pin = btn.dataset.sampleUlpin;
      document.getElementById("ulpin-lookup-input").value = pin;
      await lookupUlpin(pin);
    });
  });

  // Student Budget Drag Slider, Preset Chips & Locality Quick Filters
  const budgetSlider = document.getElementById("housing-budget-slider");
  const budgetInput = document.getElementById("housing-budget");
  const budgetModeSel = document.getElementById("housing-budget-mode");

  async function applyBudgetSelection(val) {
    document.querySelectorAll("[data-budget-preset]").forEach((b) => {
      b.classList.toggle("active", b.dataset.budgetPreset === String(val));
    });
    if (budgetInput) budgetInput.value = val;
    if (budgetSlider && val) budgetSlider.value = val;
    await searchHousing(false);
  }

  budgetSlider?.addEventListener("input", () => {
    const val = budgetSlider.value;
    const disp = document.getElementById("budget-slider-display");
    if (disp) disp.textContent = `Rs ${Number(val).toLocaleString("en-IN")}`;
    if (budgetInput) budgetInput.value = val;
  });
  budgetSlider?.addEventListener("change", async () => {
    await applyBudgetSelection(budgetSlider.value);
  });

  budgetModeSel?.addEventListener("change", () => searchHousing(false));

  document.querySelectorAll("[data-budget-preset]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await applyBudgetSelection(btn.dataset.budgetPreset);
    });
  });

  document.querySelectorAll("[data-locality-filter]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      document.querySelectorAll("[data-locality-filter]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const loc = btn.dataset.localityFilter;
      document.getElementById("housing-q").value = loc;
      await searchHousing(false);
    });
  });

  // Land Vault Filters & Separate Marketplace Tabs
  document.getElementById("land-filter-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    loadLands();
  });
  document.getElementById("land-filter-scope")?.addEventListener("change", () => {
    loadLands();
  });
  document.getElementById("land-filter-reset")?.addEventListener("click", () => {
    document.getElementById("land-filter-form")?.reset();
    loadLands();
  });

  document.getElementById("sale-filter-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    loadSaleListings();
  });
  document.getElementById("sale-filter-reset")?.addEventListener("click", () => {
    document.getElementById("sale-filter-form")?.reset();
    loadSaleListings();
  });

  document.querySelectorAll("[data-land-tab]").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll("[data-land-tab]").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      const activeTab = tab.dataset.landTab;
      document.getElementById("land-tab-browse")?.classList.toggle("hidden", activeTab !== "browse");
      document.getElementById("land-tab-post")?.classList.toggle("hidden", activeTab !== "post");
      document.getElementById("land-tab-mine")?.classList.toggle("hidden", activeTab !== "mine");
      if (activeTab === "browse") loadSaleListings();
      if (activeTab === "mine") loadMyLandsAndInquiries();
    });
  });

  // Land Pin Picker & Geocode
  document.getElementById("land-pick-pin-btn")?.addEventListener("click", () => {
    window.openMapPinPicker?.(
      state.publicConfig?.mapboxToken || "",
      document.getElementById("land-lat").value,
      document.getElementById("land-lng").value,
      (lat, lng) => {
        document.getElementById("land-lat").value = lat;
        document.getElementById("land-lng").value = lng;
      }
    );
  });
  document.getElementById("land-geocode-btn")?.addEventListener("click", async () => {
    const query = `${document.getElementById("land-address").value} ${document.getElementById("land-city").value} ${document.getElementById("land-pin").value}`;
    const geo = await window.geocodePlace?.(query, state.publicConfig?.mapboxToken || "");
    if (!geo) return showToast("Could not locate address. Try Pin Picker.", "error");
    document.getElementById("land-lat").value = geo.lat.toFixed(6);
    document.getElementById("land-lng").value = geo.lng.toFixed(6);
    showToast("Coordinates located!", "success");
  });

  // Create Digital ULPIN Land Vault Record (Private Digital Storage, No Selling Price)
  document.getElementById("create-land-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("land-submit-btn");
    btn.disabled = true;
    try {
      showToast("Uploading files & saving ULPIN digital land record...");
      const photoFiles = document.getElementById("land-photos")?.files || [];
      const docFiles = document.getElementById("land-docs")?.files || [];
      const [photos, documents] = await Promise.all([
        uploadFilesToStorage(photoFiles, "land_photos"),
        uploadFilesToStorage(docFiles, "land_docs"),
      ]);

      const created = await apiRequest("/api/lands", {
        method: "POST",
        body: JSON.stringify({
          title: document.getElementById("land-title").value,
          propertyType: document.getElementById("land-type").value,
          ulpin: document.getElementById("land-ulpin")?.value || "",
          surveyNumber: document.getElementById("land-survey")?.value || "",
          area: document.getElementById("land-area").value,
          areaUnit: document.getElementById("land-area-unit").value,
          floors: document.getElementById("land-floors")?.value || 1,
          previousOwner: document.getElementById("land-prev-owner")?.value || "",
          address: document.getElementById("land-address")?.value || "",
          city: document.getElementById("land-city").value,
          pinCode: document.getElementById("land-pin").value,
          lat: document.getElementById("land-lat")?.value || 15.8145,
          lng: document.getElementById("land-lng")?.value || 74.4885,
          contactName: document.getElementById("land-contact-name").value,
          contactPhone: document.getElementById("land-contact-phone").value,
          description: document.getElementById("land-description")?.value || "",
          photos,
          documents,
        }),
      });

      e.target.reset();
      document.getElementById("add-ulpin-panel")?.classList.add("hidden");
      const savedUlpin = created.land?.ulpin || "Generated";
      showToast(`Digital Certificate saved to your vault! ULPIN: ${savedUlpin}`, "success");
      await loadDashboardSummary();
      await lookupUlpin(savedUlpin);
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      btn.disabled = false;
    }
  });

  // Publish Separate Property Sale Listing (NO ULPIN)
  document.getElementById("create-sale-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("sale-submit-btn");
    btn.disabled = true;
    try {
      showToast("Publishing property to direct marketplace...");
      const photoFiles = document.getElementById("sale-photos")?.files || [];
      const photos = await uploadFilesToStorage(photoFiles, "sale_photos");

      await apiRequest("/api/listings", {
        method: "POST",
        body: JSON.stringify({
          title: document.getElementById("sale-title").value,
          propertyType: document.getElementById("sale-type").value,
          askingPrice: document.getElementById("sale-price").value,
          area: document.getElementById("sale-area").value,
          areaUnit: document.getElementById("sale-area-unit").value,
          floors: document.getElementById("sale-floors")?.value || 2,
          city: document.getElementById("sale-city").value,
          address: document.getElementById("sale-address").value,
          pinCode: document.getElementById("sale-pin").value,
          sellerName: document.getElementById("sale-contact-name").value,
          sellerPhone: document.getElementById("sale-contact-phone").value,
          description: document.getElementById("sale-description")?.value || "",
          photos,
        }),
      });

      e.target.reset();
      showToast("Property published to marketplace!", "success");
      await loadDashboardSummary();
      await loadSaleListings();
      document.querySelector('[data-land-tab="browse"]')?.click();
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      btn.disabled = false;
    }
  });

  // Buy Property Form Submit (supports Razorpay Demo & Direct Escrow)
  document.getElementById("buy-property-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const modal = document.getElementById("buy-property-modal");
    const listingId = document.getElementById("buy-listing-id").value;
    const purchaseType = document.getElementById("buy-purchase-type")?.value || "Full Purchase (Escrow Demo)";
    const paymentMethod = document.getElementById("buy-payment-method")?.value || "Razorpay Demo (UPI / Card / NetBanking)";
    const buyerPhone = document.getElementById("buy-buyer-phone")?.value || "";
    const fullPrice = Number(modal?.dataset.priceVal || 0);
    const payAmount = purchaseType.toLowerCase().includes("token") ? Math.round(fullPrice * 0.1) : fullPrice;

    const completeBuy = async (rzpPayload = {}) => {
      const res = await apiRequest(`/api/listings/${listingId}/buy`, {
        method: "POST",
        body: JSON.stringify({
          purchaseType,
          paymentMethod: rzpPayload.paymentMethodLabel || paymentMethod,
          buyerPhone,
          razorpayOrderId: rzpPayload.razorpay_order_id || "",
          razorpayPaymentId: rzpPayload.razorpay_payment_id || "",
        }),
      });
      modal?.classList.add("hidden");
      showToast(`Success! Reference ${res.purchase?.receiptNumber || "Confirmed"}: Property ${res.purchase?.status || "Purchased"}!`, "success");
      await loadDashboardSummary();
      await loadSaleListings();
      await loadMyLandsAndInquiries();
    };

    if (paymentMethod.toLowerCase().includes("razorpay")) {
      const orderId = `order_demo_${Math.random().toString(16).slice(2, 12)}`;
      openRazorpayDemoCheckout({
        merchant: "3Dulpin Property Escrow",
        description: `${modal?.dataset.title || "Property"} (${purchaseType})`,
        amountInr: payAmount,
        orderId,
        contact: buyerPhone,
        onSuccess: completeBuy,
      });
      return;
    }

    const btn = document.getElementById("buy-confirm-btn");
    if (btn) btn.disabled = true;
    try {
      await completeBuy();
    } catch (err) {
      showToast(err.message || "Could not complete purchase.", "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  // Direct Seller Inquiry Form (Separate Marketplace)
  document.getElementById("contact-seller-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const listingId = document.getElementById("inq-land-id").value;
    try {
      await apiRequest(`/api/listings/${listingId}/inquire`, {
        method: "POST",
        body: JSON.stringify({
          buyerPhone: document.getElementById("inq-phone").value,
          message: document.getElementById("inq-message").value,
        }),
      });
      document.getElementById("contact-seller-modal").classList.add("hidden");
      e.target.reset();
      showToast("Direct inquiry sent to property owner!", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // Housing Owner Form Toggle & Submit
  document.getElementById("toggle-add-housing-btn")?.addEventListener("click", () => {
    document.getElementById("add-housing-panel").classList.toggle("hidden");
  });
  document.getElementById("close-add-housing-btn")?.addEventListener("click", () => {
    document.getElementById("add-housing-panel").classList.add("hidden");
  });
  document.getElementById("acc-pick-pin-btn")?.addEventListener("click", () => {
    window.openMapPinPicker?.(
      state.publicConfig?.mapboxToken || "",
      document.getElementById("acc-lat").value,
      document.getElementById("acc-lng").value,
      (lat, lng) => {
        document.getElementById("acc-lat").value = lat;
        document.getElementById("acc-lng").value = lng;
      }
    );
  });
  document.getElementById("acc-geocode-btn")?.addEventListener("click", async () => {
    const query = `${document.getElementById("acc-address").value} ${document.getElementById("acc-city").value} ${document.getElementById("acc-pin").value}`;
    const geo = await window.geocodePlace?.(query, state.publicConfig?.mapboxToken || "");
    if (!geo) return showToast("Could not locate address. Try Pin Picker.", "error");
    document.getElementById("acc-lat").value = geo.lat.toFixed(6);
    document.getElementById("acc-lng").value = geo.lng.toFixed(6);
    showToast("Coordinates located!", "success");
  });

  document.getElementById("create-housing-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("acc-submit-btn");
    btn.disabled = true;
    try {
      showToast("Uploading photos to Supabase Storage...");
      const photos = await uploadFilesToStorage(
        document.getElementById("acc-photos").files,
        "housing_photos"
      );
      const facilities = Array.from(
        document.querySelectorAll("#acc-facilities-checks input:checked")
      ).map((cb) => cb.value);

      await apiRequest("/api/housing", {
        method: "POST",
        body: JSON.stringify({
          title: document.getElementById("acc-title").value,
          type: document.getElementById("acc-type").value,
          rent: document.getElementById("acc-rent").value,
          floors: document.getElementById("acc-floors").value,
          bedsAvailable: document.getElementById("acc-beds").value,
          rating: document.getElementById("acc-rating").value,
          facilities,
          address: document.getElementById("acc-address").value,
          city: document.getElementById("acc-city").value,
          pinCode: document.getElementById("acc-pin").value,
          lat: document.getElementById("acc-lat").value,
          lng: document.getElementById("acc-lng").value,
          ownerName: document.getElementById("acc-owner-name").value,
          ownerPhone: document.getElementById("acc-owner-phone").value,
          description: document.getElementById("acc-description").value,
          photos,
        }),
      });

      e.target.reset();
      document.getElementById("add-housing-panel").classList.add("hidden");
      showToast("Room / PG / Hostel listing published!", "success");
      await loadDashboardSummary();
      await searchHousing(false);
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      btn.disabled = false;
    }
  });

  // Housing AI Search
  document.getElementById("housing-radius")?.addEventListener("input", (e) => {
    document.getElementById("housing-radius-val").textContent = e.target.value;
    if (state.userCoords && state.housingMap) {
      state.housingMap.setRadiusFilter(
        state.userCoords.lng,
        state.userCoords.lat,
        Number(e.target.value)
      );
    }
  });

  document.getElementById("housing-gps-btn")?.addEventListener("click", () => {
    if (!navigator.geolocation) return showToast("Geolocation not supported.", "error");
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        state.userCoords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        ensureHousingMap();
        state.housingMap?.setRadiusFilter(
          state.userCoords.lng,
          state.userCoords.lat,
          Number(document.getElementById("housing-radius").value)
        );
        state.housingMap?.flyTo(state.userCoords.lng, state.userCoords.lat, 14);
        await searchHousing(false);
        showToast("Showing nearby matched rooms!", "success");
      },
      () => showToast("Location permission denied.", "error")
    );
  });

  document.getElementById("housing-search-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    await searchHousing(true);
  });
  document.getElementById("housing-priority-mode")?.addEventListener("change", () => searchHousing(false));
  document.getElementById("housing-type")?.addEventListener("change", () => searchHousing(false));
  document.querySelectorAll("#search-priority-facilities input").forEach((cb) => {
    cb.addEventListener("change", () => searchHousing(false));
  });

  // Full 3D Map Controls
  document.getElementById("map-fly-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const inputEl = document.getElementById("map-location-input");
    const btn = e.currentTarget?.querySelector('button[type="submit"]');
    const labelSpan = btn?.querySelector("span");
    const q = (inputEl?.value || "").trim();
    if (!q) {
      showToast("Please enter a city, area, ULPIN, or PIN code.", "error");
      inputEl?.focus();
      return;
    }

    if (btn) btn.disabled = true;
    if (labelSpan) labelSpan.textContent = "Flying...";
    try {
      const allItems = [...(state.lands || []), ...(state.saleListings || []), ...(state.housing || [])];
      const geo = await window.geocodePlace?.(q, state.publicConfig?.mapboxToken || "", allItems);
      if (!geo) {
        showToast("Location or PIN code not found. Try e.g. 590009, Belagavi, Bengaluru.", "error");
        return;
      }
      ensureMainMap();
      const targetZoom = geo.zoom || 15.5;
      const flew = state.mainMap?.flyTo(geo.lng, geo.lat, targetZoom, geo.label || q);
      if (!flew) {
        showToast("3D Map is still loading. Please try again in a moment.", "error");
        return;
      }
      const shortName = String(geo.label || q).split(",")[0].trim();
      showToast(`Flying to ${shortName} in 3D...`, "success");
    } catch (_) {
      showToast("Unable to locate that place right now. Please try again.", "error");
    } finally {
      if (btn) btn.disabled = false;
      if (labelSpan) labelSpan.textContent = "Fly in 3D";
    }
  });

  document.getElementById("map-detect-gps-btn")?.addEventListener("click", () => {
    if (!navigator.geolocation) return showToast("Geolocation unavailable.", "error");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        state.userCoords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        ensureMainMap();
        const r = Number(document.getElementById("map-radius-slider").value);
        state.mainMap?.setRadiusFilter(state.userCoords.lng, state.userCoords.lat, r);
        state.mainMap?.flyTo(state.userCoords.lng, state.userCoords.lat, 14.2);
        showToast(`Filtered within ${r} km of your location.`, "success");
      },
      () => showToast("Unable to access GPS location.", "error")
    );
  });

  document.getElementById("map-radius-slider")?.addEventListener("input", (e) => {
    const r = Number(e.target.value);
    document.getElementById("map-radius-val").textContent = r;
    if (state.userCoords && state.mainMap) {
      state.mainMap.setRadiusFilter(state.userCoords.lng, state.userCoords.lat, r);
    }
  });

  document.getElementById("fly-angadi-demo-btn")?.addEventListener("click", () => {
    ensureMainMap();
    state.mainMap?.flyToAngadiDemo();
  });

  document.getElementById("open-angadi-3d-viewer-btn")?.addEventListener("click", () => {
    window.open3DBuildingViewer?.({
      isAngadiDemo: true,
      title: "Angadi College 3D Campus Demo",
      address: "Savagaon Road",
      city: "Belagavi 590009",
      floors: 4,
      facilities: ["WiFi", "Security", "Parking", "Water"],
    });
  });

  // Booking & Razorpay Payment
  document.getElementById("book-months")?.addEventListener("change", updateBookingTotal);
  document.getElementById("booking-checkout-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const accId = document.getElementById("book-acc-id").value;
    const moveInDate = document.getElementById("book-move-in").value;
    const months = Number(document.getElementById("book-months").value || 1);
    const phone = document.getElementById("book-phone").value.trim();

    try {
      const orderRes = await apiRequest("/api/payments/create-order", {
        method: "POST",
        body: JSON.stringify({ accommodationId: accId, moveInDate, months }),
      });

      const verifyAndCompleteBooking = async (response) => {
        await apiRequest("/api/payments/verify", {
          method: "POST",
          body: JSON.stringify({
            ...response,
            accommodationId: accId,
            moveInDate,
            months,
            studentName: state.profile?.name || "Student",
            studentPhone: phone,
          }),
        });
        document.getElementById("booking-modal").classList.add("hidden");
        showToast("Booking confirmed & receipt ready!", "success");
        await loadDashboardSummary();
        switchView("bookings");
      };

      if (orderRes.demoMode || typeof Razorpay === "undefined") {
        openRazorpayDemoCheckout({
          merchant: "3Dulpin Student Housing",
          description: `${orderRes.summary.accommodationTitle} (${months} mo · Zero Offline Deposit)`,
          amountInr: orderRes.summary.amount,
          orderId: orderRes.order.id,
          contact: phone,
          onSuccess: verifyAndCompleteBooking,
        });
        return;
      }

      const rzp = new Razorpay({
        key: orderRes.razorpayKeyId,
        amount: orderRes.order.amount,
        currency: orderRes.order.currency,
        name: "3Dulpin Student Housing",
        description: `${orderRes.summary.accommodationTitle} (${months} mo · Zero Offline Deposit)`,
        order_id: orderRes.order.id,
        prefill: {
          name: state.profile?.name || "",
          email: state.profile?.email || "",
          contact: phone,
        },
        theme: { color: "#14B8A6" },
        handler: async (response) => {
          try {
            await verifyAndCompleteBooking(response);
          } catch (verErr) {
            showToast(verErr.message, "error");
          }
        },
      });
      rzp.open();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // Profile Save
  document.getElementById("profile-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await apiRequest("/api/auth/profile", {
        method: "POST",
        body: JSON.stringify({
          name: document.getElementById("prof-name").value,
          role: document.getElementById("prof-role").value,
          phone: document.getElementById("prof-phone").value,
          city: document.getElementById("prof-city").value,
          pinCode: document.getElementById("prof-pin").value,
        }),
      });
      await loadProfile();
      showToast("Profile updated!", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // Generic Modal Close & Delegated Card Actions
  document.querySelectorAll(".modal-close").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById(btn.dataset.close)?.classList.add("hidden");
    });
  });

  document.body.addEventListener("click", async (e) => {
    const saveBtn = e.target.closest("[data-save-id]");
    if (saveBtn) {
      const id = saveBtn.dataset.saveId;
      const res = await apiRequest("/api/saved/toggle", {
        method: "POST",
        body: JSON.stringify({ itemId: id }),
      });
      state.savedIds = new Set(res.savedIds || []);
      saveBtn.classList.toggle("saved", res.saved);
      document.getElementById("stat-saved").textContent = state.savedIds.size;
      showToast(res.saved ? "Saved to bookmarks" : "Removed from bookmarks");
      return;
    }

    const land3dBtn = e.target.closest("[data-land-3d]");
    if (land3dBtn) {
      const land = findItemById(land3dBtn.getAttribute("data-land-3d"));
      if (land) window.open3DBuildingViewer?.(land);
      return;
    }

    const landDetailBtn = e.target.closest("[data-land-details]");
    if (landDetailBtn) {
      const land = findItemById(landDetailBtn.dataset.landDetails);
      if (land) openLandDetailModal(land);
      return;
    }

    const landContactBtn = e.target.closest("[data-land-contact]");
    if (landContactBtn) {
      const land = findItemById(landContactBtn.dataset.landContact);
      if (land) openContactSellerModal(land);
      return;
    }

    const landPdfBtn = e.target.closest("[data-land-pdf]");
    if (landPdfBtn) {
      const land = findItemById(landPdfBtn.dataset.landPdf);
      await handleLandPdfDownload(landPdfBtn.dataset.landPdf, land?.ulpin || land?.surveyNumber);
      return;
    }

    const sale3dBtn = e.target.closest("[data-sale-3d]");
    if (sale3dBtn) {
      const listing = findItemById(sale3dBtn.getAttribute("data-sale-3d"));
      if (listing) window.open3DBuildingViewer?.(listing);
      return;
    }

    const saleBuyBtn = e.target.closest("[data-sale-buy]");
    if (saleBuyBtn) {
      const listing = findItemById(saleBuyBtn.dataset.saleBuy);
      if (listing) openBuyPropertyModal(listing);
      return;
    }

    const saleContactBtn = e.target.closest("[data-sale-contact]");
    if (saleContactBtn) {
      const listing = findItemById(saleContactBtn.dataset.saleContact);
      if (listing) openContactSellerModal(listing);
      return;
    }

    const delSaleBtn = e.target.closest("[data-delete-sale]");
    if (delSaleBtn) {
      await apiRequest(`/api/listings/${delSaleBtn.dataset.deleteSale}`, { method: "DELETE" });
      showToast("Sale listing removed.");
      await loadDashboardSummary();
      await loadMyLandsAndInquiries();
      return;
    }

    const delLandBtn = e.target.closest("[data-delete-land]");
    if (delLandBtn) {
      await apiRequest(`/api/lands/${delLandBtn.dataset.deleteLand}`, { method: "DELETE" });
      showToast("Land record deleted.");
      await loadDashboardSummary();
      await loadMyLandsAndInquiries();
      return;
    }

    const routeBtn = e.target.closest("[data-route-housing]");
    if (routeBtn) {
      const item = findItemById(routeBtn.dataset.routeHousing);
      if (item) await selectHousingRoute(item, "inline");
      return;
    }

    const house3dBtn = e.target.closest("[data-housing-3d]");
    if (house3dBtn) {
      const item = findItemById(house3dBtn.getAttribute("data-housing-3d"));
      if (item) window.open3DBuildingViewer?.({ ...item, defaultInterior: true });
      return;
    }

    const bookBtn = e.target.closest("[data-book-housing]");
    if (bookBtn) {
      const item = findItemById(bookBtn.dataset.bookHousing);
      if (item) openBookingModal(item);
      return;
    }

    const fullPhotoEl = e.target.closest("[data-full-photo]");
    if (fullPhotoEl) {
      const modal = document.getElementById("photo-lightbox-modal");
      const img = document.getElementById("photo-lightbox-img");
      const titleEl = document.getElementById("photo-lightbox-title");
      if (modal && img) {
        img.src = fullPhotoEl.dataset.fullPhoto;
        if (titleEl) titleEl.textContent = fullPhotoEl.dataset.fullTitle || "Room / PG Interior Photo";
        modal.classList.remove("hidden");
      }
      return;
    }

    const receiptBtn = e.target.closest("[data-download-receipt]");
    if (receiptBtn) {
      try {
        const bookingId = receiptBtn.dataset.downloadReceipt;
        showToast("Generating PDF receipt...");
        await downloadAuthenticatedPdf(
          `/api/bookings/${bookingId}/receipt`,
          `3Dulpin_Receipt_${bookingId}.pdf`
        );
        showToast("Receipt PDF downloaded!", "success");
      } catch (err) {
        showToast(err.message, "error");
      }
    }
  });
});
