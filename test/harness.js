// Starts the panel server against the mock Telnyx API, and a cookie-keeping client.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/**
 * Spawn server.js on a free port. `prepare(dataDir)` runs before the server starts.
 * Everything the server prints is kept in `output()`.
 */
export async function startPanel({ apiBase, env = {}, prepare } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-cp-'));
  if (prepare) await prepare(dataDir);
  let out = '';
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: '0', TELNYX_API_BASE: apiBase, EDGE_CP_DATA_DIR: dataDir, EDGE_CP_POLL_MS: '40', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stderr.on('data', (d) => { out += d; process.stderr.write(d); });
  const base = await new Promise((resolve, reject) => {
    proc.on('exit', (code) => reject(new Error(`server exited (${code}): ${out}`)));
    proc.stdout.on('data', (d) => {
      out += d;
      const m = /Control Panel on (http:\/\/[^\s]+)/.exec(out);
      if (m) resolve(m[1]);
    });
  });
  return {
    base,
    dataDir,
    output: () => out,
    stop() {
      proc.kill();
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

/** A tiny cookie-keeping client. Every response body is kept in `transcript`. */
export function client(base, transcript = []) {
  let cookie = '';
  let csrf = '';
  const req = async (method, p, body, headers = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: { ...(method !== 'GET' ? { 'X-Panel': '1', 'X-CSRF': csrf } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    transcript.push(text);
    let data = text;
    try { data = JSON.parse(text); } catch { /* text */ }
    if (data?.csrf) csrf = data.csrf;
    return { status: res.status, data, headers: res.headers };
  };
  return { req, get cookie() { return cookie; }, get csrf() { return csrf; } };
}

/** A raw request, for headers fetch() will not let us set (Host, Sec-Fetch-Site). */
export function raw(base, method, p, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const r = http.request(`${base}${p}`, { method, headers }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    r.on('error', reject);
    r.end(body);
  });
}
