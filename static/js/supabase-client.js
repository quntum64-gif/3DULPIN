/**
 * Supabase Web SDK v2 Modular Client for 3Dulpin
 * Uses dynamic ESM import when Supabase credentials are configured in .env,
 * and falls back instantaneously to Local Store JWT mode when blank.
 */

const LOCAL_SESSION_KEY = "3dulpin_local_session";
const PUBLIC_CFG_CACHE_KEY = "3dulpin_public_cfg_v1";

let appConfig = null;
let apiBase = "";
let supabase = null;
let authMode = "local"; // "supabase" | "local"
let sdkPromise = null;

function preloadSupabaseSdk() {
  if (!sdkPromise) {
    sdkPromise = import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm");
  }
  return sdkPromise;
}

export function apiUrl(path) {
  return `${apiBase}${path}`;
}

export async function loadPublicConfig() {
  if (appConfig) return appConfig;

  // Instant 0ms boot from server-inlined safe public config (eliminates /api/public-config round-trip)
  if (typeof window !== "undefined" && window.__3DULPIN_PUBLIC_CONFIG__) {
    apiBase = "";
    appConfig = window.__3DULPIN_PUBLIC_CONFIG__;
    try {
      sessionStorage.setItem(
        PUBLIC_CFG_CACHE_KEY,
        JSON.stringify({ origin: window.location.origin, apiBase, cfg: appConfig })
      );
    } catch (_) {}
    return appConfig;
  }

  // Instant reuse of public config cached during login so / -> /dashboard skips a round-trip
  try {
    const raw = sessionStorage.getItem(PUBLIC_CFG_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.cfg && parsed.origin === window.location.origin) {
        apiBase = parsed.apiBase || "";
        appConfig = parsed.cfg;
        return appConfig;
      }
    }
  } catch (_) {}

  const candidates = [""];
  if (window.location.port !== "5000" && (window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost")) {
    candidates.push("http://127.0.0.1:5000", "http://localhost:5000");
  }

  let lastStatus = "";
  for (const base of candidates) {
    try {
      const res = await fetch(`${base}/api/public-config`);
      if (res.ok) {
        apiBase = base;
        appConfig = await res.json();
        try {
          sessionStorage.setItem(
            PUBLIC_CFG_CACHE_KEY,
            JSON.stringify({ origin: window.location.origin, apiBase, cfg: appConfig })
          );
        } catch (_) {}
        return appConfig;
      }
      lastStatus = `HTTP ${res.status}`;
    } catch (err) {
      lastStatus = err?.message || "network error";
    }
  }

  throw new Error(
    `Cannot reach Flask backend (${lastStatus}). Start it with 'python app.py' and open http://localhost:5000.`
  );
}

export async function initSupabaseClient() {
  // Fetch public config and Supabase ESM SDK in parallel (cuts cold auth boot time in half)
  const sdkLoad = preloadSupabaseSdk().catch(() => null);
  const cfg = await loadPublicConfig();
  const useSupabase = Boolean(cfg.supabaseConfigured && cfg.supabaseStatus?.initialized);

  if (!useSupabase) {
    authMode = "local";
    return { ready: true, mode: "local", config: cfg };
  }

  const mod = (await sdkLoad) || (await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm"));
  const { createClient } = mod;

  supabase = createClient(cfg.supabase.url, cfg.supabase.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  authMode = "supabase";

  return { ready: true, mode: "supabase", config: cfg, supabase };
}

export function getAuthMode() {
  return authMode;
}

function getLocalSession() {
  try {
    const raw = localStorage.getItem(LOCAL_SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function setLocalSession(session) {
  localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(session));
}

// Restore transferred local session when redirected from file:// or Live Server (:5500)
(function consumeHashSession() {
  try {
    if (window.location.hash && window.location.hash.startsWith("#session=")) {
      const encoded = window.location.hash.slice("#session=".length);
      const jsonStr = decodeURIComponent(escape(atob(encoded)));
      const parsed = JSON.parse(jsonStr);
      if (parsed && parsed.token) {
        localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(parsed));
      }
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  } catch (_) {}
})();

export function navigateTo(path) {
  const base =
    apiBase ||
    (window.location.protocol === "file:" || (window.location.port && window.location.port !== "5000")
      ? "http://127.0.0.1:5000"
      : "");
  let target = `${base}${path}`;
  if (base) {
    const session = getLocalSession();
    if (session && session.token && path === "/dashboard") {
      try {
        const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(session))));
        target += `#session=${encoded}`;
      } catch (_) {}
    }
  }
  window.location.href = target;
}

export async function getFreshAccessToken() {
  if (authMode === "local") {
    return getLocalSession()?.token || null;
  }
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data?.session?.access_token || null;
}

export const getFreshIdToken = getFreshAccessToken;

export async function signInEmail(email, password) {
  if (authMode === "local") {
    const res = await fetch(apiUrl("/api/auth/local/login"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (res.status === 404) {
      throw new Error("Server routes updated: please stop (Ctrl+C) and restart 'python app.py'.");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Sign in failed.");
    setLocalSession(data);
    return { user: data.user, profile: data.profile };
  }

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

export async function registerEmail(email, password, displayName, role = "Student", phone = "") {
  if (authMode === "local") {
    const res = await fetch(apiUrl("/api/auth/local/register"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, name: displayName, role, phone }),
    });
    if (res.status === 404) {
      throw new Error("Server routes updated: please stop (Ctrl+C) and restart 'python app.py'.");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Registration failed.");
    setLocalSession(data);
    return { user: data.user, profile: data.profile };
  }

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: {
        name: displayName,
        role,
        phone,
      },
    },
  });
  if (error) throw error;
  if (!data?.session) {
    throw new Error(
      "Account created in Supabase! Please confirm your email address, or disable 'Confirm email' in Supabase Auth settings for instant login."
    );
  }
  return data;
}

export async function signInGoogle() {
  if (authMode === "local") {
    throw new Error(
      "Google Sign-In requires Supabase keys in .env. Use Email & Password Login/Register right now, or add Supabase keys to .env."
    );
  }
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${window.location.origin}/`,
    },
  });
  if (error) throw error;
  return data;
}

export async function logoutUser() {
  localStorage.removeItem(LOCAL_SESSION_KEY);
  if (supabase) {
    await supabase.auth.signOut().catch(() => {});
  }
}

export function subscribeAuthState(callback) {
  if (authMode === "local") {
    const session = getLocalSession();
    Promise.resolve().then(() => callback(session?.user || null));
    return () => {};
  }
  if (!supabase) return () => {};
  let lastUid = "__init__";
  const emit = (user) => {
    const uid = user?.id || null;
    if (uid === lastUid) return;
    lastUid = uid;
    callback(user || null);
  };
  supabase.auth.getSession().then(({ data }) => {
    emit(data?.session?.user || null);
  });
  const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
    emit(session?.user || null);
  });
  return () => sub?.subscription?.unsubscribe?.();
}

export async function uploadFilesToStorage(fileList, folder) {
  if (!fileList || !fileList.length) return [];

  if (authMode === "local") {
    const token = await getFreshAccessToken();
    if (!token) throw new Error("Sign in required to upload files.");
    const form = new FormData();
    form.append("folder", folder);
    for (const file of Array.from(fileList)) {
      form.append("files", file);
    }
    const res = await fetch(apiUrl("/api/auth/local/upload"), {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "File upload failed.");
    return data.urls || [];
  }

  if (!supabase) {
    throw new Error("Supabase Storage is not ready or user is signed out.");
  }

  const { data: sessData } = await supabase.auth.getSession();
  const user = sessData?.session?.user;
  if (!user) {
    throw new Error("Sign in required to upload files to Supabase Storage.");
  }

  const cleanFolder = String(folder || "files").toLowerCase().trim();
  const isPrivateDoc = ["documents", "document", "deeds", "ulpin", "certificates", "land_docs", "land-documents"].includes(cleanFolder);

  // Private ULPIN deeds/certificates always go through backend to receive signed URLs
  if (isPrivateDoc) {
    const token = sessData.session.access_token;
    const form = new FormData();
    form.append("folder", cleanFolder);
    for (const file of Array.from(fileList)) {
      form.append("files", file);
    }
    const res = await fetch(apiUrl("/api/auth/upload"), {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Document upload failed.");
    return data.urls || [];
  }

  const bucket = appConfig?.supabase?.mediaBucket || appConfig?.supabase?.storageBucket || "3dulpin-media";
  const urls = [];
  for (const file of Array.from(fileList)) {
    const safeName = `${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
    const filePath = `${cleanFolder}/${user.id}/${safeName}`;
    const { error } = await supabase.storage.from(bucket).upload(filePath, file, {
      upsert: true,
    });
    if (error) {
      // Fallback to authenticated backend Storage upload if browser policy blocks
      const token = sessData.session.access_token;
      const form = new FormData();
      form.append("folder", folder);
      form.append("files", file);
      const res = await fetch(apiUrl("/api/auth/upload"), {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.urls?.length) {
        throw new Error(data.error || error.message || "Supabase upload failed.");
      }
      urls.push(...data.urls);
      continue;
    }
    const { data: pubData } = supabase.storage.from(bucket).getPublicUrl(filePath);
    if (pubData?.publicUrl) urls.push(pubData.publicUrl);
  }
  return urls;
}

export function friendlyAuthError(err) {
  const msg = String(err?.message || "");
  const lower = msg.toLowerCase();
  if (lower.includes("invalid login credentials")) {
    return "Invalid email or password. Please check and try again.";
  }
  if (lower.includes("user already registered") || lower.includes("already exists")) {
    return "An account with this email already exists. Try logging in.";
  }
  if (lower.includes("email not confirmed")) {
    return "Please confirm your email link before signing in.";
  }
  if (lower.includes("password should be at least")) {
    return "Password should be at least 6 characters long.";
  }
  if (lower.includes("network")) {
    return "Network error. Check your internet connection.";
  }
  return msg || "Authentication failed. Please try again.";
}
