import {
  checkSlug,
  isValidDestination,
  normalizeSlug,
  RANDOM_SLUG_LENGTH,
  SLUG_ALPHABET,
  SLUG_MAX_LENGTH,
} from "../../shared/contract";

/** The hostname printed into every code. Changing it orphans existing codes. */
export const SHORT_LINK_HOST = "q.dekshanaghy.com";

/** The short link as people read it, printed under every code. */
export function shortLink(slug: string): string {
  return `${SHORT_LINK_HOST}/${slug}`;
}

/** The URL a code encodes. */
export function shortUrl(slug: string): string {
  return `https://${SHORT_LINK_HOST}/${slug}`;
}

/** Fills an array with random bytes; replaceable so tests are deterministic. */
export type RandomBytes = (bytes: Uint8Array<ArrayBuffer>) => void;

/**
 * A random slug from the look-alike-free alphabet. Bytes that would bias the
 * choice (those past the largest multiple of the alphabet size) are thrown
 * away rather than wrapped.
 */
export function randomSlug(
  randomBytes: RandomBytes = (bytes) => {
    crypto.getRandomValues(bytes);
  },
): string {
  const size = SLUG_ALPHABET.length;
  const limit = 256 - (256 % size);
  const bytes = new Uint8Array(new ArrayBuffer(RANDOM_SLUG_LENGTH * 2));
  let slug = "";
  while (slug.length < RANDOM_SLUG_LENGTH) {
    randomBytes(bytes);
    for (const byte of bytes) {
      if (byte >= limit) continue;
      slug += SLUG_ALPHABET.charAt(byte % size);
      if (slug.length === RANDOM_SLUG_LENGTH) break;
    }
  }
  return slug;
}

export const SLUG_MESSAGES = {
  reserved_slug: "That slug is reserved. Choose another.",
  invalid_slug: `Use 1 to ${SLUG_MAX_LENGTH} lowercase letters, digits or hyphens. It cannot start or end with a hyphen.`,
  slug_taken: "That slug is already taken. Choose another.",
} as const;

/** The message for a custom slug the API would refuse, or null when it is fine. */
export function slugMessage(input: string): string | null {
  const problem = checkSlug(normalizeSlug(input));
  return problem === null ? null : SLUG_MESSAGES[problem];
}

export const DESTINATION_MESSAGE = "Only http and https URLs are accepted.";

/** The message for a destination the API would refuse, or null when it is fine. */
export function destinationMessage(input: string): string | null {
  return isValidDestination(input.trim()) ? null : DESTINATION_MESSAGE;
}
