import { friendlyErrorMessage } from "@/utils/userFacingError";

const API_URL = (process.env.EXPO_PUBLIC_API_URL || "http://localhost:3000").replace(/\/$/, "");
const DEFAULT_TIMEOUT_MS = 15000;
const REFRESH_EARLY_MS = 60_000;
const REFRESH_RETRY_MS = 30_000;

function fallbackHttpError(status: number): string {
  if (status === 401) return "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
  if (status === 403) return "Bạn không có quyền thực hiện thao tác này.";
  if (status === 404) return "Máy chủ chưa hỗ trợ thao tác này. Vui lòng liên hệ quản trị viên.";
  if (status === 413) return "Dữ liệu hoặc ảnh quá lớn. Vui lòng chọn ảnh nhỏ hơn rồi thử lại.";
  if (status >= 500) return "Máy chủ đang gặp sự cố. Vui lòng thử lại sau.";
  return `Máy chủ từ chối yêu cầu (mã ${status}). Vui lòng kiểm tra thông tin rồi thử lại.`;
}

let accessToken: string | null = null;
let refreshPromise: Promise<string | null> | null = null;
let persistAccessToken: ((token: string) => Promise<void>) | null = null;
let authExpiredHandler: (() => void) | null = null;
let authExpiredNotified = false;
let tokenRefreshTimer: ReturnType<typeof setTimeout> | null = null;
const accessTokenListeners = new Set<(token: string | null) => void>();

function getTokenExpiryMs(token: string) {
  const payloadSegment = token.split(".")[1];
  if (!payloadSegment) return null;

  try {
    const base64 = payloadSegment.replace(/-/g, "+").replace(/_/g, "/");
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const bytes: number[] = [];
    let buffer = 0;
    let bits = 0;
    for (const character of base64) {
      if (character === "=") break;
      const value = alphabet.indexOf(character);
      if (value < 0) return null;
      buffer = (buffer << 6) | value;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        bytes.push((buffer >> bits) & 0xff);
        buffer &= (1 << bits) - 1;
      }
    }

    const json = decodeURIComponent(bytes.map((byte) => `%${byte.toString(16).padStart(2, "0")}`).join(""));
    const claims = JSON.parse(json) as { exp?: unknown };
    const expirySeconds = typeof claims.exp === "number" ? claims.exp : Number(claims.exp);
    return Number.isFinite(expirySeconds) && expirySeconds > 0 ? expirySeconds * 1000 : null;
  } catch {
    return null;
  }
}

function scheduleTokenRefresh(token: string | null, retryDelayMs?: number) {
  if (tokenRefreshTimer) clearTimeout(tokenRefreshTimer);
  tokenRefreshTimer = null;
  if (!token) return;

  const expiryMs = getTokenExpiryMs(token);
  if (expiryMs === null) return;
  const delayMs = retryDelayMs ?? Math.max(0, expiryMs - Date.now() - REFRESH_EARLY_MS);
  tokenRefreshTimer = setTimeout(() => {
    tokenRefreshTimer = null;
    if (accessToken !== token) return;
    void refreshAccessToken().then((refreshedToken) => {
      if (!refreshedToken && accessToken === token) scheduleTokenRefresh(token, REFRESH_RETRY_MS);
    });
  }, delayMs);
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(friendlyErrorMessage(message, status === 0 || status === 408
      ? "Không thể kết nối. Hãy kiểm tra mạng rồi thử lại."
      : status >= 500 ? "Hệ thống đang bận. Vui lòng thử lại sau."
      : "Không thể thực hiện yêu cầu. Vui lòng thử lại."));
    this.name = "ApiError";
  }
}

export function setApiAccessToken(token: string | null) {
  const changed = accessToken !== token;
  accessToken = token;
  scheduleTokenRefresh(token);
  if (token) authExpiredNotified = false;
  if (changed) accessTokenListeners.forEach((listener) => listener(token));
}

export function getApiAccessToken() {
  return accessToken;
}

export function setApiTokenPersister(persister: (token: string) => Promise<void>) {
  persistAccessToken = persister;
}

export function subscribeToApiAccessToken(listener: (token: string | null) => void) {
  accessTokenListeners.add(listener);
  return () => accessTokenListeners.delete(listener);
}

export function setApiAuthExpiredHandler(handler: (() => void) | null) {
  authExpiredHandler = handler;
}

function notifyAuthExpired() {
  if (authExpiredNotified) return;
  authExpiredNotified = true;
  setApiAccessToken(null);
  try {
    authExpiredHandler?.();
  } catch {
    // Session invalidation must not interrupt the failed API request.
  }
}

async function parsePayload(response: Response) {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    if (!response.ok) return {};
    throw new ApiError("Hệ thống đang bận. Vui lòng thử lại sau.", response.status);
  }
}

async function refreshAccessToken() {
  if (refreshPromise) return refreshPromise;
  const tokenAtRefreshStart = accessToken;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  refreshPromise = (async () => {
    try {
      const response = await fetch(API_URL + "/api/v1/auth/refresh-token", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: "{}",
        signal: controller.signal,
      });
      if (!response.ok) {
        if (
          (response.status === 400 || response.status === 401 || response.status === 403)
          && tokenAtRefreshStart
          && accessToken === tokenAtRefreshStart
        ) {
          notifyAuthExpired();
        }
        return null;
      }
      const payload = await parsePayload(response);
      const token = typeof payload.accessToken === "string" ? payload.accessToken : null;
      if (!token) {
        if (tokenAtRefreshStart && accessToken === tokenAtRefreshStart) notifyAuthExpired();
        return null;
      }
      setApiAccessToken(token);
      try {
        await persistAccessToken?.(token);
      } catch {
        // Keep the fresh token in memory so the request can still be retried.
      }
      return token;
    } catch (cause) {
      if (cause instanceof ApiError && tokenAtRefreshStart && accessToken === tokenAtRefreshStart) {
        notifyAuthExpired();
      }
      return null;
    } finally {
      clearTimeout(timeout);
    }
  })().finally(() => { refreshPromise = null; });
  return refreshPromise;
}

export async function apiRequest<T>(path: string, options: RequestInit & { timeoutMs?: number } = {}, hasRetried = false): Promise<T> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, ...requestOptions } = options;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const abort = () => controller.abort();
  if (options.signal?.aborted) controller.abort();
  else options.signal?.addEventListener("abort", abort, { once: true });
  let response: Response;
  let payload: Record<string, unknown>;
  try {
    response = await fetch(API_URL + path, {
      ...requestOptions,
      signal: controller.signal,
      credentials: "include",
      headers: {
        Accept: "application/json",
        ...(options.body && !(options.body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...options.headers,
      },
    });
    payload = await parsePayload(response);
  } catch (cause) {
    if (controller.signal.aborted) throw new ApiError("Kết nối quá thời gian. Vui lòng kiểm tra mạng và thử lại.", 408);
    if (cause instanceof ApiError) throw cause;
    throw new ApiError("Không thể kết nối. Hãy kiểm tra mạng rồi thử lại.", 0);
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener("abort", abort);
  }

  if (response.status === 401 && !hasRetried && !path.includes("/auth/login") && !path.includes("/auth/refresh-token")) {
    const refreshedToken = await refreshAccessToken();
    if (refreshedToken) return apiRequest<T>(path, options, true);
  }

  if (!response.ok) {
    throw new ApiError(
      typeof payload.message === "string" ? payload.message : fallbackHttpError(response.status),
      response.status,
      typeof payload.code === "string" ? payload.code : undefined,
    );
  }
  return payload as T;
}

export async function apiPostWithUploadProgress<T>(path: string, body: string, onProgress: (fraction: number) => void, hasRetried = false): Promise<T> {
  const { status, payload } = await new Promise<{ status: number; payload: Record<string, unknown> }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", API_URL + path);
    xhr.withCredentials = true;
    xhr.timeout = 300000;
    xhr.setRequestHeader("Accept", "application/json");
    xhr.setRequestHeader("Content-Type", "application/json");
    if (accessToken) xhr.setRequestHeader("Authorization", `Bearer ${accessToken}`);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(Math.min(1, event.loaded / event.total));
    };
    xhr.onerror = () => reject(new ApiError("Không thể kết nối. Hãy kiểm tra mạng rồi thử lại.", 0));
    xhr.onabort = () => reject(new ApiError("Đã dừng tải tệp. Vui lòng thử lại.", 0));
    xhr.ontimeout = () => reject(new ApiError("Kết nối quá thời gian. Vui lòng thử lại.", 408));
    xhr.onload = () => {
      try {
        const parsed: unknown = xhr.responseText ? JSON.parse(xhr.responseText) : {};
        resolve({ status: xhr.status, payload: parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {} });
      } catch {
        if (xhr.status < 200 || xhr.status >= 300) {
          resolve({ status: xhr.status, payload: {} });
        } else {
          reject(new ApiError("Hệ thống đang bận. Vui lòng thử lại sau.", xhr.status));
        }
      }
    };
    xhr.send(body);
  });

  if (status === 401 && !hasRetried) {
    const refreshedToken = await refreshAccessToken();
    if (refreshedToken) return apiPostWithUploadProgress<T>(path, body, onProgress, true);
  }
  if (status < 200 || status >= 300) {
    throw new ApiError(typeof payload.message === "string" ? payload.message : fallbackHttpError(status), status);
  }
  return payload as T;
}

export const apiConfig = { baseUrl: API_URL };
