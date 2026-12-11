import { DEFAULT_SESSION_COOKIE_MAX_AGE, PKCE_COOKIE_PREFIX } from "./config";
import { serializeCookie, type CookieOptions } from "./cookie-utils";
import { fromBase64Url, toBase64Url } from "./encoding";

/** Default base name of the (chunked) sealed session cookie. */
export const SESSION_COOKIE = "hercules_session";
/**
 * Overrides for the session cookie's base name, tried in order. Useful when two
 * apps on one host must keep separate sessions.
 */
const COOKIE_NAME_ENV_VARS = ["HERCULES_AUTH_COOKIE_NAME", "AUTH_COOKIE_NAME"] as const;

/** Base name of the session cookie: the environment override or {@link SESSION_COOKIE}. */
export function sessionCookieBase(): string {
  for (const name of COOKIE_NAME_ENV_VARS) {
    const value = process.env[name];
    if (value) return value;
  }
  return SESSION_COOKIE;
}
/**
 * Password used to derive the session-sealing key. Accepted variable names,
 * tried in order: the canonical `HERCULES_AUTH_*` name, then the unprefixed
 * `AUTH_*` name as a last resort.
 */
const COOKIE_PASSWORD_ENV_VARS = ["HERCULES_AUTH_COOKIE_PASSWORD", "AUTH_COOKIE_PASSWORD"] as const;
/** Minimum password length. */
const MIN_PASSWORD_LENGTH = 32;
/**
 * Max characters per cookie chunk value. Browsers cap a single cookie at ~4 KB
 * including name and attributes, and a sealed session (access + id + refresh
 * tokens) easily exceeds that, so the value is split across `${SESSION_COOKIE}.0`,
 * `.1`, … and reassembled on read.
 */
const MAX_CHUNK_LENGTH = 3072;

const KEY_SALT = new TextEncoder().encode("hercules-auth-tanstack/session/v1");
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * The server-side session sealed into the session cookie. Identity claims are
 * recovered from {@link idToken}/{@link accessToken} on read rather than stored
 * separately, keeping the sealed payload small.
 */
export interface SessionData {
  /** Browser logout generation when sign-in began. Absent before the first logout. */
  logoutGeneration?: string;
  /** OAuth 2.0 access token. Always present. */
  accessToken: string;
  /** OIDC ID token (a JWT), when the provider returns one. */
  idToken?: string;
  /** Refresh token, when the provider issues one (e.g. with `offline_access`). */
  refreshToken?: string;
  /** Absolute access-token expiry, epoch seconds, when known. */
  expiresAt?: number;
}

/**
 * Whether the session's access token has expired. An unknown expiry counts as
 * unexpired — the token is passed through and the provider is the arbiter.
 */
export function isSessionExpired(
  session: SessionData,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  return session.expiresAt !== undefined && session.expiresAt <= nowSeconds;
}

// The AES-GCM key is derived from the password with HKDF and reused for every
// seal/unseal. The password must already be a high-entropy secret (Hercules
// sets a random 256-bit one per app), so it is not stretched; a fixed
// application salt keeps the key cacheable, and per-seal security comes from
// the random IV. The cache is keyed by the password, so a rotated value is
// never sealed or unsealed with the previous one's key.
let cachedKey: { password: string; key: Promise<CryptoKey> } | undefined;

function readPassword(): string {
  for (const name of COOKIE_PASSWORD_ENV_VARS) {
    const value = process.env[name];
    if (!value) continue;
    if (value.length < MIN_PASSWORD_LENGTH) {
      throw new Error(`[auth-tanstack] ${name} must be at least ${MIN_PASSWORD_LENGTH} characters`);
    }
    return value;
  }
  throw new Error(
    `[auth-tanstack] Missing required environment variable: ${COOKIE_PASSWORD_ENV_VARS.join(" or ")}`,
  );
}

function getKey(): Promise<CryptoKey> {
  const password = readPassword();
  if (cachedKey?.password === password) return cachedKey.key;
  const key = crypto.subtle
    .importKey("raw", textEncoder.encode(password), "HKDF", false, ["deriveKey"])
    .then((material) =>
      crypto.subtle.deriveKey(
        { name: "HKDF", hash: "SHA-256", salt: KEY_SALT, info: new Uint8Array() },
        material,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"],
      ),
    )
    .catch((error: unknown) => {
      // Don't cache a failed derivation (e.g. transient crypto error).
      if (cachedKey?.key === key) cachedKey = undefined;
      throw error;
    });
  cachedKey = { password, key };
  return key;
}

/** Seal a session into a versioned, cookie-safe `v1.<iv>.<ciphertext>` string. */
export async function sealSession(data: SessionData): Promise<string> {
  const key = await getKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = textEncoder.encode(JSON.stringify(data));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext),
  );
  return `v1.${toBase64Url(iv)}.${toBase64Url(ciphertext)}`;
}

/** Reverse {@link sealSession}. Returns null for any malformed/tampered value. */
export async function unsealSession(value: string): Promise<SessionData | null> {
  const parts = value.split(".");
  const [version, ivPart, ctPart] = parts;
  if (parts.length !== 3 || version !== "v1" || !ivPart || !ctPart) return null;
  try {
    const key = await getKey();
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64Url(ivPart) },
      key,
      fromBase64Url(ctPart),
    );
    const parsed = JSON.parse(textDecoder.decode(plaintext)) as unknown;
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof (parsed as SessionData).accessToken === "string"
    ) {
      return parsed as SessionData;
    }
    return null;
  } catch {
    return null;
  }
}

/** Each logout starts a new set of chunks, so a delayed response can't overwrite a later login. */
export function sessionChunkName(index: number, generation?: string): string {
  const base = sessionCookieBase();
  return generation ? `${base}.g-${generation}.${index}` : `${base}.${index}`;
}

/** Split a sealed value into cookie-sized chunk values. */
export function chunkValue(value: string): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < value.length; i += MAX_CHUNK_LENGTH) {
    chunks.push(value.slice(i, i + MAX_CHUNK_LENGTH));
  }
  return chunks;
}

/** Session chunks or legacy cookies present on this request that this write replaces. */
export function staleSessionCookieNames(
  existingNames: readonly string[],
  writtenCount: number,
  generation?: string,
): string[] {
  const base = sessionCookieBase();
  const written = new Set(
    Array.from({ length: writtenCount }, (_, i) => sessionChunkName(i, generation)),
  );
  return existingNames.filter((name) => {
    if (name === base) return true; // Legacy single cookie.
    if (!name.startsWith(`${base}.`)) return false;
    const suffix = name.slice(base.length + 1);
    return /^(?:g-[A-Za-z0-9_-]{1,36}\.)?\d+$/.test(suffix) && !written.has(name);
  });
}

/**
 * `Set-Cookie` strings expiring every cookie in `names`. When a `domain` is
 * configured, each name is deleted twice — domain-scoped and host-only —
 * because browsers match deletions on name/path/domain, and a host-only
 * session cookie set before the domain was configured would otherwise
 * survive and keep the user signed in.
 */
function expireCookieHeaders(
  names: readonly string[],
  options: Pick<CookieOptions, "secure" | "sameSite" | "domain" | "path">,
): string[] {
  const hostOnly: CookieOptions = {
    path: options.path ?? "/",
    maxAge: 0,
    ...(options.sameSite ? { sameSite: options.sameSite } : {}),
    ...(options.secure ? { secure: options.secure } : {}),
  };
  return names.flatMap((name) =>
    options.domain
      ? [
          serializeCookie(name, "", { ...hostOnly, domain: options.domain }),
          serializeCookie(name, "", hostOnly),
        ]
      : [serializeCookie(name, "", hostOnly)],
  );
}

/**
 * Serialize a sealed session value into one or more `Set-Cookie` header strings,
 * splitting it across numbered chunks. Any `existingNames` that belonged to a
 * prior (longer) session — or a legacy single cookie — are expired so stale
 * chunks don't linger.
 */
export function serializeSessionCookies(
  value: string,
  options: CookieOptions,
  existingNames: readonly string[] = [],
  generation?: string,
): string[] {
  const chunks = chunkValue(value);
  const headers = chunks.map((chunk, index) =>
    serializeCookie(sessionChunkName(index, generation), chunk, options),
  );

  // Expire stale chunks with the same SameSite/Secure as the fresh write so the
  // deletion is accepted in the same (possibly cross-site) context.
  const stale = staleSessionCookieNames(existingNames, chunks.length, generation);
  headers.push(...expireCookieHeaders(stale, options));

  // When writing domain-scoped chunks, also expire host-only cookies carrying
  // the just-written names (left from before the domain was configured). The
  // Cookie header can't distinguish the two, and browsers send the older
  // host-only cookie first, so it would shadow the fresh session on reads.
  if (options.domain) {
    const existing = new Set(existingNames);
    const shadowed = chunks
      .map((_, index) => sessionChunkName(index, generation))
      .filter((name) => existing.has(name));
    const { path, sameSite, secure } = options;
    headers.push(...expireCookieHeaders(shadowed, { path, sameSite, secure }));
  }
  return headers;
}

/**
 * Read the current generation's chunks first. Earlier SDK versions wrote to the
 * unscoped names; readSession checks the sealed generation before accepting them.
 */
export function deserializeSessionCookies(cookies: Record<string, string>): string | null {
  const generation = logoutGeneration(cookies);
  const scope =
    generation && cookies[sessionChunkName(0, generation)] !== undefined ? generation : undefined;
  const parts: string[] = [];
  for (let i = 0; ; i++) {
    const part = cookies[sessionChunkName(i, scope)];
    if (part === undefined) break;
    parts.push(part);
  }
  return parts.length > 0 ? parts.join("") : (cookies[sessionCookieBase()] ?? null);
}

/**
 * Build logout headers for session chunks, pending sign-ins, and the app login gate.
 *
 * Pass the `secure`/`sameSite` the session was set with so the deletion is
 * honored in the same context — a `SameSite=None; Secure` cookie set for an
 * embedded (cross-site) app is only cleared by a matching delete cookie. When
 * a `domain` is configured, each cookie is deleted both domain-scoped and
 * host-only (see {@link expireCookieHeaders}).
 */
export function clearSessionCookies(
  existingNames: readonly string[],
  options: Pick<CookieOptions, "secure" | "sameSite" | "domain"> = {},
): string[] {
  const headers = expireCookieHeaders(staleSessionCookieNames(existingNames, 0), options);
  // Pending verifiers and the dispatcher gate belong only to this host, even
  // when the app shares its session cookies across subdomains.
  const pending = existingNames.filter((name) => name.startsWith(PKCE_COOKIE_PREFIX));
  headers.push(
    ...expireCookieHeaders(pending, { secure: options.secure, sameSite: options.sameSite }),
  );
  if (existingNames.includes("__Host-hercules_gate")) {
    headers.push(
      ...expireCookieHeaders(["__Host-hercules_gate"], { secure: true, sameSite: "None" }),
    );
  }
  return headers;
}

function logoutGenerationCookieName(): string {
  return `${sessionCookieBase()}_logout`;
}

/** The app's logout marker contains no identity or credentials. */
export function logoutGeneration(cookies: Readonly<Record<string, string>>): string | undefined {
  const value = cookies[logoutGenerationCookieName()];
  if (value === undefined) return undefined;
  // A damaged marker still invalidates legacy sessions. Use a bounded,
  // nonempty generation so the browser can complete a fresh sign-in.
  return /^[A-Za-z0-9_-]{1,36}$/.test(value) ? value : "invalid";
}

export function logoutCookieHeaders(
  existingNames: readonly string[],
  options: Pick<CookieOptions, "secure" | "sameSite" | "domain">,
): string[] {
  const headers = clearSessionCookies(existingNames, options);
  const name = logoutGenerationCookieName();
  if (options.domain && existingNames.includes(name)) {
    // A host cookie from before a shared session domain was configured could
    // shadow the new generation on this host.
    headers.push(
      ...expireCookieHeaders([name], { secure: options.secure, sameSite: options.sameSite }),
    );
  }
  // Only logout writes this cookie. Late callback and refresh responses carry
  // the generation they started with and cannot reset it.
  headers.push(
    serializeCookie(name, crypto.randomUUID(), {
      ...options,
      path: "/",
      httpOnly: true,
      maxAge: DEFAULT_SESSION_COOKIE_MAX_AGE,
    }),
  );
  return headers;
}
