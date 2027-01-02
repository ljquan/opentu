import { spawn } from 'node:child_process';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODEX_VERSION, INSTRUCTIONS, TOOLS } from './protocol.mjs';

/** Only this adapter speaks JSON-RPC. The browser cannot select methods or paths. */
export class CodexAdapter {
  pending = new Map();
  sequence = 0;
  closed = false;
  constructor(onEvent, onRequest, onExit) {
    this.onEvent = onEvent; this.onRequest = onRequest; this.onExit = onExit;
  }
  async open() {
    const cli = new URL('./node_modules/@openai/codex/bin/codex.js', import.meta.url);
    const pkg = JSON.parse(await readFile(new URL('../package.json', cli), 'utf8'));
    if (pkg.version !== CODEX_VERSION) throw new Error('CODEX_VERSION_MISMATCH');
    this.cwd = await mkdtemp(join(tmpdir(), 'opentu-codex-'));
    if (this.closed) { await rm(this.cwd, {recursive:true,force:true}); throw new Error('CODEX_DISCONNECTED'); }
    this.child = spawn(process.execPath, [fileURLToPath(cli), 'app-server', '--listen', 'stdio://'], {
      cwd: this.cwd, stdio: ['pipe','pipe','pipe'], windowsHide: true,
    });
    let buffer = '';
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', chunk => {
      buffer += chunk;
      if (buffer.length > 2 * 1024 * 1024) { void this.close(); return; }
      let end;
      while ((end = buffer.indexOf(String.fromCharCode(10))) >= 0) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        if (!line.trim()) continue;
        try { this.receive(JSON.parse(line)); } catch { void this.close(); }
      }
    });
    // Never forward stderr/config/credentials into browser diagnostics.
    this.child.stderr.resume();
    this.child.on('error', () => this.fail('CODEX_START_FAILED'));
    this.child.on('exit', () => this.fail('CODEX_DISCONNECTED'));
    try {
      await this.request('initialize', { clientInfo: { name: 'opentu_canvas', version: '0.1.0' }, capabilities: { experimentalApi: true } });
      this.send({ method: 'initialized' });
    } catch (error) { await this.close(); throw error; }
  }
  send(message) {
    if (this.closed || !this.child?.stdin.writable) throw new Error('CODEX_DISCONNECTED');
    this.child.stdin.write(JSON.stringify(message) + String.fromCharCode(10));
  }
  receive(message) {
    if (message.method) {
      if (message.id !== undefined) {
        if (message.method !== 'item/tool/call') {
          this.send({ id: message.id, error: { code: -32601, message: 'OpenTu only permits canvas tools' } });
          return;
        }
        this.onRequest(message);
      } else this.onEvent(message);
      return;
    }
    const pending = this.pending.get(message.id);
    if (!pending) return;
    clearTimeout(pending.timer); this.pending.delete(message.id);
    if (message.error) pending.reject(new Error('CODEX_REQUEST_FAILED'));
    else pending.resolve(message.result);
  }
  request(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('CODEX_TIMEOUT')); }, 30000);
      this.pending.set(id, { resolve, reject, timer });
      try { this.send({ id, method, params }); } catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }
  async createThread() {
    return this.request('thread/start', {
      ephemeral: true, isolatedDynamicTools: true, dynamicTools: TOOLS,
      cwd: this.cwd, approvalPolicy: 'never', sandbox: 'read-only',
      baseInstructions: INSTRUCTIONS, developerInstructions: '',
      environments: [], experimentalRawEvents: false, persistExtendedHistory: false,
    });
  }
  start(threadId, prompt, images = []) { return this.request('turn/start', { threadId, input: [{ type: 'text', text: prompt }, ...images.map(url => ({ type: 'image', url }))], environments: [] }); }
  interrupt(threadId, turnId) { return this.request('turn/interrupt', { threadId, turnId }); }
  reply(id, result) { this.send({ id, result: { success: result.success, contentItems: [{ type: 'inputText', text: JSON.stringify(result) }] } }); }
  fail(code) {
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error(code)); }
    this.pending.clear();
    if (!this.closed) this.onExit(code);
  }
  async close() {
    if (this.closed) return;
    this.closed = true; this.fail('CODEX_DISCONNECTED');
    this.child?.stdin.end(); this.child?.kill('SIGTERM');
    if (this.child && this.child.exitCode === null) {
      await new Promise(resolve => {
        const timer = setTimeout(() => { this.child.kill('SIGKILL'); resolve(); }, 1500);
        this.child.once('exit', () => { clearTimeout(timer); resolve(); });
      });
    }
    if (this.cwd) await rm(this.cwd, { recursive: true, force: true });
  }
}
