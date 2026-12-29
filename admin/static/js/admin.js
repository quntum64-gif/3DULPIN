/* ============================================================================
   3DULPIN Admin Governance Console SPA Controller
   Strictly driven by live /api/admin/* database endpoints (no hardcoded counts).
   ============================================================================ */
(function () {
  "use strict";

  const state = {
    section: "overview",
    range: "30d",
    stats: null,
    charts: null,
    growth: [],
    pendingQueue: [],
    recentActivity: [],
    users: [],
    lands: [],
    properties: [],
    rentals: [],
    receipts: [],
    certificates: [],
    complaints: [],
    logs: [],
  };

  function esc(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatInr(n) {
    return `Rs ${Math.round(Number(n || 0)).toLocaleString("en-IN")}`;
  }

  function formatNum(n) {
    return Number(n || 0).toLocaleString("en-IN");
  }

  function formatTime(iso) {
    if (!iso) return "-";
    return String(iso).replace("T", " ").slice(0, 19);
  }

  function relativeTime(iso) {
    if (!iso) return "-";
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return String(iso).slice(0, 10);
    const diffSec = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 1000));
    if (diffSec < 60) return "Just now";
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d ago`;
    return dt.toLocaleDateString("en-IN", { month: "short", day: "numeric" });
  }

  function toast(msg, type = "info") {
    const wrap = document.getElementById("admin-toast-wrap");
    if (!wrap) return;
    const el = document.createElement("div");
    el.className = `admin-toast ${type}`;
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => el.remove(), 3600);
  }

  async function adminApi(path, options = {}) {
    const token = sessionStorage.getItem("3dulpin_admin_token") || "";
    const headers = { ...(options.headers || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (options.body && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    const res = await fetch(path, {
      ...options,
      credentials: "same-origin",
      headers,
    });
    if (res.status === 401 || res.status === 403) {
      const errData = await res.json().catch(() => ({}));
      if (res.status === 401) {
        sessionStorage.removeItem("3dulpin_admin_token");
        window.location.href = "/admin/login";
      }
      throw new Error(errData.error || "Authorization required.");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  function setText(id, v) {
    const el = document.getElementById(id);
    if (el) el.textContent = v;
  }

  function setBadge(id, count) {
    const el = document.getElementById(id);
    if (!el) return;
    const n = Number(count || 0);
    el.textContent = n;
    el.classList.toggle("hidden", n <= 0);
  }

  function renderBars(containerId, obj, colorHex = "#aa6d1b") {
    const wrap = document.getElementById(containerId);
    if (!wrap) return;
    const entries = Object.entries(obj || {});
    if (!entries.length) {
      wrap.innerHTML = `<div class="empty-state-box">No records in database yet.</div>`;
      return;
    }
    const maxVal = Math.max(1, ...entries.map(([, v]) => Number(v || 0)));
    wrap.innerHTML = entries
      .map(([label, val]) => {
        const num = Number(val || 0);
        const pct = Math.round((num / maxVal) * 100);
        return `
          <div class="bar-row">
            <div class="bar-meta"><span>${esc(label)}</span><span>${formatNum(num)}</span></div>
            <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:${colorHex};"></div></div>
          </div>`;
      })
      .join("");
  }

  /* ==================== SMOOTH SVG PLATFORM GROWTH CHART ==================== */
  function buildSmoothPath(pts) {
    if (!pts.length) return "";
    if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
    let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const cx = (p0.x + p1.x) / 2;
      d += ` C ${cx.toFixed(1)} ${p0.y.toFixed(1)}, ${cx.toFixed(1)} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
    }
    return d;
  }

  function renderGrowthChart(points) {
    const stage = document.getElementById("platform-growth-chart");
    if (!stage) return;
    const list = Array.isArray(points) && points.length ? points : [];
    if (!list.length) {
      stage.innerHTML = `<div class="empty-state-box">No timestamped records yet.</div>`;
      return;
    }

    const W = 560;
    const H = 195;
    const padL = 42;
    const padR = 16;
    const padT = 18;
    const padB = 30;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;

    const maxVal = Math.max(4, ...list.map((p) => Number(p.total || 0)));
    const stepY = Math.ceil(maxVal / 4);
    const yMax = stepY * 4;

    const coords =
      list.length === 1
        ? [
            { x: padL, y: padT + innerH - (Number(list[0].total || 0) / yMax) * innerH, raw: list[0] },
            { x: padL + innerW, y: padT + innerH - (Number(list[0].total || 0) / yMax) * innerH, raw: list[0] },
          ]
        : list.map((p, idx) => ({
            x: padL + (idx / (list.length - 1)) * innerW,
            y: padT + innerH - (Number(p.total || 0) / yMax) * innerH,
            raw: p,
          }));

    const lineD = buildSmoothPath(coords);
    const areaD = `${lineD} L ${coords[coords.length - 1].x.toFixed(1)} ${(padT + innerH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padT + innerH).toFixed(1)} Z`;

    const gridLines = [0, 1, 2, 3, 4]
      .map((i) => {
        const val = stepY * i;
        const y = padT + innerH - (val / yMax) * innerH;
        return `
          <line class="growth-grid-line" x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" />
          <text class="growth-axis-label" x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end">${val}</text>`;
      })
      .join("");

    const labelStep = Math.max(1, Math.ceil(list.length / 5));
    const xLabels = list
      .map((p, idx) => {
        if (idx !== 0 && idx !== list.length - 1 && idx % labelStep !== 0) return "";
        const x = list.length === 1 ? padL + innerW / 2 : padL + (idx / (list.length - 1)) * innerW;
        return `<text class="growth-axis-label" x="${x.toFixed(1)}" y="${H - 8}" text-anchor="middle">${esc(p.label)}</text>`;
      })
      .join("");

    const dots = coords
      .map((c, idx) => {
        if (list.length === 1 && idx === 0) return "";
        return `<circle class="growth-dot" cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="4"
          data-idx="${list.length === 1 ? 0 : idx}" />`;
      })
      .join("");

    const latest = list[list.length - 1];
    stage.innerHTML = `
      <div class="growth-tooltip" id="growth-tooltip">
        <strong>${formatNum(latest.total)} Total Records</strong>
        <span>${esc(latest.label)} · ${formatNum(latest.users)} Users · ${formatNum(latest.listings)} Listings</span>
      </div>
      <svg class="growth-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Platform growth chart">
        <defs>
          <linearGradient id="growthAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#aa6d1b" stop-opacity="0.28" />
            <stop offset="100%" stop-color="#aa6d1b" stop-opacity="0.02" />
          </linearGradient>
        </defs>
        ${gridLines}
        <path d="${areaD}" fill="url(#growthAreaGrad)" />
        <path class="growth-line" d="${lineD}" />
        ${dots}
        ${xLabels}
      </svg>
      <div class="growth-summary-bar">
        <span>Cumulative Users: <strong>${formatNum(latest.users)}</strong></span>
        <span>Cumulative Listings: <strong>${formatNum(latest.listings)}</strong></span>
        <span>Data Points: <strong>${list.length}</strong></span>
      </div>`;

    const tip = stage.querySelector("#growth-tooltip");
    stage.querySelectorAll(".growth-dot").forEach((dot) => {
      dot.addEventListener("mouseenter", () => {
        const pt = list[Number(dot.getAttribute("data-idx") || 0)];
        if (pt && tip) {
          tip.innerHTML = `
            <strong>${formatNum(pt.total)} Total Records</strong>
            <span>${esc(pt.label)} · ${formatNum(pt.users)} Users · ${formatNum(pt.listings)} Listings</span>`;
        }
      });
    });
  }

  /* ==================== PENDING QUEUE & RECENT ACTIVITY ==================== */
  function queueIconSvg(kind) {
    if (kind === "land") {
      return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2 3 7v10l9 5 9-5V7l-9-5z"/></svg>`;
    }
    if (kind === "property") {
      return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3 2 12h3v8h6v-6h2v6h6v-8h3L12 3z"/></svg>`;
    }
    return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M15 11V5l-3-3-3 3v2H3v14h18V11h-6zm-8 8H5v-2h2v2zm6 0h-2v-2h2v2zm6 0h-2v-2h2v2z"/></svg>`;
  }

  function renderPendingQueue(containerId, items, limit = 0) {
    const wrap = document.getElementById(containerId);
    if (!wrap) return;
    const list = limit > 0 ? (items || []).slice(0, limit) : items || [];
    if (!list.length) {
      wrap.innerHTML = `
        <div class="empty-state-box">
          <strong>All caught up</strong>
          Zero listings or land records currently awaiting approval.
        </div>`;
      return;
    }

    wrap.innerHTML = list
      .map((item) => {
        const kind = esc(item.kind || "land");
        const id = esc(item.id || "");
        const approveAttr =
          item.kind === "land"
            ? `data-verify-land="Approve" data-ulpin="${id}"`
            : item.kind === "property"
            ? `data-prop-approval="Approve" data-id="${id}"`
            : `data-rental-approval="Approve" data-id="${id}"`;
        const rejectAttr =
          item.kind === "land"
            ? `data-verify-land="Reject" data-ulpin="${id}"`
            : item.kind === "property"
            ? `data-prop-approval="Reject" data-id="${id}"`
            : `data-rental-approval="Reject" data-id="${id}"`;

        return `
          <div class="queue-row">
            <span class="queue-ico ${kind}" aria-hidden="true">${queueIconSvg(item.kind)}</span>
            <div class="queue-copy">
              <strong>${esc(item.title || item.label)}</strong>
              <small>${esc(item.label || "Listing")} · ${esc(item.subtitle || "")}</small>
            </div>
            <span class="queue-time">${esc(relativeTime(item.createdAt))}</span>
            <div class="queue-actions">
              <button class="admin-btn admin-btn-xs admin-btn-approve" ${approveAttr} type="button">Approve</button>
              <button class="admin-btn admin-btn-xs admin-btn-reject" ${rejectAttr} type="button">Reject</button>
            </div>
          </div>`;
      })
      .join("");
  }

  function activityIconSvg(kind) {
    if (kind === "user") {
      return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4zm0 2c-3.87 0-7 2-7 4.5V20h14v-1.5c0-2.5-3.13-4.5-7-4.5z"/></svg>`;
    }
    if (kind === "land") {
      return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3 2 12h3v8h6v-6h2v6h6v-8h3L12 3z"/></svg>`;
    }
    if (kind === "rental") {
      return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 13c1.66 0 3-1.34 3-3S8.66 7 7 7s-3 1.34-3 3 1.34 3 3 3zm12-6h-8v7H3V5H1v15h2v-3h18v3h2v-9c0-2.21-1.79-4-4-4z"/></svg>`;
    }
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`;
  }

  function renderRecentActivity(items) {
    const wrap = document.getElementById("overview-activity-list");
    if (!wrap) return;
    const list = items || [];
    if (!list.length) {
      wrap.innerHTML = `<div class="empty-state-box">No recent activity recorded yet.</div>`;
      return;
    }

    wrap.innerHTML = list
      .slice(0, 5)
      .map((ev) => {
        const k = esc(ev.kind || "admin");
        return `
          <div class="activity-row">
            <span class="activity-ico ${k}" aria-hidden="true">${activityIconSvg(ev.kind)}</span>
            <span class="activity-dot ${k}" aria-hidden="true"></span>
            <div class="activity-copy">
              <strong>${esc(ev.title || "Activity")}</strong>
              <small>${esc(ev.subtitle || "-")}</small>
            </div>
            <span class="activity-time">${esc(relativeTime(ev.createdAt))}</span>
          </div>`;
      })
      .join("");
  }

  function renderSettingsStatus() {
    const grid = document.getElementById("settings-status-grid");
    if (!grid) return;
    const s = state.stats || {};
    const rows = [
      ["Database Mode", s.mode === "supabase" ? "Supabase PostgreSQL (Live)" : "Local Persistent Store"],
      ["Admin RBAC Guard", "Enabled (Role-Based Access)"],
      ["Public Admin Signup", "Disabled"],
      ["Login Rate Limit", `${s.rateLimitMax ?? 5} attempts / ${s.rateLimitWindowSec ?? 300}s`],
      ["Active Users", formatNum(s.activeUsers ?? 0)],
      ["Blocked Accounts", formatNum(s.blockedUsers ?? 0)],
      ["Verified Lands", `${formatNum(s.verifiedLandsCount ?? 0)} / ${formatNum(s.totalLands ?? 0)}`],
      ["Open Complaints", formatNum(s.openComplaints ?? 0)],
    ];
    grid.innerHTML = rows
      .map(
        ([k, v]) => `
        <div class="admin-detail-item">
          <small>${esc(k)}</small>
          <strong>${esc(v)}</strong>
        </div>`
      )
      .join("");
  }

  /* ==================== LOAD STATS (OVERVIEW & REPORTS) ==================== */
  async function loadStats() {
    const range = encodeURIComponent(state.range || "30d");
    const data = await adminApi(`/api/admin/stats?range=${range}`);
    const s = data.stats || {};
    state.stats = s;
    state.charts = data.charts || {};
    state.growth = data.growth || [];
    state.pendingQueue = data.pendingQueue || [];
    state.recentActivity = data.recentActivity || [];

    const rangeMap = { "30d": "Last 30 Days", "7d": "Last 7 Days", all: "All Time" };
    setText("growth-range-label", rangeMap[state.range] || "Last 30 Days");

    setText("kpi-users", formatNum(s.totalUsers));
    setText("kpi-users-sub", `${formatNum(s.activeUsers ?? s.totalUsers)} Active · ${formatNum(s.blockedUsers)} Blocked`);
    setText("kpi-lands", formatNum(s.totalLands));
    setText("kpi-lands-sub", `${formatNum(s.verifiedLandsCount)} Verified · ${formatNum(s.pendingLandsCount)} Pending`);
    setText("kpi-properties", formatNum(s.totalProperties));
    setText("kpi-properties-sub", `${formatNum(s.activeProperties)} Active · ${formatNum(s.totalPurchases)} Purchases`);
    setText("kpi-pgs", formatNum(s.totalRentalsAll ?? ((s.totalPgsHostels || 0) + (s.totalRooms || 0))));
    setText(
      "kpi-pgs-sub",
      `${formatNum(s.totalPgsOnly ?? s.totalPgsHostels)} PGs · ${formatNum(s.totalHostelsOnly ?? 0)} Hostels · ${formatNum(s.totalRooms)} Rooms`
    );
    setText("kpi-rooms", formatNum(s.totalRooms));
    setText("kpi-rooms-sub", `${formatNum(s.totalBedsAvailable)} Total beds · ${formatNum(s.totalBookings)} Bookings`);

    setBadge("nav-approvals-badge", s.pendingApprovals);
    setBadge("nav-complaints-badge", s.openComplaints);
    setBadge("admin-bell-badge", s.notificationCount ?? Number(s.pendingApprovals || 0) + Number(s.openComplaints || 0));

    setText("approvals-queue-count", `${formatNum(s.pendingApprovals)} Pending`);

    renderGrowthChart(state.growth);
    renderPendingQueue("overview-pending-list", state.pendingQueue, 4);
    renderPendingQueue("approvals-queue-list", state.pendingQueue, 0);
    renderRecentActivity(state.recentActivity);

    renderBars("chart-listings-bars", state.charts.listingsByCategory, "#aa6d1b");
    renderBars("chart-roles-bars", state.charts.usersByRole, "#9e492a");
    renderBars("chart-land-status", state.charts.landVerification, "#5a4b41");
    renderBars("chart-complaints-bars", state.charts.complaintsByStatus, "#8c3030");
    renderSettingsStatus();
  }

  function showDetailModal(title, pairs) {
    setText("admin-modal-title", title);
    const body = document.getElementById("admin-modal-body");
    if (body) {
      body.innerHTML = `
        <div class="admin-detail-grid">
          ${pairs
            .map(
              ([k, v]) => `
            <div class="admin-detail-item">
              <small>${esc(k)}</small>
              <strong>${esc(v ?? "-")}</strong>
            </div>`
            )
            .join("")}
        </div>`;
    }
    document.getElementById("admin-detail-modal")?.classList.remove("hidden");
  }

  function statusPillClass(st) {
    const l = String(st || "").toLowerCase();
    if (l === "verified" || l === "approved" || l === "resolved") return "a-pill-ok";
    if (l === "rejected" || l === "disputed") return "a-pill-bad";
    return "a-pill-warn";
  }

  /* ==================== USERS ==================== */
  async function loadUsers() {
    const q = document.getElementById("users-search")?.value.trim() || "";
    const role = document.getElementById("users-role-filter")?.value || "all";
    const status = document.getElementById("users-status-filter")?.value || "all";
    const params = new URLSearchParams({ q, role, status });
    const data = await adminApi(`/api/admin/users?${params.toString()}`);
    state.users = data.users || [];

    const tbody = document.getElementById("users-tbody");
    if (!tbody) return;
    if (!state.users.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="admin-muted">No matching users found.</td></tr>`;
      return;
    }

    tbody.innerHTML = state.users
      .map((u) => {
        const blocked = Boolean(u.blocked);
        return `
        <tr>
          <td><strong>${esc(u.name || "User")}</strong><br/><small>${esc(u.email || "-")}</small></td>
          <td>
            <select class="admin-role-select" data-user-role="${esc(u.uid)}" aria-label="Change role for ${esc(u.email)}">
              ${["Student", "Land Owner", "PG Owner", "Admin"]
                .map((r) => `<option value="${r}" ${u.role === r ? "selected" : ""}>${r}</option>`)
                .join("")}
            </select>
          </td>
          <td>${esc(u.city || "-")}<br/><small>${esc(u.phone || "-")}</small></td>
          <td>${u.landsCount || 0} Lands · ${u.propertiesCount || 0} Props · ${u.bookingsCount || 0} Bookings</td>
          <td><span class="a-pill ${blocked ? "a-pill-bad" : "a-pill-ok"}">${blocked ? "Blocked" : "Active"}</span></td>
          <td>
            <div class="admin-table-actions">
              <button class="admin-btn admin-btn-xs" data-inspect-user="${esc(u.uid)}" type="button">Details</button>
              <button class="admin-btn admin-btn-xs ${blocked ? "admin-btn-approve" : "admin-btn-danger"}" data-block-user="${esc(u.uid)}" data-next-blocked="${!blocked}" type="button">
                ${blocked ? "Unblock" : "Block"}
              </button>
            </div>
          </td>
        </tr>`;
      })
      .join("");
  }

  /* ==================== LANDS ==================== */
  async function loadLands() {
    const q = document.getElementById("lands-search")?.value.trim() || "";
    const status = document.getElementById("lands-status-filter")?.value || "all";
    const reported = document.getElementById("lands-reported-only")?.checked ? "true" : "false";
    const params = new URLSearchParams({ q, status, reported });
    const data = await adminApi(`/api/admin/lands?${params.toString()}`);
    state.lands = data.lands || [];

    const tbody = document.getElementById("lands-tbody");
    if (!tbody) return;
    if (!state.lands.length) {
      tbody.innerHTML = `<tr><td colspan="5" class="admin-muted">No land records match the current filters.</td></tr>`;
      return;
    }

    tbody.innerHTML = state.lands
      .map((p) => {
        const st = String(p.status || "Pending");
        const isApproved = st === "Verified" || st === "Approved";
        const isRejected = st === "Rejected";
        const badgeHtml = isApproved
          ? `<span class="a-pill a-pill-ok">Verified</span>`
          : isRejected
          ? `<span class="a-pill a-pill-bad">Rejected</span>`
          : `<span class="admin-muted-xs">&mdash;</span>`;
        const key = esc(p.ulpin || p.id);
        return `
      <tr>
        <td><code>${key}</code><br/><strong>${esc(p.title || "-")}</strong></td>
        <td>${esc(p.contactName || "-")}<br/><small>Survey #${esc(p.surveyNumber || "-")}</small></td>
        <td>${esc(p.area || 0)} ${esc(p.areaUnit || "sq ft")}<br/><small>${esc(p.village || p.locality || "")}, ${esc(p.district || "Karnataka")}</small></td>
        <td>
          ${badgeHtml}
          ${p.reported ? `<span class="a-pill a-pill-bad">Reported</span>` : ""}
        </td>
        <td>
          <div class="admin-table-actions">
            ${!isApproved ? `<button class="admin-btn admin-btn-xs admin-btn-approve" data-verify-land="Approve" data-ulpin="${key}" type="button">Approve</button>` : ""}
            ${!isRejected ? `<button class="admin-btn admin-btn-xs admin-btn-reject" data-verify-land="Reject" data-ulpin="${key}" type="button">Reject</button>` : ""}
            <button class="admin-btn admin-btn-xs" data-inspect-land="${key}" type="button">Details</button>
            <button class="admin-btn admin-btn-xs admin-btn-danger" data-del-land="${key}" type="button">Remove</button>
          </div>
        </td>
      </tr>`;
      })
      .join("");
  }

  /* ==================== PROPERTY APPROVALS ==================== */
  async function loadProperties() {
    const q = document.getElementById("props-search")?.value.trim() || "";
    const approval = document.getElementById("props-approval-filter")?.value || "all";
    const reported = document.getElementById("props-reported-only")?.checked ? "true" : "false";
    const params = new URLSearchParams({ q, approval, reported });
    const data = await adminApi(`/api/admin/properties?${params.toString()}`);
    state.properties = data.properties || [];

    const tbody = document.getElementById("props-tbody");
    if (!tbody) return;
    if (!state.properties.length) {
      tbody.innerHTML = `<tr><td colspan="5" class="admin-muted">No property listings match your filter.</td></tr>`;
      return;
    }

    tbody.innerHTML = state.properties
      .map((s) => {
        const ap = String(s.approvalStatus || "Pending");
        const isApproved = ap === "Approved";
        const isRejected = ap === "Rejected";
        const badgeHtml = isApproved
          ? `<span class="a-pill a-pill-ok">Approved</span>`
          : isRejected
          ? `<span class="a-pill a-pill-bad">Rejected</span>`
          : `<span class="admin-muted-xs">&mdash;</span>`;
        const id = esc(s.id);
        return `
      <tr>
        <td><strong>${esc(s.title || "-")}</strong><br/><small>${esc(s.propertyType || "Property")} · ${esc(s.city || "")}, ${esc(s.district || "")}</small></td>
        <td>${esc(s.sellerName || "-")}<br/><small>${esc(s.sellerPhone || "-")}</small></td>
        <td><strong>${formatInr(s.askingPrice || 0)}</strong><br/><small>${esc(s.area || 0)} ${esc(s.areaUnit || "sq ft")} · ${esc(s.floors || 1)} Floor(s)</small></td>
        <td>
          ${badgeHtml}
          <span class="a-pill a-pill-neutral">${esc(s.status || "Active")}</span>
          ${s.reported ? `<span class="a-pill a-pill-bad">Reported</span>` : ""}
        </td>
        <td>
          <div class="admin-table-actions">
            ${!isApproved ? `<button class="admin-btn admin-btn-xs admin-btn-approve" data-prop-approval="Approve" data-id="${id}" type="button">Approve</button>` : ""}
            ${!isRejected ? `<button class="admin-btn admin-btn-xs admin-btn-reject" data-prop-approval="Reject" data-id="${id}" type="button">Reject</button>` : ""}
            <button class="admin-btn admin-btn-xs" data-inspect-prop="${id}" type="button">Details</button>
            <button class="admin-btn admin-btn-xs admin-btn-danger" data-del-prop="${id}" type="button">Remove</button>
          </div>
        </td>
      </tr>`;
      })
      .join("");
  }

  /* ==================== RENTALS (PG, HOSTEL, ROOM) ==================== */
  async function loadRentals() {
    const q = document.getElementById("rentals-search")?.value.trim() || "";
    const kind = document.getElementById("rentals-kind-filter")?.value || "all";
    const approval = document.getElementById("rentals-approval-filter")?.value || "all";
    const reported = document.getElementById("rentals-reported-only")?.checked ? "true" : "false";
    const params = new URLSearchParams({ q, kind, approval, reported });
    const data = await adminApi(`/api/admin/rentals?${params.toString()}`);
    state.rentals = data.rentals || [];
    const sum = data.summary || {};
    const pill = document.getElementById("rentals-summary-pill");
    if (pill) {
      pill.textContent = `Showing ${state.rentals.length} of ${sum.totalAll ?? state.rentals.length} · ${sum.pgsHostels ?? 0} PGs & Hostels · ${sum.rooms ?? 0} Rooms`;
    }
    const kindSel = document.getElementById("rentals-kind-filter");
    if (kindSel && sum.totalAll !== undefined) {
      const optAll = kindSel.querySelector('option[value="all"]');
      const optPg = kindSel.querySelector('option[value="pg_hostel"]');
      const optRoom = kindSel.querySelector('option[value="room"]');
      if (optAll) optAll.textContent = `All Rentals (${sum.totalAll})`;
      if (optPg) optPg.textContent = `PGs & Hostels (${sum.pgsHostels})`;
      if (optRoom) optRoom.textContent = `Room Listings (${sum.rooms})`;
    }

    const tbody = document.getElementById("rentals-tbody");
    if (!tbody) return;
    if (!state.rentals.length) {
      tbody.innerHTML = `<tr><td colspan="5" class="admin-muted">No rental listings match your filter.</td></tr>`;
      return;
    }

    tbody.innerHTML = state.rentals
      .map((h) => {
        const ap = String(h.approvalStatus || "Pending");
        const isApproved = ap === "Approved";
        const isRejected = ap === "Rejected";
        const badgeHtml = isApproved
          ? `<span class="a-pill a-pill-ok">Approved</span>`
          : isRejected
          ? `<span class="a-pill a-pill-bad">Rejected</span>`
          : `<span class="admin-muted-xs">&mdash;</span>`;
        const id = esc(h.id);
        return `
      <tr>
        <td><strong>${esc(h.title || "-")}</strong><br/><small>${esc(h.type || "PG")} · ${esc(h.buildingType || "")}</small></td>
        <td>${esc(h.ownerName || "-")}<br/><small>${esc(h.ownerPhone || "-")} · ${esc(h.city || "")}</small></td>
        <td><strong>${formatInr(h.rent || 0)}/mo</strong><br/><small>${h.bedsAvailable ?? 0} Beds · ${h.bookingsCount ?? 0} Bookings · Rating ${h.rating || "-"}</small></td>
        <td>
          ${badgeHtml}
          ${h.reported ? `<span class="a-pill a-pill-bad">Reported</span>` : ""}
        </td>
        <td>
          <div class="admin-table-actions">
            ${!isApproved ? `<button class="admin-btn admin-btn-xs admin-btn-approve" data-rental-approval="Approve" data-id="${id}" type="button">Approve</button>` : ""}
            ${!isRejected ? `<button class="admin-btn admin-btn-xs admin-btn-reject" data-rental-approval="Reject" data-id="${id}" type="button">Reject</button>` : ""}
            <button class="admin-btn admin-btn-xs" data-inspect-rental="${id}" type="button">Details</button>
            <button class="admin-btn admin-btn-xs admin-btn-danger" data-del-rental="${id}" type="button">Remove</button>
          </div>
        </td>
      </tr>`;
      })
      .join("");
  }

  /* ==================== COMPLAINTS ==================== */
  async function loadComplaints() {
    const q = document.getElementById("complaints-search")?.value.trim() || "";
    const status = document.getElementById("complaints-status-filter")?.value || "all";
    const targetType = document.getElementById("complaints-type-filter")?.value || "all";
    const params = new URLSearchParams({ q, status, targetType });
    const data = await adminApi(`/api/admin/complaints?${params.toString()}`);
    state.complaints = data.complaints || [];

    const tbody = document.getElementById("complaints-tbody");
    if (!tbody) return;
    if (!state.complaints.length) {
      tbody.innerHTML = `<tr><td colspan="5" class="admin-muted">No complaints or reports recorded.</td></tr>`;
      return;
    }

    tbody.innerHTML = state.complaints
      .map(
        (c) => `
      <tr>
        <td><strong>${esc(c.subject || "-")}</strong><br/><small>${esc(c.description || "")}</small></td>
        <td><span class="a-pill a-pill-neutral">${esc(c.targetType || "general")}</span><br/><small>${esc(c.targetTitle || c.targetId || "-")}</small></td>
        <td>${esc(c.reporterName || "-")}<br/><small>${esc(c.reporterEmail || "")}</small></td>
        <td><span class="a-pill ${statusPillClass(c.status)}">${esc(c.status || "Open")}</span><br/><small>${esc(c.severity || "Medium")} severity</small></td>
        <td>
          <div class="admin-table-actions">
            <button class="admin-btn admin-btn-xs" data-complaint-status="Under Review" data-id="${esc(c.id)}" type="button">Review</button>
            <button class="admin-btn admin-btn-xs admin-btn-approve" data-complaint-status="Resolved" data-id="${esc(c.id)}" type="button">Resolve</button>
            <button class="admin-btn admin-btn-xs" data-complaint-status="Dismissed" data-id="${esc(c.id)}" type="button">Dismiss</button>
          </div>
        </td>
      </tr>`
      )
      .join("");
  }

  /* ==================== ACTIVITY LOGS ==================== */
  async function loadLogs() {
    const q = document.getElementById("logs-search")?.value.trim() || "";
    const params = new URLSearchParams({ q, limit: "120" });
    const data = await adminApi(`/api/admin/logs?${params.toString()}`);
    state.logs = data.logs || [];

    const tbody = document.getElementById("logs-tbody");
    if (!tbody) return;
    if (!state.logs.length) {
      tbody.innerHTML = `<tr><td colspan="5" class="admin-muted">No admin activity logged yet.</td></tr>`;
      return;
    }

    tbody.innerHTML = state.logs
      .map(
        (l) => `
      <tr>
        <td><code>${esc(formatTime(l.createdAt))}</code></td>
        <td>${esc(l.adminEmail || l.adminId || "-")}</td>
        <td><strong>${esc(l.action || "-")}</strong></td>
        <td>${esc(l.targetType || "-")} · <code>${esc(l.targetId || "-")}</code></td>
        <td>${esc(l.details || "-")}<br/><small>IP: ${esc(l.ipAddress || "-")}</small></td>
      </tr>`
      )
      .join("");
  }

  /* ==================== CSV EXPORT ==================== */
  function exportReportsCsv() {
    const s = state.stats || {};
    const lines = [
      ["Metric", "Value"],
      ["Total Users", s.totalUsers ?? 0],
      ["Active Users", s.activeUsers ?? 0],
      ["Blocked Users", s.blockedUsers ?? 0],
      ["Total Land Listings", s.totalLands ?? 0],
      ["Verified Lands", s.verifiedLandsCount ?? 0],
      ["Pending Lands", s.pendingLandsCount ?? 0],
      ["Disputed Lands", s.disputedLandsCount ?? 0],
      ["Total Properties", s.totalProperties ?? 0],
      ["Active Properties", s.activeProperties ?? 0],
      ["Property Purchases", s.totalPurchases ?? 0],
      ["Total PGs & Hostels", s.totalPgsHostels ?? 0],
      ["Total Rooms", s.totalRooms ?? 0],
      ["Total Beds Available", s.totalBedsAvailable ?? 0],
      ["Total Bookings", s.totalBookings ?? 0],
      ["Pending Approvals", s.pendingApprovals ?? 0],
      ["Open Complaints", s.openComplaints ?? 0],
      ["Total Reviews", s.totalReviews ?? 0],
      ["Database Mode", s.mode || "local"],
    ];
    const csv = lines.map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `3dulpin-admin-report-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast("Summary CSV downloaded.", "success");
  }

  /* ==================== PAYMENT RECEIPTS VERIFICATION ==================== */
  async function loadReceipts() {
    const q = document.getElementById("receipts-search")?.value.trim() || "";
    const status = document.getElementById("receipts-status-filter")?.value || "all";
    const kind = document.getElementById("receipts-kind-filter")?.value || "all";
    const params = new URLSearchParams({ q, status, kind });
    const data = await adminApi(`/api/admin/receipts?${params.toString()}`);
    state.receipts = data.receipts || [];

    const pending = state.receipts.filter((r) => r.verificationLabel === "Pending Review" || r.verificationLabel === "Pending").length;
    setBadge("nav-receipts-badge", pending);

    const tbody = document.getElementById("receipts-tbody");
    if (!tbody) return;
    if (!state.receipts.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="admin-muted">No payment receipts match this filter.</td></tr>`;
      return;
    }

    tbody.innerHTML = state.receipts
      .map((r) => {
        const lbl = r.verificationLabel || "Pending Review";
        const isApproved = lbl === "Approved";
        const isRejected = lbl === "Rejected";
        const badgeHtml = isApproved
          ? `<span class="a-pill a-pill-ok">Approved</span>`
          : isRejected
          ? `<span class="a-pill a-pill-bad">Rejected</span>`
          : lbl === "Refunded"
          ? `<span class="a-pill a-pill-neutral">Refunded</span>`
          : `<span class="admin-muted-xs">&mdash;</span>`;
        const chk = r.checks || {};
        const checkSummary = [
          chk.hasOrderId ? "Order" : "No Order",
          chk.hasPaymentId ? "Pay ID" : "No Pay ID",
          chk.amountMatch ? "Amt OK" : "Amt Mismatch",
        ].join(" · ");
        return `
      <tr>
        <td>
          <strong>${esc(r.receiptNumber)}</strong><br/>
          <code class="cert-hash-code">${esc(r.razorpayPaymentId || "No Payment ID")}</code><br/>
          <small>${esc(r.razorpayOrderId || "No Order ID")}</small>
        </td>
        <td>
          <strong>${esc(r.payerName || "-")}</strong><br/>
          <small>${esc(r.payerEmail || "-")}</small><br/>
          <small>${esc(r.payerPhone || "-")}</small>
        </td>
        <td>
          <strong>${esc(r.title || "-")}</strong><br/>
          <small>${r.kind === "purchase" ? "Property Purchase" : "PG / Hostel Booking"} · ${esc(r.ownerName || "-")}</small>
        </td>
        <td>
          <strong>${formatInr(r.amount)}</strong><br/>
          <small>${esc(checkSummary)}</small>
          ${chk.isTestDemo ? `<br/><span class="a-pill a-pill-neutral">Test / Demo Gateway</span>` : ""}
        </td>
        <td>
          ${badgeHtml}<br/>
          <small>${esc(formatTime(r.createdAt))}</small>
        </td>
        <td>
          <div class="admin-table-actions">
            ${!isApproved ? `<button class="admin-btn admin-btn-approve admin-btn-xs" data-verify-receipt="approve" data-id="${esc(r.id)}" type="button">Approve</button>` : ""}
            ${!isRejected ? `<button class="admin-btn admin-btn-reject admin-btn-xs" data-verify-receipt="reject" data-id="${esc(r.id)}" type="button">Reject</button>` : ""}
            <button class="admin-btn admin-btn-xs" data-inspect-receipt="${esc(r.id)}" type="button">Inspect</button>
          </div>
        </td>
      </tr>`;
      })
      .join("");
  }

  /* ==================== ULPIN CERTIFICATES VERIFICATION ==================== */
  async function loadCertificates() {
    const q = document.getElementById("certs-search")?.value.trim() || "";
    const status = document.getElementById("certs-status-filter")?.value || "all";
    const params = new URLSearchParams({ q, status });
    const data = await adminApi(`/api/admin/certificates?${params.toString()}`);
    state.certificates = data.certificates || [];

    const pending = state.certificates.filter((c) => c.status === "Pending").length;
    setBadge("nav-certs-badge", pending);

    const tbody = document.getElementById("certs-tbody");
    if (!tbody) return;
    if (!state.certificates.length) {
      tbody.innerHTML = `<tr><td colspan="5" class="admin-muted">No ULPIN certificates match this filter.</td></tr>`;
      return;
    }

    tbody.innerHTML = state.certificates
      .map((c) => {
        const isApproved = c.status === "Verified" || c.status === "Approved";
        const isRejected = c.status === "Rejected";
        const badgeHtml = isApproved
          ? `<span class="a-pill a-pill-ok">Verified</span>`
          : isRejected
          ? `<span class="a-pill a-pill-bad">Rejected</span>`
          : `<span class="admin-muted-xs">&mdash;</span>`;
        const chk = c.checks || {};
        const docCount = (c.documents || []).length;
        return `
      <tr>
        <td>
          <strong>${esc(c.ulpin)}</strong><br/>
          <small>${esc(c.certificateNo || "No Cert #")}</small><br/>
          <small>RTC: ${esc(c.rtcYear || "-")} · Khata: ${esc(c.khataNumber || "-")}</small>
        </td>
        <td>
          <strong>${esc(c.ownerName || "-")}</strong><br/>
          <small>${esc(c.title || "-")}</small><br/>
          <small>${esc(c.surveyNumber || "-")} · ${esc(c.district || "-")}</small>
        </td>
        <td>
          <code class="cert-hash-code">${esc(c.digitalSignatureHash || "Missing Hash")}</code><br/>
          <small>${docCount} Doc${docCount === 1 ? "" : "s"} · ${c.historyCount || 0} History · ${chk.validUlpinFormat ? "14-char OK" : "Invalid ULPIN"}</small><br/>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:4px;">
            <a href="${esc(c.pdfUrl)}" target="_blank" rel="noopener" class="admin-btn admin-btn-xs">View PDF</a>
            <a href="${esc(c.verifyUrl || `/land/${c.ulpin}`)}" target="_blank" rel="noopener" class="admin-btn admin-btn-xs">QR Verify</a>
          </div>
        </td>
        <td>
          ${badgeHtml}
          ${c.isDemo ? `<br/><span class="a-pill a-pill-neutral" style="margin-top:4px;">Sample Data</span>` : ""}
        </td>
        <td>
          <div class="admin-table-actions">
            ${!isApproved ? `<button class="admin-btn admin-btn-approve admin-btn-xs" data-cert-verify="Verified" data-ulpin="${esc(c.ulpin)}" type="button">Approve</button>` : ""}
            ${!isRejected ? `<button class="admin-btn admin-btn-reject admin-btn-xs" data-cert-verify="Rejected" data-ulpin="${esc(c.ulpin)}" type="button">Reject</button>` : ""}
            <button class="admin-btn admin-btn-xs" data-inspect-cert="${esc(c.ulpin)}" type="button">Inspect</button>
          </div>
        </td>
      </tr>`;
      })
      .join("");
  }

  /* ==================== NAVIGATION ==================== */
  const SECTION_LOADERS = {
    overview: loadStats,
    users: loadUsers,
    lands: loadLands,
    rentals: loadRentals,
    approvals: async () => {
      await Promise.all([loadStats(), loadProperties()]);
    },
    receipts: loadReceipts,
    certificates: loadCertificates,
    complaints: loadComplaints,
    reports: loadStats,
    logs: loadLogs,
    settings: async () => {
      await loadStats();
      renderSettingsStatus();
    },
  };

  async function switchSection(name) {
    const key = SECTION_LOADERS[name] ? name : "overview";
    state.section = key;
    document.querySelectorAll(".admin-section").forEach((s) => s.classList.toggle("active", s.id === `sec-${key}`));
    document.querySelectorAll(".admin-nav-item[data-section]").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-section") === key);
    });
    document.getElementById("admin-sidebar")?.classList.remove("open");
    document.getElementById("admin-drawer-backdrop")?.classList.add("hidden");
    document.getElementById("admin-profile-menu")?.classList.add("hidden");
    document.getElementById("admin-profile-btn")?.setAttribute("aria-expanded", "false");

    try {
      await SECTION_LOADERS[key]();
    } catch (err) {
      toast(err.message, "error");
    }
  }

  async function doLogout() {
    await fetch("/api/admin/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
    sessionStorage.removeItem("3dulpin_admin_token");
    window.location.href = "/admin/login";
  }

  function debounce(fn, ms = 240) {
    let t = 0;
    return () => {
      clearTimeout(t);
      t = setTimeout(fn, ms);
    };
  }

  /* ==================== INIT ==================== */
  function init() {
    // Drawer / Menu toggle
    const sidebar = document.getElementById("admin-sidebar");
    const backdrop = document.getElementById("admin-drawer-backdrop");
    document.getElementById("admin-open-drawer")?.addEventListener("click", () => {
      if (window.innerWidth <= 960) {
        sidebar?.classList.toggle("open");
        backdrop?.classList.toggle("hidden", !sidebar?.classList.contains("open"));
      } else {
        switchSection(state.section);
      }
    });
    const closeDrawer = () => {
      sidebar?.classList.remove("open");
      backdrop?.classList.add("hidden");
    };
    document.getElementById("admin-close-drawer")?.addEventListener("click", closeDrawer);
    backdrop?.addEventListener("click", closeDrawer);

    // Nav & goto links
    document.querySelectorAll(".admin-nav-item[data-section]").forEach((btn) => {
      btn.addEventListener("click", () => switchSection(btn.getAttribute("data-section")));
    });

    // Notification bell jumps straight to approvals or complaints
    document.getElementById("admin-notif-bell")?.addEventListener("click", () => {
      const s = state.stats || {};
      if (Number(s.pendingApprovals || 0) > 0) switchSection("approvals");
      else if (Number(s.openComplaints || 0) > 0) switchSection("complaints");
      else switchSection("approvals");
    });

    // Profile dropdown
    const profBtn = document.getElementById("admin-profile-btn");
    const profMenu = document.getElementById("admin-profile-menu");
    profBtn?.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = profMenu?.classList.contains("hidden");
      profMenu?.classList.toggle("hidden", !willOpen);
      profBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
    });
    document.addEventListener("click", (e) => {
      if (profMenu && !profMenu.classList.contains("hidden") && !e.target.closest(".admin-profile-wrap")) {
        profMenu.classList.add("hidden");
        profBtn?.setAttribute("aria-expanded", "false");
      }
    });

    // Logout
    document.getElementById("admin-logout-btn")?.addEventListener("click", doLogout);
    document.getElementById("admin-logout-menu")?.addEventListener("click", doLogout);

    // Global topbar search routes into matching section filter on Enter
    document.getElementById("admin-global-search")?.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      const val = e.currentTarget.value.trim();
      if (!val) return;
      const low = val.toLowerCase();
      if (low.includes("@") || low.includes("user") || low.includes("student")) {
        const inp = document.getElementById("users-search");
        if (inp) inp.value = val;
        switchSection("users");
      } else if (low.includes("ulpin") || low.startsWith("ka") || low.includes("land") || low.includes("survey")) {
        const inp = document.getElementById("lands-search");
        if (inp) inp.value = val;
        switchSection("lands");
      } else if (low.includes("pg") || low.includes("hostel") || low.includes("room")) {
        const inp = document.getElementById("rentals-search");
        if (inp) inp.value = val;
        switchSection("rentals");
      } else if (low.includes("complaint") || low.includes("report")) {
        const inp = document.getElementById("complaints-search");
        if (inp) inp.value = val;
        switchSection("complaints");
      } else {
        const inp = document.getElementById("users-search");
        if (inp) inp.value = val;
        switchSection("users");
      }
    });

    // Range selector
    document.getElementById("admin-range-select")?.addEventListener("change", (e) => {
      state.range = e.currentTarget.value || "30d";
      loadStats().catch((err) => toast(err.message, "error"));
    });

    // CSV export
    document.getElementById("export-reports-csv")?.addEventListener("click", exportReportsCsv);

    // Modal close
    document.getElementById("admin-modal-close")?.addEventListener("click", () => {
      document.getElementById("admin-detail-modal")?.classList.add("hidden");
    });
    document.getElementById("admin-detail-modal")?.addEventListener("click", (e) => {
      if (e.target.id === "admin-detail-modal") {
        e.currentTarget.classList.add("hidden");
      }
    });

    // Table filters
    document.getElementById("users-search")?.addEventListener("input", debounce(loadUsers));
    document.getElementById("users-role-filter")?.addEventListener("change", loadUsers);
    document.getElementById("users-status-filter")?.addEventListener("change", loadUsers);

    document.getElementById("lands-search")?.addEventListener("input", debounce(loadLands));
    document.getElementById("lands-status-filter")?.addEventListener("change", loadLands);
    document.getElementById("lands-reported-only")?.addEventListener("change", loadLands);

    document.getElementById("props-search")?.addEventListener("input", debounce(loadProperties));
    document.getElementById("props-approval-filter")?.addEventListener("change", loadProperties);
    document.getElementById("props-reported-only")?.addEventListener("change", loadProperties);

    document.getElementById("rentals-search")?.addEventListener("input", debounce(loadRentals));
    document.getElementById("rentals-kind-filter")?.addEventListener("change", loadRentals);
    document.getElementById("rentals-approval-filter")?.addEventListener("change", loadRentals);
    document.getElementById("rentals-reported-only")?.addEventListener("change", loadRentals);

    document.getElementById("complaints-search")?.addEventListener("input", debounce(loadComplaints));
    document.getElementById("complaints-status-filter")?.addEventListener("change", loadComplaints);
    document.getElementById("complaints-type-filter")?.addEventListener("change", loadComplaints);

    document.getElementById("receipts-search")?.addEventListener("input", debounce(loadReceipts));
    document.getElementById("receipts-status-filter")?.addEventListener("change", loadReceipts);
    document.getElementById("receipts-kind-filter")?.addEventListener("change", loadReceipts);

    document.getElementById("certs-search")?.addEventListener("input", debounce(loadCertificates));
    document.getElementById("certs-status-filter")?.addEventListener("change", loadCertificates);

    document.getElementById("logs-search")?.addEventListener("input", debounce(loadLogs));

    // Delegated role change
    document.body.addEventListener("change", async (e) => {
      const sel = e.target.closest("[data-user-role]");
      if (!sel) return;
      const uid = sel.getAttribute("data-user-role");
      const role = sel.value;
      try {
        await adminApi(`/api/admin/users/${encodeURIComponent(uid)}/role`, {
          method: "PATCH",
          body: JSON.stringify({ role }),
        });
        toast(`Role updated to ${role}.`, "success");
        await loadStats();
      } catch (err) {
        toast(err.message, "error");
        await loadUsers();
      }
    });

    // Delegated click handlers
    document.body.addEventListener("click", async (e) => {
      const gotoEl = e.target.closest("[data-goto-section]");
      if (gotoEl && !e.target.closest("button[data-verify-land],button[data-prop-approval],button[data-rental-approval]")) {
        switchSection(gotoEl.getAttribute("data-goto-section"));
        return;
      }

      const blockBtn = e.target.closest("[data-block-user]");
      if (blockBtn) {
        const uid = blockBtn.getAttribute("data-block-user");
        const nextBlocked = blockBtn.getAttribute("data-next-blocked") === "true";
        const reason = nextBlocked ? prompt("Reason for blocking user account (optional):") || "" : "";
        try {
          await adminApi(`/api/admin/users/${encodeURIComponent(uid)}/status`, {
            method: "PATCH",
            body: JSON.stringify({ blocked: nextBlocked, reason }),
          });
          toast(nextBlocked ? "Account blocked." : "Account unblocked.", "success");
          await Promise.all([loadUsers(), loadStats()]);
        } catch (err) {
          toast(err.message, "error");
        }
        return;
      }

      const inspectUser = e.target.closest("[data-inspect-user]");
      if (inspectUser) {
        const uid = inspectUser.getAttribute("data-inspect-user");
        const u = state.users.find((x) => x.uid === uid);
        if (u) {
          showDetailModal(`User Details · ${u.name || u.email}`, [
            ["UID", u.uid],
            ["Email", u.email],
            ["Role", u.role],
            ["Status", u.blocked ? "Blocked" : "Active"],
            ["Phone", u.phone || "-"],
            ["City / PIN", `${u.city || "-"} (${u.pinCode || "-"})`],
            ["Lands / Props", `${u.landsCount || 0} / ${u.propertiesCount || 0}`],
            ["Bookings", u.bookingsCount || 0],
          ]);
        }
        return;
      }

      const verifyLand = e.target.closest("[data-verify-land]");
      if (verifyLand) {
        const action = verifyLand.getAttribute("data-verify-land");
        const ulpin = verifyLand.getAttribute("data-ulpin");
        try {
          await adminApi(`/api/admin/lands/${encodeURIComponent(ulpin)}/verify`, {
            method: "POST",
            body: JSON.stringify({ action }),
          });
          toast(`Land ${ulpin} updated (${action}).`, "success");
          await Promise.all([loadStats(), state.section === "lands" ? loadLands() : Promise.resolve()]);
        } catch (err) {
          toast(err.message, "error");
        }
        return;
      }

      const inspectLand = e.target.closest("[data-inspect-land]");
      if (inspectLand) {
        const key = inspectLand.getAttribute("data-inspect-land");
        const p = state.lands.find((x) => (x.ulpin || x.id) === key);
        if (p) {
          showDetailModal(`Land Parcel · ${p.ulpin}`, [
            ["ULPIN", p.ulpin],
            ["Title", p.title],
            ["Survey # / Hissa", `${p.surveyNumber || "-"} / ${p.hissa || "-"}`],
            ["Type", p.landType],
            ["Area", `${p.area} ${p.areaUnit || "sq ft"}`],
            ["Location", `${p.village || p.locality || ""}, ${p.taluka || ""}, ${p.district || ""}`],
            ["Owner / Phone", `${p.contactName || "-"} (${p.contactPhone || "-"})`],
            ["Status", p.status],
          ]);
        }
        return;
      }

      const delLand = e.target.closest("[data-del-land]");
      if (delLand) {
        const key = delLand.getAttribute("data-del-land");
        if (!confirm(`Remove land record ${key}?`)) return;
        try {
          await adminApi(`/api/admin/lands/${encodeURIComponent(key)}`, { method: "DELETE" });
          toast("Land record deleted.", "success");
          await Promise.all([loadLands(), loadStats()]);
        } catch (err) {
          toast(err.message, "error");
        }
        return;
      }

      const propAppr = e.target.closest("[data-prop-approval]");
      if (propAppr) {
        const action = propAppr.getAttribute("data-prop-approval");
        const id = propAppr.getAttribute("data-id");
        try {
          await adminApi(`/api/admin/properties/${encodeURIComponent(id)}/approval`, {
            method: "PATCH",
            body: JSON.stringify({ action }),
          });
          toast(`Property listing ${action.toLowerCase()}d.`, "success");
          await Promise.all([loadStats(), state.section === "approvals" ? loadProperties() : Promise.resolve()]);
        } catch (err) {
          toast(err.message, "error");
        }
        return;
      }

      const inspectProp = e.target.closest("[data-inspect-prop]");
      if (inspectProp) {
        const id = inspectProp.getAttribute("data-inspect-prop");
        const s = state.properties.find((x) => x.id === id);
        if (s) {
          showDetailModal(`Property · ${s.title}`, [
            ["ID", s.id],
            ["Type", s.propertyType],
            ["Asking Price", formatInr(s.askingPrice)],
            ["Area", `${s.area} ${s.areaUnit || "sq ft"}`],
            ["Location", `${s.address || ""}, ${s.city || ""}, ${s.district || ""}`],
            ["Seller", `${s.sellerName || "-"} (${s.sellerPhone || "-"})`],
            ["Approval / Status", `${s.approvalStatus} / ${s.status}`],
            ["Reported", s.reported ? "Yes" : "No"],
          ]);
        }
        return;
      }

      const delProp = e.target.closest("[data-del-prop]");
      if (delProp) {
        const id = delProp.getAttribute("data-del-prop");
        if (!confirm("Remove this property listing?")) return;
        try {
          await adminApi(`/api/admin/properties/${encodeURIComponent(id)}`, { method: "DELETE" });
          toast("Property listing deleted.", "success");
          await Promise.all([loadProperties(), loadStats()]);
        } catch (err) {
          toast(err.message, "error");
        }
        return;
      }

      const rentalAppr = e.target.closest("[data-rental-approval]");
      if (rentalAppr) {
        const action = rentalAppr.getAttribute("data-rental-approval");
        const id = rentalAppr.getAttribute("data-id");
        try {
          await adminApi(`/api/admin/rentals/${encodeURIComponent(id)}/approval`, {
            method: "PATCH",
            body: JSON.stringify({ action }),
          });
          toast(`Rental listing ${action.toLowerCase()}d.`, "success");
          await Promise.all([loadStats(), state.section === "rentals" ? loadRentals() : Promise.resolve()]);
        } catch (err) {
          toast(err.message, "error");
        }
        return;
      }

      const inspectRental = e.target.closest("[data-inspect-rental]");
      if (inspectRental) {
        const id = inspectRental.getAttribute("data-inspect-rental");
        const h = state.rentals.find((x) => x.id === id);
        if (h) {
          showDetailModal(`Rental · ${h.title}`, [
            ["ID", h.id],
            ["Type", `${h.type} (${h.buildingType || "-"})`],
            ["Rent", `${formatInr(h.rent)}/mo`],
            ["Beds / Floors", `${h.bedsAvailable} Beds · ${h.floors} Floors`],
            ["Owner", `${h.ownerName || "-"} (${h.ownerPhone || "-"})`],
            ["Address", `${h.address || ""}, ${h.city || ""}`],
            ["Facilities", (h.facilities || []).join(", ") || "-"],
            ["Approval / Bookings", `${h.approvalStatus} · ${h.bookingsCount || 0} Bookings`],
          ]);
        }
        return;
      }

      const delRental = e.target.closest("[data-del-rental]");
      if (delRental) {
        const id = delRental.getAttribute("data-del-rental");
        if (!confirm("Remove this PG / Hostel / Room listing?")) return;
        try {
          await adminApi(`/api/admin/rentals/${encodeURIComponent(id)}`, { method: "DELETE" });
          toast("Rental listing deleted.", "success");
          await Promise.all([loadRentals(), loadStats()]);
        } catch (err) {
          toast(err.message, "error");
        }
        return;
      }

      const compBtn = e.target.closest("[data-complaint-status]");
      if (compBtn) {
        const status = compBtn.getAttribute("data-complaint-status");
        const id = compBtn.getAttribute("data-id");
        const clearReport = status === "Resolved" || status === "Dismissed";
        try {
          await adminApi(`/api/admin/complaints/${encodeURIComponent(id)}`, {
            method: "PATCH",
            body: JSON.stringify({ status, clearReport }),
          });
          toast(`Complaint marked ${status}.`, "success");
          await Promise.all([loadComplaints(), loadStats()]);
        } catch (err) {
          toast(err.message, "error");
        }
        return;
      }

      const verifyReceipt = e.target.closest("[data-verify-receipt]");
      if (verifyReceipt) {
        const action = verifyReceipt.getAttribute("data-verify-receipt");
        const id = verifyReceipt.getAttribute("data-id");
        const notes = action === "reject" ? prompt("Reason for rejecting this receipt (optional):") || "" : "";
        try {
          await adminApi(`/api/admin/receipts/${encodeURIComponent(id)}/verify`, {
            method: "PATCH",
            body: JSON.stringify({ action, notes }),
          });
          toast(action === "reject" ? "Receipt rejected." : "Receipt approved.", "success");
          await Promise.all([loadReceipts(), loadStats()]);
        } catch (err) {
          toast(err.message, "error");
        }
        return;
      }

      const inspectReceipt = e.target.closest("[data-inspect-receipt]");
      if (inspectReceipt) {
        const id = inspectReceipt.getAttribute("data-inspect-receipt");
        const r = state.receipts.find((x) => x.id === id);
        if (r) {
          const chk = r.checks || {};
          showDetailModal(`Payment Receipt · ${r.receiptNumber}`, [
            ["Receipt #", r.receiptNumber],
            ["Status", r.verificationLabel],
            ["Amount", `${formatInr(r.amount)} (${r.currency || "INR"})`],
            ["Gateway", r.gateway],
            ["Razorpay Payment ID", r.razorpayPaymentId || "MISSING"],
            ["Razorpay Order ID", r.razorpayOrderId || "MISSING"],
            ["Payer", `${r.payerName} (${r.payerEmail})`],
            ["Phone", r.payerPhone || "-"],
            ["Property / Hostel", r.title],
            ["Owner / Seller", r.ownerName || "-"],
            ["Timestamp", formatTime(r.createdAt)],
            ["Last Admin Review", r.lastReviewNote || "Not reviewed yet"],
          ]);
          const body = document.getElementById("admin-modal-body");
          if (body) {
            body.insertAdjacentHTML(
              "beforeend",
              `<div class="verify-check-grid">
                <span class="a-pill ${chk.hasOrderId ? "a-pill-ok" : "a-pill-bad"}">${chk.hasOrderId ? "Order ID Present" : "Missing Order ID"}</span>
                <span class="a-pill ${chk.hasPaymentId ? "a-pill-ok" : "a-pill-bad"}">${chk.hasPaymentId ? "Payment ID Present" : "Missing Payment ID"}</span>
                <span class="a-pill ${chk.hasLinkedRecord ? "a-pill-ok" : "a-pill-bad"}">${chk.hasLinkedRecord ? "Linked Booking/Purchase" : "Orphan Payment"}</span>
                <span class="a-pill ${chk.amountMatch ? "a-pill-ok" : "a-pill-bad"}">${chk.amountMatch ? "Amount Matches" : "Amount Mismatch"}</span>
                ${chk.isTestDemo ? `<span class="a-pill a-pill-warn">Test / Demo Mode Receipt</span>` : ""}
              </div>`
            );
          }
        }
        return;
      }

      const certVerify = e.target.closest("[data-cert-verify]");
      if (certVerify) {
        const action = certVerify.getAttribute("data-cert-verify");
        const ulpin = certVerify.getAttribute("data-ulpin");
        const notes = action === "Rejected" ? prompt("Reason for rejecting this certificate (optional):") || "" : "";
        try {
          await adminApi(`/api/admin/lands/${encodeURIComponent(ulpin)}/verify`, {
            method: "POST",
            body: JSON.stringify({ action, notes }),
          });
          toast(`Certificate ${ulpin} ${action === "Verified" ? "approved" : "rejected"}.`, "success");
          await Promise.all([loadCertificates(), loadStats()]);
        } catch (err) {
          toast(err.message, "error");
        }
        return;
      }

      const inspectCert = e.target.closest("[data-inspect-cert]");
      if (inspectCert) {
        const ulpin = inspectCert.getAttribute("data-inspect-cert");
        const c = state.certificates.find((x) => x.ulpin === ulpin);
        if (c) {
          const chk = c.checks || {};
          const qrSrc = c.qrUrl || `/api/lands/${encodeURIComponent(c.ulpin)}/qr`;
          const verifyHref = c.verifyUrl || `/land/${encodeURIComponent(c.ulpin)}`;
          showDetailModal(`ULPIN Certificate · ${c.ulpin}`, [
            ["ULPIN", c.ulpin],
            ["Certificate #", c.certificateNo || "MISSING"],
            ["Status", c.status],
            ["Owner", `${c.ownerName || "-"} (${c.ownerPhone || "-"})`],
            ["Survey / Hissa", `${c.surveyNumber || "-"} / ${c.hissa || "-"}`],
            ["Khata / RTC Year", `${c.khataNumber || "-"} / ${c.rtcYear || "-"}`],
            ["Location", `${c.village || "-"}, ${c.taluka || "-"}, ${c.district || "-"}`],
            ["Area", `${c.area || 0} ${c.areaUnit || "sq ft"}`],
            ["Signature Hash", c.digitalSignatureHash || "MISSING"],
            ["Ownership Transfers", `${c.historyCount || 0} record(s)`],
          ]);
          const body = document.getElementById("admin-modal-body");
          if (body) {
            const docsHtml = (c.documents || [])
              .map(
                (d) => `
                <div class="cert-doc-row">
                  <div><strong>${esc(d.docName)}</strong><br/><small>${esc(d.docType)}</small></div>
                  <a href="${esc(d.fileUrl)}" target="_blank" rel="noopener" class="admin-btn admin-btn-primary admin-btn-xs">Open PDF</a>
                </div>`
              )
              .join("");
            body.insertAdjacentHTML(
              "beforeend",
              `<div class="verify-check-grid">
                <span class="a-pill ${chk.validUlpinFormat ? "a-pill-ok" : "a-pill-bad"}">${chk.validUlpinFormat ? "14-Char ULPIN Valid" : "Invalid ULPIN Format"}</span>
                <span class="a-pill ${chk.hasCertificateNo ? "a-pill-ok" : "a-pill-bad"}">${chk.hasCertificateNo ? "Cert # Present" : "Missing Cert #"}</span>
                <span class="a-pill ${chk.hasSignatureHash ? "a-pill-ok" : "a-pill-bad"}">${chk.hasSignatureHash ? "SHA-256 Hash Present" : "Missing Signature"}</span>
                <span class="a-pill ${chk.hasDocuments ? "a-pill-ok" : "a-pill-warn"}">${chk.hasDocuments ? `${(c.documents || []).length} Proof Doc(s)` : "No Attached Proof"}</span>
              </div>
              <div class="cert-doc-row" style="margin-top:12px;">
                <div style="display:flex;align-items:center;gap:12px;">
                  <img src="${esc(qrSrc)}" alt="QR ${esc(c.ulpin)}" style="width:68px;height:68px;border:1px solid #c6bba9;border-radius:6px;background:#f8f5ef;padding:3px;" />
                  <div>
                    <strong>Certificate QR Verification</strong><br/>
                    <small>Scan with phone camera or open link to check live DB status.</small><br/>
                    <a href="${esc(verifyHref)}" target="_blank" rel="noopener" class="admin-btn admin-btn-xs" style="margin-top:5px;">Open QR Verify Page</a>
                  </div>
                </div>
              </div>
              <div class="cert-doc-list">
                ${docsHtml || `<div class="cert-doc-row"><div><strong>Official Certificate PDF</strong><br/><small>Includes scannable QR code</small></div><a href="${esc(c.pdfUrl)}" target="_blank" rel="noopener" class="admin-btn admin-btn-primary admin-btn-xs">Open PDF</a></div>`}
              </div>`
            );
          }
        }
      }
    });

    switchSection("overview");

    // Live auto-sync every 15s when tab is visible, no modal open, and not typing in a search box
    setInterval(() => {
      if (document.hidden) return;
      const modal = document.getElementById("admin-detail-modal");
      if (modal && !modal.classList.contains("hidden")) return;
      const activeEl = document.activeElement;
      if (activeEl && (activeEl.tagName === "INPUT" || activeEl.tagName === "SELECT")) return;
      const loader = SECTION_LOADERS[state.section];
      if (loader) {
        Promise.resolve(loader()).catch(() => {});
      }
    }, 15000);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
