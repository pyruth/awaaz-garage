'use strict';

/**
 * Web server. No frameworks and no npm packages: plain Node, so
 * `docker compose up` has nothing to download and nothing that needs a key.
 *
 *   GET  /                 the call screen (files in /public)
 *   GET  /api/health       {"ok": true}
 *   GET  /api/config       brand, languages, whether an AI model is switched on
 *   POST /api/call/start   {lang}            -> first thing the assistant says
 *   POST /api/call/turn    {callId, text}    -> next thing the assistant says
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const dialogue = require('./dialogue');
const llm = require('./llm');
const { LANGUAGES } = require('./phrases');
const security = require('./security');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MAX_BODY_BYTES = 10 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
};

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(data),
    'cache-control': 'no-store',
  });
  res.end(data);
}

/** Read a small JSON body. Rejects anything too large or not valid JSON. */
function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body is too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(value && typeof value === 'object' ? value : {});
      } catch {
        reject(Object.assign(new Error('Request body must be JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  const relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const filePath = path.normalize(path.join(PUBLIC_DIR, relative));
  // Never serve anything outside /public.
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    return sendJson(res, 403, { error: 'Not allowed' });
  }
  fs.readFile(filePath, (err, data) => {
    if (err) return sendJson(res, 404, { error: 'Not found' });
    res.writeHead(200, {
      'content-type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'content-length': data.length,
      'cache-control': 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}

async function route(req, res) {
  const { pathname } = new URL(req.url, 'http://localhost');

  if (req.method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === 'GET' && pathname === '/api/config') {
    return sendJson(res, 200, {
      brand: dialogue.BRAND,
      languages: LANGUAGES,
      // Tells the page which engine is listening. No key is ever sent to the browser.
      understanding: llm.isEnabled() ? 'ai' : 'rules',
    });
  }

  if (req.method === 'POST' && (pathname === '/api/call/start' || pathname === '/api/call/turn')) {
    if (!security.isJson(req)) return sendJson(res, 415, { error: 'Send JSON.' });
    const limited = security.checkRate(pathname.endsWith('/start') ? 'start' : 'turn', req);
    if (limited) return sendJson(res, 429, { error: limited });
  }

  if (req.method === 'POST' && pathname === '/api/call/start') {
    const body = await readJson(req);
    const reply = dialogue.startCall(String(body.lang || 'en'));
    if (!reply) return sendJson(res, 503, { error: 'All lines are busy. Please try again in a few minutes.' });
    return sendJson(res, 200, reply);
  }

  if (req.method === 'POST' && pathname === '/api/call/turn') {
    const body = await readJson(req);
    const result = await dialogue.handleTurn(String(body.callId || ''), body.text);
    if (!result) return sendJson(res, 404, { error: 'This call has ended. Start a new call.' });
    return sendJson(res, 200, result);
  }

  if (pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'Not found' });
  if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, pathname);
  return sendJson(res, 405, { error: 'Method not allowed' });
}

const server = http.createServer((req, res) => {
  security.applyHeaders(res);
  route(req, res).catch((err) => {
    const status = err.status || 500;
    if (status === 500) console.error('[server]', err);
    if (!res.headersSent) sendJson(res, status, { error: status === 500 ? 'Something went wrong' : err.message });
  });
});

// Drop connections that send too slowly, so a few slow clients cannot tie the server up.
server.headersTimeout = 10 * 1000;
server.requestTimeout = 15 * 1000;
server.keepAliveTimeout = 5 * 1000;

function start(port = PORT) {
  return new Promise((resolve) => {
    server.listen(port, () => {
      const actual = server.address().port;
      console.log(`${dialogue.BRAND} is running. Open http://localhost:${actual} in Chrome.`);
      console.log(
        llm.isEnabled()
          ? 'AI model: on (LLM_API_KEY and LLM_MODEL are set).'
          : 'AI model: key not set. Using the built-in rule engine, the full call still works.',
      );
      resolve(server);
    });
  });
}

if (require.main === module) {
  start();
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
}

module.exports = { server, start };
