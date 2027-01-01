/**
 * Authenticated API client wrapping fetch with Supabase / local Bearer token & PDF downloads.
 */

import { apiUrl, getFreshAccessToken, logoutUser, navigateTo } from "./supabase-client.js?v=57";

export async function apiRequest(path, options = {}) {
  const token = await getFreshAccessToken();
  if (!token) {
    throw new Error("Your session expired. Please sign in again.");
  }

  const headers = {
    ...(options.headers || {}),
    Authorization: `Bearer ${token}`,
  };

  if (options.body && !(options.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(apiUrl(path), {
    ...options,
    headers,
  });

  if (res.status === 401) {
    await logoutUser();
    if (window.location.pathname !== "/") {
      navigateTo("/");
    }
    throw new Error("Session expired. Please sign in again.");
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status}).`);
  }
  return data;
}

export async function downloadAuthenticatedPdf(path, fallbackFilename) {
  const token = await getFreshAccessToken();
  if (!token) {
    throw new Error("Please sign in to download this PDF.");
  }

  const res = await fetch(apiUrl(path), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Failed to generate PDF.");
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
