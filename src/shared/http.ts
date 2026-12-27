/**
 * The plugin's HTTP boundary constants, shared by Host and Client.
 *
 * The routes live outside the shell's authenticated `/api` channel, so every
 * request carries the plugin guard header and the Host checks Origin.
 * @module dsh-redline/shared/http
 */

/** Request header every plugin route requires. */
export const GUARD_HEADER = 'x-dsh-redline'

/** Route prefix owned by this plugin. */
export const ROUTE_PREFIX = '/dsh-redline'

/** Largest decoded audio chunk accepted per upload request (30 s of 16 kHz PCM16 is ~0.96 MB). */
export const MAX_CHUNK_BYTES = 2 * 1024 * 1024

/** Largest JSON request body accepted (base64 expands by 4/3). */
export const MAX_BODY_BYTES = 4 * 1024 * 1024
