import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { CodexAdapter } from './codex.mjs';
import { PROTOCOL_VERSION, CODEX_VERSION, TOOLS, allowedOrigin, boundedString, exactKeys } from './protocol.mjs';
const token = () => randomBytes(24).toString('base64url');
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));


function validateImages(value = []) {
  if (!Array.isArray(value) || value.length > 8) throw new Error('INVALID_IMAGES');
  let size = 0;
  for (const image of value) {
    if (typeof image !== 'string' || (size += image.length) > 8 * 1024 * 1024) throw new Error('INVALID_IMAGES');
    if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i.test(image)) continue;
    const url = new URL(image);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || image.length > 4096) throw new Error('INVALID_IMAGES');
  }
  return value;
}

/**
 * @param {{origins:string[], pairingCode?:string, port?:number, now?:()=>number,
 * adapterFactory?:(onEvent: (event:unknown)=>void, onRequest: (call:unknown)=>void, onExit:()=>void) => Pick<CodexAdapter, 'open'|'createThread'|'start'|'reply'|'interrupt'|'close'>}} options
 */
export function createBridge({ origins, pairingCode = token(), port = 47291, adapterFactory = (...args) => new CodexAdapter(...args), now = Date.now }) {
  const allowed = new Set(origins.map(allowedOrigin));
  if (!allowed.size) throw new Error('ORIGIN_REQUIRED');
  const pairExpires = now() + 5 * 60000;
  let paired = false, pairAttempts = 0, session;
  const emit = (run, type, data = {}) => {
    if (run.events.length >= 120 && type !== 'done') { void stop(run, 'EVENT_LIMIT'); return; }
    run.events.push({ seq: ++run.seq, type, runId: run.id, ...data });
  };
  async function stop(run, reason = 'CANCELLED') {
    if (!run || run.terminal) return;
    run.terminal = true;
    run.calls.clear();
    if (run.events.length < 128) run.events.push({ seq: ++run.seq, type: 'stopped', runId: run.id, reason });
    if (run.threadId && run.turnId) void run.adapter?.interrupt(run.threadId, run.turnId).catch(() => undefined);
    await run.adapter?.close();
  }
  async function begin(run, prompt, images) {
    const adapter = adapterFactory(message => {
      if (run.terminal || message.params?.threadId !== run.threadId) return;
      const p = message.params;
      if (p.turnId && run.turnId && p.turnId !== run.turnId) return;
      if (message.method === 'turn/started') run.turnId = p.turn.id;
      if (message.method === 'item/completed' && p.item?.type === 'agentMessage') {
        if (p.item.text?.length > 8000) { void stop(run, 'OUTPUT_LIMIT'); return; }
        if (typeof p.item.text === 'string') {
          run.textLength = (run.textLength || 0) + p.item.text.length;
          if (run.textLength > 32000) { void stop(run, 'OUTPUT_LIMIT'); return; }
          emit(run, 'message', { text: p.item.text });
        }
      }
      if (message.method === 'turn/completed') {
        run.terminal = true;
        emit(run, 'done', { status: p.turn.status, error: p.turn.error ? 'CODEX_TURN_FAILED' : undefined });
        void adapter.close();
      }
      if (message.method === 'error' && !p.willRetry) void stop(run, 'CODEX_TURN_FAILED');
    }, message => {
      const p = message.params;
      if (run.terminal || p.threadId !== run.threadId || (run.turnId && p.turnId !== run.turnId) ||
          !TOOLS.some(tool => tool.name === p.tool) || p.namespace || ++run.callCount > 48 ||
          JSON.stringify(p.arguments).length > 48000 || run.calls.size >= 4 || run.seenCalls.has(p.callId)) {
        adapter.reply(message.id, { success: false, error: 'TOOL_REJECTED' });
        void stop(run, 'TOOL_REJECTED'); return;
      }
      run.seenCalls.add(p.callId); run.calls.set(p.callId, { rpcId: message.id });
      emit(run, 'tool', { callId: p.callId, name: p.tool, arguments: p.arguments });
    }, () => { if (!run.terminal) void stop(run, 'CODEX_DISCONNECTED'); });
    run.adapter = adapter;
    try {
      await adapter.open();
      if (run.terminal) return;
      const started = await adapter.createThread();
      if (run.terminal) return;
      run.threadId = started.thread.id;
      emit(run, 'model', { model: started.model, provider: started.modelProvider, isolated: true, codexVersion: CODEX_VERSION });
      const turn = await adapter.start(run.threadId, prompt, images);
      run.turnId = turn.turn.id;
      if (run.terminal) await adapter.close();
    } catch { if (!run.terminal) await stop(run, 'CODEX_START_OR_CONFIG_FAILED'); }
    finally { if (run.terminal) await adapter.close(); }
  }
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Vary', 'Origin');
    const fail = (status, code) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: code })); };
    const ok = value => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
    try {
      const host = '127.0.0.1:' + server.address().port;
      if (req.headers.host !== host || !allowed.has(req.headers.origin)) return fail(403, 'ORIGIN_DENIED');
      const origin = req.headers.origin;
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
      if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
        res.writeHead(204); res.end(); return;
      }
      const url = new URL(req.url, 'http://' + host);
      if (req.method === 'GET' && url.pathname === '/v1/status') return ok({ protocolVersion: PROTOCOL_VERSION, codexVersion: CODEX_VERSION, capabilities: { tools: TOOLS.map(tool => tool.name), isolatedDynamicTools: true, receiptReplay: true, imageInput: true }, pairable: !paired && now() < pairExpires, origins: [...allowed] });
      const authenticated = session && session.origin === origin && equal(req.headers.authorization, 'Bearer ' + session.token);
      if (url.pathname !== '/v1/pair' && !authenticated) return fail(401, 'PAIRING_REQUIRED');
      let body = {};
      if (req.method === 'POST') {
        if (req.headers['content-type'] !== 'application/json') return fail(415, 'JSON_REQUIRED');
        const limit = authenticated && url.pathname === '/v1/run' ? 8 * 1024 * 1024 + 100000 : 100000;
        let length = 0, chunks = [];
        for await (const chunk of req) { length += chunk.length; if (length > limit) return fail(413, 'INPUT_LIMIT'); chunks.push(chunk); }
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      }
      if (req.method === 'POST' && url.pathname === '/v1/pair') {
        exactKeys(body, ['code']);
        if (paired || now() >= pairExpires || ++pairAttempts > 10 || !equal(body.code, pairingCode)) return fail(403, 'PAIRING_EXPIRED_OR_INVALID');
        paired = true; session = { token: token(), origin, lastSeen: now(), run: null, runIds: new Map() };
        return ok({ token: session.token, protocolVersion: PROTOCOL_VERSION, codexVersion: CODEX_VERSION });
      }
      if (!session || session.origin !== origin || !equal(req.headers.authorization, 'Bearer ' + session.token)) return fail(401, 'PAIRING_REQUIRED');
      session.lastSeen = now();
      if (req.method === 'POST' && url.pathname === '/v1/disconnect') {
        await stop(session.run); session = undefined; return ok({ disconnected: true });
      }
      if (req.method === 'POST' && url.pathname === '/v1/run') {
        exactKeys(body, ['runId','boardId','sessionId','prompt','images']);
        const images = validateImages(body.images);
        boundedString(body.runId); boundedString(body.boardId); boundedString(body.sessionId); boundedString(body.prompt, 64000);
        const input = createHash('sha256').update(JSON.stringify(body)).digest('hex');
        if (session.runIds.has(body.runId)) {
          if (session.runIds.get(body.runId) !== input || session.run?.id !== body.runId) return fail(409, 'RUN_MISMATCH');
          return ok({ runId: body.runId });
        }
        if (session.runIds.size >= 64) return fail(409, 'SESSION_LIMIT');
        if (session.run && !session.run.terminal) return fail(409, 'RUN_ACTIVE');
        const run = { id: body.runId, boardId: body.boardId, sessionId: body.sessionId, events: [], seq: 0, calls: new Map(), seenCalls: new Set(), receipts: new Map(), callCount: 0, terminal: false, created: now() };
        session.runIds.set(body.runId,input); session.run = run; void begin(run, body.prompt, images); return ok({ runId: run.id });
      }
      const run = session.run;
      if (!run) return fail(409, 'NO_RUN');
      if (req.method === 'GET' && url.pathname === '/v1/events') {
        const after = Number(url.searchParams.get('after') || 0);
        if (!Number.isSafeInteger(after) || after < 0 || url.searchParams.get('runId') !== run.id) return fail(409, 'RUN_MISMATCH');
        return ok({ events: run.events.filter(event => event.seq > after), terminal: run.terminal });
      }
      if (req.method === 'POST' && url.pathname === '/v1/cancel') {
        exactKeys(body, ['runId']); if (body.runId !== run.id) return fail(409, 'RUN_MISMATCH');
        await stop(run); return ok({ cancelled: true });
      }
      if (req.method === 'POST' && url.pathname === '/v1/receipt') {
        exactKeys(body, ['runId','callId','result']);
        if (body.runId !== run.id) return fail(409, 'RUN_MISMATCH');
        boundedString(body.callId); exactKeys(body.result, ['success','data','error']);
        if (typeof body.result.success !== 'boolean' || JSON.stringify(body.result).length > 64000) return fail(400, 'INVALID_RECEIPT');
        const serialized = JSON.stringify(body.result);
        if (run.receipts.has(body.callId)) return run.receipts.get(body.callId) === serialized ? ok({ accepted: true }) : fail(409, 'RECEIPT_MISMATCH');
        const call = run.calls.get(body.callId);
        if (!call || run.terminal) return fail(409, 'CALL_EXPIRED');
        run.adapter.reply(call.rpcId, body.result);
        run.receipts.set(body.callId, serialized); run.calls.delete(body.callId);
        return ok({ accepted: true });
      }
      return fail(404, 'UNKNOWN_ROUTE');
    } catch { if (!res.headersSent) fail(400, 'INVALID_REQUEST'); else res.end(); }
  });
  server.headersTimeout = 10000; server.requestTimeout = 15000; server.maxConnections = 16;
  const sweeper = setInterval(() => {
    if (session?.run && !session.run.terminal && (now() - session.lastSeen > 30000 || now() - session.run.created > 10 * 60000)) void stop(session.run, 'CONNECTION_OR_RUN_TIMEOUT');
    if (session && now() - session.lastSeen > 60 * 60000) session = undefined;
  }, 1000);
  sweeper.unref();
  return { server, pairingCode,
    listen: () => new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => resolve(server.address().port)); }),
    close: async () => { clearInterval(sweeper); await stop(session?.run); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); },
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const origins = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== '--origin' || !args[i+1]) throw new Error('Usage: npm start -- --origin https://your-opentu-site.example');
    origins.push(args[++i]);
  }
  const bridge = createBridge({ origins: origins.length ? origins : ['http://localhost:7200'] });
  await bridge.listen();
  console.log('OpenTu Codex 助手：127.0.0.1:47291；只允许 ' + (origins.join(', ') || 'http://localhost:7200'));
  console.log('配对码（5分钟内有效，只可使用一次）：' + bridge.pairingCode);
  console.log('在侧边栏选择 本地 Codex，输入此码。关闭终端会停止助手。');
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => { void bridge.close().finally(() => process.exit(0)); });
}
