// Web Crypto AES-256-GCM envelope encryption for outbound webhook signing secrets (FD-005).
// Uses single KEK in F0-F3 with KeyProvider DI seam for F4 KMS/HSM multi-KEK rotation.

const IV_LENGTH_BYTES = 12;
const KEY_LENGTH_BYTES = 32;
const TAG_LENGTH_BITS = 128;

export interface SecretBoxContext {
  tenantId: string;
  endpointId: string;
  keyVersion: number;
}

export interface KeyProvider {
  getKey(version: number): Promise<CryptoKey>;
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(input: string): Uint8Array {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (normalized.length % 4)) % 4;
  const binary = atob(normalized + "=".repeat(padLen));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function decodeKekBytes(rawKek: string): Uint8Array {
  const trimmed = rawKek.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return hexToBytes(trimmed);
  }
  const decoded = base64UrlToBytes(trimmed);
  if (decoded.length !== KEY_LENGTH_BYTES) {
    throw new Error("WEBHOOK_SIGNING_KEK must decode to exactly 32 bytes");
  }
  return decoded;
}

export function createStaticKeyProvider(
  keysByVersion: Record<number, string>,
): KeyProvider {
  const cache = new Map<number, Promise<CryptoKey>>();
  return {
    getKey(version: number): Promise<CryptoKey> {
      const cached = cache.get(version);
      if (cached) return cached;
      const raw = keysByVersion[version];
      if (!raw) {
        return Promise.reject(new Error(`KEK version ${version} unavailable`));
      }
      const imported = crypto.subtle.importKey(
        "raw",
        toArrayBuffer(decodeKekBytes(raw)),
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"],
      );
      cache.set(version, imported);
      return imported;
    },
  };
}

function buildAad(ctx: SecretBoxContext): ArrayBuffer {
  return toArrayBuffer(
    new TextEncoder().encode(`${ctx.tenantId}:${ctx.endpointId}:v${ctx.keyVersion}`),
  );
}

export async function sealSecret(
  plaintext: string,
  ctx: SecretBoxContext,
  keyProvider: KeyProvider,
): Promise<string> {
  const kek = await keyProvider.getKey(ctx.keyVersion);
  const iv = new Uint8Array(IV_LENGTH_BYTES);
  crypto.getRandomValues(iv);
  const cipher = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: toArrayBuffer(iv),
      additionalData: buildAad(ctx),
      tagLength: TAG_LENGTH_BITS,
    },
    kek,
    toArrayBuffer(new TextEncoder().encode(plaintext)),
  );
  return `v${ctx.keyVersion}.${bytesToBase64Url(iv)}.${bytesToBase64Url(new Uint8Array(cipher))}`;
}

export async function openSecret(
  envelope: string,
  ctx: SecretBoxContext,
  keyProvider: KeyProvider,
): Promise<string> {
  const parts = envelope.split(".");
  if (parts.length !== 3 || parts[0] !== `v${ctx.keyVersion}`) {
    throw new Error("Invalid secret envelope or key version mismatch");
  }
  const kek = await keyProvider.getKey(ctx.keyVersion);
  const iv = base64UrlToBytes(parts[1]!);
  const cipherBytes = base64UrlToBytes(parts[2]!);
  const plain = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: toArrayBuffer(iv),
      additionalData: buildAad(ctx),
      tagLength: TAG_LENGTH_BITS,
    },
    kek,
    toArrayBuffer(cipherBytes),
  );
  return new TextDecoder().decode(plain);
}
