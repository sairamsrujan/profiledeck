/*
 * worker/prelude-module.js: runs inside WhatsApp's backend worker (module mode).
 *
 * The page rewrote every script URL in the worker's init message to
 *   <this file>?p=<profile>&next=<original script URL>
 * so WhatsApp's scripts can only load after isolation is installed here.
 * If this file cannot load, the worker fails to start instead of opening the
 * real (shared) databases.
 */
import '../core.js';

const own = new URL(import.meta.url);
const profile = own.searchParams.get('p');
const next = own.searchParams.get('next');

globalThis.__wampCore.installWorker(globalThis, profile); // runs once per worker

if (next) await import(next);
