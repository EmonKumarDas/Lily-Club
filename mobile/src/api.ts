import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  firebaseApiDispatch,
  forceLocalFirebaseLogout,
  isAuthRevokedError,
  isPermissionDeniedError,
  verifySessionIntegrity,
} from './firebaseBackend';

export const DEFAULT_SERVER_URL = 'firebase://lily-4149d';
const KEY_SERVER_URL = 'lily_mobile_server_url';
const KEY_AUTH_TOKEN = 'lily_mobile_auth_token';
export const CLIENT_APP_VERSION = '1.0.0';

let onUnauthorizedHandler: ((reason?: string) => void) | null = null;
export function setOnUnauthorizedHandler(handler: ((reason?: string) => void) | null): void {
  onUnauthorizedHandler = handler;
}

export class ApiError extends Error {
  status: number;
  isOffline: boolean;
  code?: string;
  data?: any;
  constructor(
    message: string,
    opts: { status?: number; isOffline?: boolean; code?: string; data?: any } = {}
  ) {
    super(message);
    this.status = opts.status || 0;
    this.isOffline = Boolean(opts.isOffline);
    this.code = opts.code;
    this.data = opts.data;
  }
}

export async function getServerUrl(): Promise<string> {
  return DEFAULT_SERVER_URL;
}

export async function setServerUrl(url: string): Promise<void> {
  await AsyncStorage.setItem(KEY_SERVER_URL, url.trim());
}

export async function getAuthToken(): Promise<string | null> {
  return AsyncStorage.getItem(KEY_AUTH_TOKEN);
}

export async function setAuthToken(token: string | null): Promise<void> {
  if (token) {
    await AsyncStorage.setItem(KEY_AUTH_TOKEN, token);
  } else {
    await AsyncStorage.removeItem(KEY_AUTH_TOKEN);
  }
}

export async function clearAllMobileCachedData(): Promise<void> {
  const keys = await AsyncStorage.getAllKeys();
  const removable = keys.filter((k) => k !== 'lily_mobile_theme' && k !== KEY_SERVER_URL);
  if (removable.length > 0) {
    await AsyncStorage.multiRemove(removable);
  }
}

export function generateIdempotencyKey(prefix = 'mob'): string {
  const rand = Math.random().toString(36).slice(2, 12);
  return `${prefix}-${Date.now()}-${rand}`;
}

export async function apiFetch<T = any>(
  endpoint: string,
  options: RequestInit & { idempotencyKey?: string } = {},
  _timeoutMs = 30000
): Promise<T> {
  try {
    return await firebaseApiDispatch<T>(endpoint, options);
  } catch (err: any) {
    if (err instanceof ApiError) throw err;
    let status = Number(err?.status || (isAuthRevokedError(err) ? 401 : 400));
    let reason: string | undefined;

    if (status !== 401 && isPermissionDeniedError(err)) {
      const check = await verifySessionIntegrity({ requireExistingUserDoc: true });
      if (!check.valid) {
        status = 401;
        reason = check.reason;
      }
    } else if (status === 401) {
      await forceLocalFirebaseLogout();
    }

    if (status === 401) {
      await setAuthToken(null);
      onUnauthorizedHandler?.(reason);
    }
    throw new ApiError(err?.message || 'Firebase request failed', {
      status,
      code: err?.code,
      isOffline: err?.code === 'unavailable' || err?.code === 'auth/network-request-failed',
    });
  }
}
