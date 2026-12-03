/** Al final, pase lo que pase: cancela los eventos «E2E», quita la prioridad y borra la sesión. */
import fs from 'node:fs';
import { AUTH_DIR, CTX_PATH, readJson, cleanup } from './lib.mjs';

export default async function globalTeardown() {
  const ctx = readJson(CTX_PATH);
  if (ctx?.token) {
    try {
      const r = await cleanup(ctx.token, ctx);
      console.log(`[e2e-prod] limpieza: ${r.cancelled.length} evento(s) cancelado(s), prioridad quitada en ${r.priorityCleared.length} consulta(s)`);
      for (const e of r.errors) console.warn(`[e2e-prod] limpieza con error: ${e}`);
    } catch (e) {
      console.warn(`[e2e-prod] la limpieza falló: ${e.message || e}`);
    }
  }
  // La sesión lleva el token: no se deja en disco.
  if (!process.env.E2E_KEEP_AUTH) fs.rmSync(AUTH_DIR, { recursive: true, force: true });
}
