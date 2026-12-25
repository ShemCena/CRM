import dns from "node:dns/promises";
import net from "node:net";
import { badRequest } from "@/lib/errors";

const BLOCKED_EXACT_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata",
]);

const BLOCKED_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".localdomain",
  ".home.arpa",
];

function ipv4ToUint32(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) {
    return null;
  }
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) {
      return null;
    }
    num = (num * 256) + octet;
  }
  return num >>> 0;
}

function inCidr4(ipNum: number, base: number, prefixBits: number): boolean {
  const mask = prefixBits === 0 ? 0 : (0xffffffff << (32 - prefixBits)) >>> 0;
  return (ipNum & mask) === (base & mask);
}

function isPrivateOrReservedIpv4Num(ipNum: number): boolean {
  return (
    inCidr4(ipNum, 0x00000000, 8) || // 0.0.0.0/8 (this network)
    inCidr4(ipNum, 0x0a000000, 8) || // 10.0.0.0/8 (RFC 1918)
    inCidr4(ipNum, 0x64400000, 10) || // 100.64.0.0/10 (CGNAT)
    inCidr4(ipNum, 0x7f000000, 8) || // 127.0.0.0/8 (loopback)
    inCidr4(ipNum, 0xa9fe0000, 16) || // 169.254.0.0/16 (link-local / cloud metadata)
    inCidr4(ipNum, 0xac100000, 12) || // 172.16.0.0/12 (RFC 1918)
    inCidr4(ipNum, 0xc0000000, 24) || // 192.0.0.0/24 (IETF protocol assignments)
    inCidr4(ipNum, 0xc0000200, 24) || // 192.0.2.0/24 (TEST-NET-1)
    inCidr4(ipNum, 0xc0a80000, 16) || // 192.168.0.0/16 (RFC 1918)
    inCidr4(ipNum, 0xc6120000, 15) || // 198.18.0.0/15 (benchmarking)
    inCidr4(ipNum, 0xc6336400, 24) || // 198.51.100.0/24 (TEST-NET-2)
    inCidr4(ipNum, 0xcb007100, 24) || // 203.0.113.0/24 (TEST-NET-3)
    inCidr4(ipNum, 0xe0000000, 4) || // 224.0.0.0/4 (multicast)
    inCidr4(ipNum, 0xf0000000, 4) // 240.0.0.0/4 (reserved + 255.255.255.255)
  );
}

function parseIpv6Hextets(raw: string): number[] | null {
  const withoutZone = raw.split("%")[0] ?? "";
  let working = withoutZone.toLowerCase();

  // Convert trailing dotted-quad IPv4 (e.g. ::ffff:127.0.0.1) into 2 hextets.
  const lastColon = working.lastIndexOf(":");
  if (lastColon !== -1 && working.slice(lastColon + 1).includes(".")) {
    const v4Part = working.slice(lastColon + 1);
    const v4Num = ipv4ToUint32(v4Part);
    if (v4Num === null) {
      return null;
    }
    const hi = ((v4Num >>> 16) & 0xffff).toString(16);
    const lo = (v4Num & 0xffff).toString(16);
    working = `${working.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = working.split("::");
  if (halves.length > 2) {
    return null;
  }

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const parts = side.split(":");
    const out: number[] = [];
    for (const part of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) {
        return null;
      }
      out.push(Number.parseInt(part, 16));
    }
    return out;
  };

  if (halves.length === 1) {
    const groups = parseSide(halves[0]!);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseSide(halves[0]!);
  const right = parseSide(halves[1]!);
  if (!left || !right) {
    return null;
  }
  const missing = 8 - (left.length + right.length);
  if (missing < 1) {
    return null;
  }
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const hextets = parseIpv6Hextets(ip);
  if (!hextets) {
    return true;
  }

  const [h0, h1, h2, h3, h4, h5, h6, h7] = hextets as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];

  // :: (unspecified) and ::1 (loopback)
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) {
    if (h6 === 0 && (h7 === 0 || h7 === 1)) {
      return true;
    }
    // IPv4-compatible IPv6 ::/96
    const embeddedV4 = ((h6 << 16) | h7) >>> 0;
    return isPrivateOrReservedIpv4Num(embeddedV4);
  }

  // IPv4-mapped IPv6 ::ffff:0:0/96
  if (
    h0 === 0 &&
    h1 === 0 &&
    h2 === 0 &&
    h3 === 0 &&
    h4 === 0 &&
    h5 === 0xffff
  ) {
    const embeddedV4 = ((h6 << 16) | h7) >>> 0;
    return isPrivateOrReservedIpv4Num(embeddedV4);
  }

  // NAT64 64:ff9b::/96 and 64:ff9b:1::/48
  if (h0 === 0x0064 && h1 === 0xff9b && (h2 === 0 || h2 === 1)) {
    const embeddedV4 = ((h6 << 16) | h7) >>> 0;
    return isPrivateOrReservedIpv4Num(embeddedV4);
  }

  // 6to4 2002::/16 (embeds IPv4 in h1, h2)
  if (h0 === 0x2002) {
    const embeddedV4 = ((h1 << 16) | h2) >>> 0;
    if (isPrivateOrReservedIpv4Num(embeddedV4)) {
      return true;
    }
  }

  // Teredo 2001::/32
  if (h0 === 0x2001 && h1 === 0x0000) {
    return true;
  }

  // Documentation 2001:db8::/32
  if (h0 === 0x2001 && h1 === 0x0db8) {
    return true;
  }

  // Benchmarking 2001:2::/48
  if (h0 === 0x2001 && h1 === 0x0002 && h2 === 0x0000) {
    return true;
  }

  // Unique Local Addresses fc00::/7
  if ((h0 & 0xfe00) === 0xfc00) {
    return true;
  }

  // Link-local fe80::/10 and deprecated site-local fec0::/10
  if ((h0 & 0xffc0) === 0xfe80 || (h0 & 0xffc0) === 0xfec0) {
    return true;
  }

  // Multicast ff00::/8
  if ((h0 & 0xff00) === 0xff00) {
    return true;
  }

  return false;
}

/**
 * Returns true if the IP address is loopback, private, link-local, CGNAT,
 * multicast, documentation, or otherwise non-routable on the public internet.
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const normalized = rawIp.trim().replace(/^\[|\]$/g, "").split("%")[0] ?? "";
  const kind = net.isIP(normalized);
  if (kind === 4) {
    const v4 = ipv4ToUint32(normalized);
    return v4 === null || isPrivateOrReservedIpv4Num(v4);
  }
  if (kind === 6) {
    return isPrivateOrReservedIpv6(normalized);
  }
  return true;
}

export interface SafeWebhookResolution {
  url: URL;
  resolvedIps: string[];
}

/**
 * Validates that a webhook URL uses HTTPS, targets a public hostname, and
 * resolves exclusively to public, non-reserved IP addresses.
 */
export async function assertSafeWebhookUrl(
  rawUrl: string,
): Promise<SafeWebhookResolution> {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw badRequest("Invalid webhook URL", "UNSAFE_WEBHOOK_URL");
  }

  if (url.protocol !== "https:") {
    throw badRequest("Webhook URL must use https://", "UNSAFE_WEBHOOK_URL");
  }
  if (url.username || url.password) {
    throw badRequest(
      "Webhook URL must not contain embedded credentials",
      "UNSAFE_WEBHOOK_URL",
    );
  }

  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  if (!host) {
    throw badRequest("Webhook URL must include a valid host", "UNSAFE_WEBHOOK_URL");
  }

  if (
    BLOCKED_EXACT_HOSTNAMES.has(host) ||
    BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
  ) {
    throw badRequest(
      "Webhook URL targets a restricted internal hostname",
      "UNSAFE_WEBHOOK_URL",
    );
  }

  if (net.isIP(host) !== 0) {
    if (isPrivateOrReservedIp(host)) {
      throw badRequest(
        "Webhook URL targets a private or reserved IP address",
        "UNSAFE_WEBHOOK_URL",
      );
    }
    return { url, resolvedIps: [host] };
  }

  if (!host.includes(".")) {
    throw badRequest(
      "Webhook URL hostname must be a fully qualified domain name",
      "UNSAFE_WEBHOOK_URL",
    );
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await dns.lookup(host, { all: true });
  } catch {
    throw badRequest(
      "Webhook hostname could not be resolved",
      "UNSAFE_WEBHOOK_URL",
    );
  }

  if (records.length === 0) {
    throw badRequest(
      "Webhook hostname resolved to no IP addresses",
      "UNSAFE_WEBHOOK_URL",
    );
  }

  const resolvedIps: string[] = [];
  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw badRequest(
        "Webhook hostname resolves to a private or reserved IP address",
        "UNSAFE_WEBHOOK_URL",
      );
    }
    resolvedIps.push(record.address);
  }

  return { url, resolvedIps };
}

/**
 * Re-validates DNS/IP resolution immediately before dispatch and disables
 * HTTP redirects so an endpoint cannot redirect onto internal hosts.
 */
export async function safeWebhookFetch(
  rawUrl: string,
  init: RequestInit = {},
): Promise<Response> {
  const { url } = await assertSafeWebhookUrl(rawUrl);
  return fetch(url.toString(), {
    ...init,
    redirect: "error",
  });
}
