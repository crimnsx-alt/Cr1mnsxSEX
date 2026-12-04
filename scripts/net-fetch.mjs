/**
 * Node HTTP/HTTPS fetch helper that loads macOS/Linux system root CA bundles alongside
 * Node's built-in rootCertificates so TLS succeeds cleanly on Node 26 macOS installs.
 */

import fs from 'fs';
import http from 'http';
import https from 'https';
import tls from 'tls';

const CA_BUNDLE_CANDIDATES = [
  process.env.SSL_CERT_FILE,
  process.env.NODE_EXTRA_CA_CERTS,
  '/etc/ssl/cert.pem',
  '/opt/homebrew/etc/ca-certificates/cert.pem',
  '/etc/ssl/certs/ca-certificates.crt'
].filter(Boolean);

function loadCombinedCa() {
  const certs = [...(tls.rootCertificates || [])];
  for (const candidate of CA_BUNDLE_CANDIDATES) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const pem = fs.readFileSync(candidate, 'utf8');
      const blocks = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
      if (blocks && blocks.length > 0) {
        certs.push(...blocks);
        break;
      }
    } catch (_) {}
  }
  return certs;
}

const httpsAgent = new https.Agent({
  keepAlive: true,
  ca: loadCombinedCa(),
  rejectUnauthorized: true
});

/**
 * Performs an HTTP(S) request using the system CA-aware agent and returns a Fetch-compatible response.
 */
export function netFetch(urlInput, options = {}, redirectDepth = 0) {
  const {
    method = 'GET',
    headers = {},
    body = null,
    redirect = 'follow',
    signal = null,
    timeoutMs = 15000
  } = options;

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Request aborted'));
      return;
    }

    const parsed = new URL(String(urlInput));
    const isHttps = parsed.protocol === 'https:';
    const transport = isHttps ? https : http;

    const req = transport.request(
      parsed,
      {
        method: String(method).toUpperCase(),
        headers,
        agent: isHttps ? httpsAgent : undefined,
        timeout: timeoutMs
      },
      (res) => {
        const status = res.statusCode || 0;
        const location = res.headers.location;
        if (
          redirect !== 'manual' &&
          location &&
          [301, 302, 303, 307, 308].includes(status) &&
          redirectDepth < 5
        ) {
          res.resume();
          const nextUrl = new URL(location, parsed).toString();
          const nextMethod = status === 303 ? 'GET' : method;
          const nextBody = status === 303 ? null : body;
          netFetch(nextUrl, { ...options, method: nextMethod, body: nextBody }, redirectDepth + 1)
            .then(resolve, reject);
          return;
        }

        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          const rawHeaders = new Map();
          Object.entries(res.headers).forEach(([k, v]) => {
            rawHeaders.set(k.toLowerCase(), Array.isArray(v) ? v.join(', ') : String(v ?? ''));
          });
          resolve({
            ok: status >= 200 && status < 300,
            status,
            statusText: res.statusMessage || '',
            url: parsed.toString(),
            headers: {
              get: (name) => rawHeaders.get(String(name).toLowerCase()) ?? null
            },
            async arrayBuffer() {
              return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
            },
            async text() {
              return buf.toString('utf8');
            },
            async json() {
              return JSON.parse(buf.toString('utf8'));
            }
          });
        });
      }
    );

    const onAbort = () => {
      req.destroy(new Error('Request aborted'));
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    req.on('timeout', () => {
      req.destroy(new Error(`Request timeout after ${timeoutMs}ms`));
    });
    req.on('error', (err) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(err);
    });
    req.on('close', () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    });

    if (body !== null && body !== undefined) {
      req.write(typeof body === 'string' || Buffer.isBuffer(body) ? body : String(body));
    }
    req.end();
  });
}
