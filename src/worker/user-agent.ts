import type { DeviceType, OsName } from "../shared/contract";

/**
 * User-Agent classification for scan rows.
 *
 * Deliberately a handful of regex tests rather than a parsing library: the
 * redirect path runs inside the Workers free tier's 10 ms CPU budget, and the
 * stats only need coarse buckets.
 */

/** User-Agents longer than this are cut before matching, to bound the work. */
const MAX_USER_AGENT_LENGTH = 512;

/**
 * Crawlers, link-preview fetchers, monitors and HTTP libraries.
 *
 * `bot` is not matched after `cu`, because CUBOT is a phone brand. In-app
 * browsers (Facebook, Instagram, LinkedIn, Twitter, Snapchat, Line) carry the
 * app's name in a real person's User-Agent, so only the fetchers' own tokens
 * are listed, never the bare app names.
 */
const BOT_PATTERN = new RegExp(
  [
    "(?<!cu)bot",
    "crawl",
    "spider",
    "slurp",
    "preview",
    "scrape",
    "facebookexternalhit",
    "facebookcatalog",
    "meta-externalagent",
    "meta-externalfetcher",
    "whatsapp/",
    "slack-imgproxy",
    "pinterest/",
    "embedly",
    "iframely",
    "vkshare",
    "mediapartners",
    "feedfetcher",
    "google-safety",
    "apis-google",
    "google-inspectiontool",
    "ia_archiver",
    "headless",
    "phantomjs",
    "lighthouse",
    "pagespeed",
    "pingdom",
    "uptime",
    "monitor",
    "curl/",
    "wget/",
    "httpie",
    "python",
    "aiohttp",
    "go-http-client",
    "java/",
    "okhttp",
    "apache-httpclient",
    "libwww",
    "axios",
    "node-fetch",
    "undici",
    "got \\(",
    "ruby",
    "php/",
    "guzzle",
    "postman",
    "insomnia",
  ].join("|"),
  "i",
);

const TABLET_PATTERN = /iPad|Tablet|Kindle|Silk\/|PlayBook/i;
const MOBILE_PATTERN = /iPhone|iPod|Mobi|Windows Phone/i;
const DESKTOP_OS: readonly OsName[] = ["windows", "macos", "linux", "chromeos"];

export interface ParsedUserAgent {
  deviceType: DeviceType;
  os: OsName;
  isBot: boolean;
}

function parseOs(ua: string): OsName {
  // Order matters: iOS User-Agents say "like Mac OS X", Android and ChromeOS
  // ones say "Linux".
  if (/iPhone|iPad|iPod/.test(ua)) return "ios";
  if (/Android/i.test(ua)) return "android";
  if (/CrOS/.test(ua)) return "chromeos";
  if (/Windows/i.test(ua)) return "windows";
  if (/Macintosh|Mac OS X/.test(ua)) return "macos";
  if (/Linux|X11/.test(ua)) return "linux";
  return "other";
}

function parseDeviceType(ua: string, os: OsName): DeviceType {
  if (TABLET_PATTERN.test(ua)) return "tablet";
  if (MOBILE_PATTERN.test(ua)) return "mobile";
  // An Android User-Agent without the "Mobile" token is a tablet by convention.
  if (os === "android") return "tablet";
  if (DESKTOP_OS.includes(os)) return "desktop";
  return "other";
}

/**
 * Classifies a User-Agent header. A missing or empty one is flagged as a bot:
 * every browser and camera app sends one.
 */
export function parseUserAgent(header: string | null): ParsedUserAgent {
  const ua = (header ?? "").slice(0, MAX_USER_AGENT_LENGTH).trim();
  if (ua === "") return { deviceType: "other", os: "other", isBot: true };
  const os = parseOs(ua);
  return { deviceType: parseDeviceType(ua, os), os, isBot: BOT_PATTERN.test(ua) };
}
