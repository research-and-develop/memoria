import { hmacSha256Hex } from '../auth/crypto';
import { ipPrefix } from './request';

/**
 * A visitor's IP as a rate-limit bucket key (plan p06 D6.10): an HMAC with the secret salt AND the day,
 * cut to 32 hex characters, so a stored key cannot be turned back into an IP and does not link visits
 * across days; an IPv6 client by its /64. IMPORT-FREE but for Web Crypto helpers: `rateLimit.ts`'s
 * `ipKey` (Next) and `worker.ts`'s download route (plan p09 D9.5) key the same way.
 */
export async function ipHash(ip: string, salt: string, now: Date): Promise<string> {
  return (await hmacSha256Hex(salt || 'unsalted', `${now.toISOString().slice(0, 10)}|${ipPrefix(ip)}`)).slice(0, 32);
}
