/**
 * 3Dulpin Auth & Splash Page Controller
 * Flow: Splash/Landing -> Login or Register (Supabase Email/Google + Role) -> Dashboard
 */

import {
  initSupabaseClient,
  subscribeAuthState,
  signInEmail,
  registerEmail,
  signInGoogle,
  getAuthMode,
  navigateTo,
  friendlyAuthError,
} from "./supabase-client.js?v=55";
import { apiRequest } from "./api-client.js?v=55";

let authReady = false;
let initPromise = null;
let googleSelectedRole = "Student";
let pendingNewRegistration = false;
let authRequestInFlight = false;

function showScreen(mode) {
  const isRegister = mode === "register";
  switchAuthTab(isRegister ? "register" : "login");
  const focusId = isRegister ? "register-name" : "login-email";
  document.getElementById(focusId)?.focus();
}

function switchAuthTab(tab) {
  const isRegister = tab === "register";
  const tabLogin = document.getElementById("tab-login");
  const tabReg = document.getElementById("tab-register");
  const loginForm = document.getElementById("login-form");
  const regForm = document.getElementById("register-form");

  tabLogin?.classList.toggle("active", !isRegister);
  tabReg?.classList.toggle("active", isRegister);
  tabLogin?.setAttribute("aria-selected", String(!isRegister));
  tabReg?.setAttribute("aria-selected", String(isRegister));

  loginForm?.classList.toggle("hidden", isRegister);
  regForm?.classList.toggle("hidden", !isRegister);

  const visibleForm = isRegister ? regForm : loginForm;
  if (visibleForm) {
    visibleForm.classList.remove("form-crossfade");
    void visibleForm.offsetWidth;
    visibleForm.classList.add("form-crossfade");
  }

  const tabsWrap = tabLogin?.closest(".auth-tabs");
  syncSlidingPill(tabsWrap, isRegister ? tabReg : tabLogin);
  if (isRegister) {
    const regGrid = document.getElementById("register-role-grid");
    syncSlidingPill(regGrid, regGrid?.querySelector(".role-pill.active"));
  }

  const h = document.getElementById("auth-heading");
  const sub = document.getElementById("auth-subheading");
  if (h) h.textContent = isRegister ? "Create Account" : "Welcome Back!";
  if (sub) {
    sub.textContent = isRegister
      ? "Choose your role to register your 3DULPIN account"
      : "Login to continue to your 3DULPIN account";
  }
  clearAlerts();
}

function syncSlidingPill(container, activeEl) {
  if (!container || !activeEl) return;
  let pill = container.querySelector(":scope > .sliding-pill-bg");
  if (!pill) {
    pill = document.createElement("span");
    pill.className = "sliding-pill-bg";
    pill.setAttribute("aria-hidden", "true");
    container.prepend(pill);
  }
  const cRect = container.getBoundingClientRect();
  const aRect = activeEl.getBoundingClientRect();
  if (!aRect.width || !cRect.width) return;
  pill.style.width = `${aRect.width}px`;
  pill.style.height = `${aRect.height}px`;
  pill.style.transform = `translate3d(${aRect.left - cRect.left}px, ${aRect.top - cRect.top}px, 0)`;
}

function shakeField(inputId) {
  const input = document.getElementById(inputId);
  const target = input?.closest(".input-icon") || input;
  if (!target) return;
  target.classList.remove("field-shake");
  void target.offsetWidth;
  target.classList.add("field-shake");
  input?.focus();
}

async function showButtonSuccess(btnId) {
  const btn = document.getElementById(btnId);
  if (!btn) return;
  const label = btn.querySelector(".btn-label");
  btn.classList.add("is-success");
  btn.disabled = true;
  if (label) {
    label.innerHTML = `<svg class="btn-check-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7"/></svg><span>Opening...</span>`;
  }
}

function initCard3DTilt() {
  const card = document.querySelector(".portal-login-card");
  if (!card) return;
  const canTilt =
    window.matchMedia("(pointer: fine) and (min-width: 960px)").matches &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!canTilt) return;

  let raf = 0;
  card.addEventListener("mousemove", (e) => {
    if (card.contains(document.activeElement) && document.activeElement?.tagName === "INPUT") {
      card.style.transform = "";
      return;
    }
    const rect = card.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    const rotY = (px * 4.5).toFixed(2);
    const rotX = (-py * 4.5).toFixed(2);
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      card.style.transform = `perspective(1200px) rotateX(${rotX}deg) rotateY(${rotY}deg)`;
    });
  });
  card.addEventListener("mouseleave", () => {
    cancelAnimationFrame(raf);
    card.style.transform = "";
  });
}

async function animateLoginExit() {
  const shell = document.querySelector(".portal-login-shell");
  if (shell) shell.classList.add("login-exit");
}

function clearAlerts() {
  const errEl = document.getElementById("auth-error");
  const okEl = document.getElementById("auth-success");
  errEl.classList.add("hidden");
  okEl.classList.add("hidden");
}

function showError(msg) {
  const errEl = document.getElementById("auth-error");
  errEl.textContent = msg;
  errEl.classList.remove("hidden");
  document.getElementById("auth-success").classList.add("hidden");
  errEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function showSuccess(msg) {
  const okEl = document.getElementById("auth-success");
  okEl.textContent = msg;
  okEl.classList.remove("hidden");
  document.getElementById("auth-error").classList.add("hidden");
  okEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function setLoading(btnId, loading) {
  const btn = document.getElementById(btnId);
  if (!btn) return;
  btn.disabled = loading;
  const spinner = btn.querySelector(".spinner");
  if (spinner) spinner.classList.toggle("hidden", !loading);
}

function bindRoleGrid(gridId, onSelect) {
  const grid = document.getElementById(gridId);
  if (!grid) return;
  const active = grid.querySelector(".role-pill.active");
  if (active) requestAnimationFrame(() => syncSlidingPill(grid, active));
  grid.querySelectorAll(".role-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      grid.querySelectorAll(".role-pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      syncSlidingPill(grid, pill);
      onSelect(pill.dataset.role);
    });
  });
}

async function ensureAuthReady() {
  if (authReady) return true;
  if (!initPromise) {
    initPromise = initSupabaseClient();
  }
  const res = await initPromise;
  authReady = res.ready;
  return authReady;
}

async function completeLoginRedirect(preloadedProfile = null) {
  try {
    if (preloadedProfile?.role) {
      await animateLoginExit();
      navigateTo("/dashboard");
      return;
    }
    const data = await apiRequest("/api/auth/profile");
    if (data.needsRole || !data.profile?.role) {
      document.getElementById("google-role-modal").classList.remove("hidden");
      return;
    }
    await animateLoginExit();
    navigateTo("/dashboard");
  } catch (err) {
    showError(err.message || "Could not verify profile with backend.");
  }
}

function onReady(fn) {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", fn);
  } else {
    fn();
  }
}

onReady(async () => {
  if (window.lucide) window.lucide.createIcons();

  // Splash & Tab Navigation (bound immediately so buttons always work)
  document.getElementById("topbar-signin-btn")?.addEventListener("click", () => showScreen("login"));
  document.getElementById("enter-login-btn")?.addEventListener("click", () => showScreen("login"));
  document.getElementById("enter-register-btn")?.addEventListener("click", () => showScreen("register"));
  document.getElementById("back-to-splash-btn")?.addEventListener("click", () => showScreen("splash"));
  document.getElementById("tab-login")?.addEventListener("click", () => switchAuthTab("login"));
  document.getElementById("tab-register")?.addEventListener("click", () => switchAuthTab("register"));
  document.getElementById("switch-register-link")?.addEventListener("click", () => switchAuthTab("register"));
  document.getElementById("switch-login-link")?.addEventListener("click", () => switchAuthTab("login"));
  document.getElementById("forgot-pwd-link")?.addEventListener("click", () => {
    showSuccess("Enter your registered email and password, or switch to Register to create an account.");
  });

  const savedEmail = localStorage.getItem("3dulpin-remembered-email");
  if (savedEmail && savedEmail.endsWith("@3dulpin.in")) {
    localStorage.removeItem("3dulpin-remembered-email");
  } else if (savedEmail && document.getElementById("login-email")) {
    document.getElementById("login-email").value = savedEmail;
    const cb = document.getElementById("remember-me-cb");
    if (cb) cb.checked = true;
  }

  initCard3DTilt();
  requestAnimationFrame(() => {
    const tabsWrap = document.querySelector(".auth-tabs");
    syncSlidingPill(tabsWrap, tabsWrap?.querySelector(".auth-tab.active"));
  });
  window.addEventListener("resize", () => {
    const tabsWrap = document.querySelector(".auth-tabs");
    syncSlidingPill(tabsWrap, tabsWrap?.querySelector(".auth-tab.active"));
    const regGrid = document.getElementById("register-role-grid");
    syncSlidingPill(regGrid, regGrid?.querySelector(".role-pill.active"));
  });

  document.querySelectorAll("[data-toggle-pwd]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = document.getElementById(btn.dataset.togglePwd);
      if (!target) return;
      const isPwd = target.type === "password";
      target.type = isPwd ? "text" : "password";
      btn.classList.remove("icon-swap");
      void btn.offsetWidth;
      btn.classList.add("icon-swap");
      btn.innerHTML = `<i data-lucide="${isPwd ? "eye-off" : "eye"}"></i>`;
      if (window.lucide) window.lucide.createIcons();
    });
  });

  bindRoleGrid("register-role-grid", (role) => {
    document.getElementById("register-role").value = role;
  });
  bindRoleGrid("google-role-grid", (role) => {
    googleSelectedRole = role;
  });

  async function handleLoginSubmit(e) {
    if (e) e.preventDefault();
    if (authRequestInFlight) return;
    clearAlerts();

    const email = document.getElementById("login-email").value.trim();
    const password = document.getElementById("login-password").value;
    if (!email || !email.includes("@")) {
      shakeField("login-email");
      showError("Please enter a valid email address.");
      return;
    }
    if (!password || password.length < 6) {
      shakeField("login-password");
      showError("Password must be at least 6 characters.");
      return;
    }

    const cb = document.getElementById("remember-me-cb");
    if (cb?.checked) {
      localStorage.setItem("3dulpin-remembered-email", email);
    } else if (cb) {
      localStorage.removeItem("3dulpin-remembered-email");
    }

    authRequestInFlight = true;
    setLoading("login-submit-btn", true);
    try {
      await ensureAuthReady();
      const loginRes = await signInEmail(email, password);
      showSuccess("Signed in! Opening dashboard...");
      showButtonSuccess("login-submit-btn");
      if (getAuthMode() === "supabase" && loginRes?.session?.access_token) {
        navigateTo("/dashboard");
        return;
      }
      await completeLoginRedirect(loginRes?.profile || null);
    } catch (err) {
      shakeField("login-password");
      showError(friendlyAuthError(err));
    } finally {
      authRequestInFlight = false;
      setLoading("login-submit-btn", false);
    }
  }

  async function handleRegisterSubmit(e) {
    if (e) e.preventDefault();
    if (authRequestInFlight) return;
    clearAlerts();

    const role = document.getElementById("register-role").value;
    const name = document.getElementById("register-name").value.trim();
    const phone = document.getElementById("register-phone").value.trim();
    const email = document.getElementById("register-email").value.trim();
    const password = document.getElementById("register-password").value;

    if (name.length < 2) {
      shakeField("register-name");
      showError("Please enter your full name (at least 2 characters).");
      return;
    }
    if (phone.length < 8) {
      shakeField("register-phone");
      showError("Please enter a valid phone number.");
      return;
    }
    if (!email || !email.includes("@")) {
      shakeField("register-email");
      showError("Please enter a valid email address.");
      return;
    }
    if (password.length < 6) {
      shakeField("register-password");
      showError("Password must be at least 6 characters.");
      return;
    }

    const cb = document.getElementById("remember-me-cb");
    if (cb?.checked) {
      localStorage.setItem("3dulpin-remembered-email", email);
    } else if (cb) {
      localStorage.removeItem("3dulpin-remembered-email");
    }

    authRequestInFlight = true;
    setLoading("register-submit-btn", true);
    pendingNewRegistration = true;
    try {
      await ensureAuthReady();
      await registerEmail(email, password, name, role, phone);
      if (getAuthMode() !== "local") {
        await apiRequest("/api/auth/profile", {
          method: "POST",
          body: JSON.stringify({ name, role, phone }),
        });
      }
      showSuccess("Account created! Opening dashboard...");
      showButtonSuccess("register-submit-btn");
      navigateTo("/dashboard");
    } catch (err) {
      pendingNewRegistration = false;
      shakeField("register-email");
      showError(friendlyAuthError(err));
    } finally {
      authRequestInFlight = false;
      setLoading("register-submit-btn", false);
    }
  }

  // Bind both form submit and button click directly so buttons always respond
  document.getElementById("login-form")?.addEventListener("submit", handleLoginSubmit);
  document.getElementById("login-submit-btn")?.addEventListener("click", (e) => {
    e.preventDefault();
    handleLoginSubmit(e);
  });

  document.getElementById("register-form")?.addEventListener("submit", handleRegisterSubmit);
  document.getElementById("register-submit-btn")?.addEventListener("click", (e) => {
    e.preventDefault();
    handleRegisterSubmit(e);
  });

  // Surface any unexpected client error directly in the alert box
  window.addEventListener("unhandledrejection", (ev) => {
    const msg = ev?.reason?.message || String(ev?.reason || "");
    if (msg) showError(msg);
  });

  // Google Sign-In
  document.getElementById("google-signin-btn")?.addEventListener("click", async () => {
    clearAlerts();
    if (!authReady) {
      const res = await initSupabaseClient();
      authReady = res.ready;
    }
    try {
      pendingNewRegistration = true;
      await signInGoogle();
      pendingNewRegistration = false;
      if (getAuthMode() !== "supabase") {
        await completeLoginRedirect();
      }
    } catch (err) {
      pendingNewRegistration = false;
      showError(friendlyAuthError(err));
    }
  });

  // Save Role after first-time Google Sign-In
  document.getElementById("google-role-save-btn")?.addEventListener("click", async () => {
    const phone = document.getElementById("google-phone").value.trim();
    try {
      await apiRequest("/api/auth/profile", {
        method: "POST",
        body: JSON.stringify({
          role: googleSelectedRole,
          phone,
        }),
      });
      navigateTo("/dashboard");
    } catch (err) {
      showError(err.message);
    }
  });

  // Require explicit login whenever landing on the login page (or complete OAuth callback if returning from Google)
  try {
    localStorage.removeItem("3dulpin_local_session");
    await ensureAuthReady();
    document.getElementById("config-warning-banner")?.classList.add("hidden");
    const isOAuthReturn =
      window.location.hash.includes("access_token=") ||
      window.location.search.includes("code=");
    if (getAuthMode() === "supabase" && isOAuthReturn) {
      subscribeAuthState(async (user) => {
        if (user) {
          await completeLoginRedirect();
        }
      });
    }
  } catch (err) {
    showError(err.message);
  }
});
