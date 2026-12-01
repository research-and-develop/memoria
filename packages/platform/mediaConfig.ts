import type { Config } from './ports';

/**
 * The media part of the config (`Config['media']`) from plain string env. IMPORT-FREE (type imports
 * only), so `worker.ts` parses its presigning config exactly as `parseConfig` does without bundling the
 * mail parsers (plan p09 S9.1: the download route presigns at the edge; guard `edge-graph`).
 */
export type MediaEnv = Readonly<Record<string, string | undefined>>;

/** Shorter secrets are treated as unset: too weak to sign anything. */
export const MIN_SIGNING_SECRET_LENGTH = 32;

const text = (env: MediaEnv, name: string): string => env[name]?.trim() ?? '';
const optional = (env: MediaEnv, name: string): string | null => text(env, name) || null;
const origin = (env: MediaEnv, name: string): string | null => optional(env, name)?.replace(/\/+$/, '') || null;

export function parseMediaConfig(env: MediaEnv): Config['media'] {
  const devSigningSecret = text(env, 'MEDIA_DEV_SIGNING_SECRET');
  const endpoint = origin(env, 'MEDIA_S3_ENDPOINT');
  const bucket = optional(env, 'MEDIA_S3_BUCKET');
  const originalsBucket = optional(env, 'MEDIA_S3_ORIGINALS_BUCKET');
  const accessKeyId = optional(env, 'MEDIA_S3_ACCESS_KEY_ID');
  const secretAccessKey = optional(env, 'MEDIA_S3_SECRET_ACCESS_KEY');
  return {
    devSigningSecret: devSigningSecret.length >= MIN_SIGNING_SECRET_LENGTH ? devSigningSecret : null,
    publicBaseUrl: origin(env, 'MEDIA_PUBLIC_BASE_URL'),
    s3: endpoint && bucket && originalsBucket && accessKeyId && secretAccessKey ? { endpoint, bucket, originalsBucket, accessKeyId, secretAccessKey } : null,
  };
}
