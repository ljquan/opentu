import { prepareDirectorAttachments } from './attachments';
import { type DirectorEngineOptions } from './provider-engine';
import {
  DIRECTOR_TOOLS,
  type DirectorCall,
  type DirectorReceipt,
} from './runtime';

const BASE = 'http://127.0.0.1:47291/v1';
export interface CodexConnectionState {
  connected: boolean;
  model?: string;
  provider?: string;
  error?: string;
}
const errors: Record<string, string> = {
  PAIRING_REQUIRED: '连接已失效，请重新启动助手并配对',
  PAIRING_EXPIRED_OR_INVALID: '配对码无效、已使用或已过期，请重新启动助手',
  ORIGIN_DENIED: '助手未允许当前网站，请按下方命令指定本站来源',
  RUN_MISMATCH: '助手找不到原任务，请核对画布，不会重新发起创作',
  NO_RUN: '助手未确认本轮启动，请先检查画布',
  RECEIPT_MISMATCH: '工具回执冲突，请先核对画布',
  CALL_EXPIRED: '工具请求已过期，请核对画布',
  SESSION_LIMIT: '本次连接已达到运行上限，请重启助手并配对',
  RUN_ACTIVE: '助手已有任务运行，请先停止',
  CODEX_START_OR_CONFIG_FAILED:
    'Codex 启动或配置失败，请确认已安装助手依赖并完成本机 Codex 登录',
  CODEX_TURN_FAILED: 'Codex 请求失败，请检查本机模型配置和网络后重试',
  CODEX_DISCONNECTED: '本地 Codex 已断开，本轮已停止',
  CONNECTION_OR_RUN_TIMEOUT: '本地连接中断或任务超时，本轮已停止',
};
interface BridgeEvent {
  seq: number;
  type: string;
  runId: string;
  callId?: string;
  name?: string;
  arguments?: Record<string, unknown>;
  text?: string;
  model?: string;
  provider?: string;
  reason?: string;
  status?: string;
  error?: string;
}

class BridgeOffline extends Error {}

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const cancel = () => {
      clearTimeout(timer);
      reject(new Error('创作已停止'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
  });
}

export class CodexBridgeClient {
  private imageInput = false;
  private token: string | null = null;
  private state: CodexConnectionState = { connected: false };
  private listeners = new Set<() => void>();
  private active: AbortController | null = null;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getSnapshot = () => this.state;
  private update(state: CodexConnectionState) {
    this.state = state;
    this.listeners.forEach((fn) => fn());
  }
  private async request(path: string, body?: unknown, signal?: AbortSignal) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, signal ? 6000 : 10000);
    try {
      const response = await fetch(BASE + path, {
        method: body === undefined ? 'GET' : 'POST',
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
        keepalive: path === '/cancel',
        headers: {
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(this.token ? { Authorization: 'Bearer ' + this.token } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 401) {
          this.token = null;
          this.update({ connected: false });
        }
        throw new Error(
          errors[result.error] || '本地助手拒绝了请求：' + response.status
        );
      }
      return result;
    } catch (error) {
      if (signal?.aborted) throw new Error('创作已停止');
      if (error instanceof TypeError || controller.signal.aborted) {
        const message =
          '无法连接本地助手。请检查本地网络权限，或打开 http://localhost:7200 并用对应来源重新启动助手配对。';
        if (signal) throw new BridgeOffline(message);
        this.token = null;
        this.update({ connected: false, error: message });
        throw new Error(message);
      }
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }
  async connect(code: string) {
    if (this.active) throw new Error('请先停止当前创作');
    const status = await this.request('/status');
    if (status.protocolVersion !== 1 || status.codexVersion !== '0.180.0')
      throw new Error('助手版本不兼容，请更新项目中的连接助手');
    const capabilities = status.capabilities;
    if (
      capabilities?.isolatedDynamicTools !== true ||
      capabilities.receiptReplay !== true ||
      !Array.isArray(capabilities.tools) ||
      capabilities.tools.length !== DIRECTOR_TOOLS.length ||
      !DIRECTOR_TOOLS.every((name) => capabilities.tools.includes(name))
    ) {
      throw new Error('助手工具或恢复能力不兼容，请更新并重新启动本地助手');
    }
    const result = await this.request('/pair', { code: code.trim() });
    if (typeof result.token !== 'string' || result.protocolVersion !== 1)
      throw new Error('助手配对响应无效');
    this.imageInput = capabilities.imageInput === true;
    this.token = result.token;
    this.update({ connected: true });
  }
  async disconnect() {
    this.active?.abort();
    try {
      if (this.token) await this.request('/disconnect', {});
    } finally {
      this.token = null;
      this.update({ connected: false });
    }
  }
  async run(options: DirectorEngineOptions): Promise<string> {
    if (!this.token) throw new Error('请先连接本地 Codex 助手');
    if (this.active) throw new Error('本地 Codex 已在创作，请先停止');
    if (options.attachments?.length && !this.imageInput)
      throw new Error('本地助手尚不支持参考图片，请更新项目并重新启动助手后配对');
    const controller = new AbortController();
    this.active = controller;
    const abort = () => controller.abort();
    options.signal.addEventListener('abort', abort, { once: true });
    window.addEventListener('pagehide', abort, { once: true });
    const { runtime, onProgress } = options;
    const assertActive = () => {
      if (options.signal.aborted || controller.signal.aborted)
        throw new Error('创作已停止');
      runtime.context({ ids: [] });
    };
    // Only poll this run or acknowledge an already executed call. Never retry
    // pairing, start a new turn, or execute the tool again on transport loss.
    const recover = async (path: string, body?: unknown) => {
      for (let attempt = 0; ; attempt++) {
        assertActive();
        try {
          const result = await this.request(path, body, controller.signal);
          assertActive();
          return result;
        } catch (error) {
          if (!(error instanceof BridgeOffline) || attempt >= 2) throw error;
          await onProgress(
            [...transcript, '连接中断，正在恢复本轮创作…'].join('\n\n')
          );
          await pause(300 * (attempt + 1), controller.signal);
        }
      }
    };
    let after = 0;
    const transcript: string[] = [];
    const history = options.history
      .slice(-6)
      .map((message) => ({
        role: message.role,
        content: message.content.slice(0, 2000),
      }));
    const deadline = setTimeout(abort, 600000);
    try {
      assertActive();
      const attachments = await prepareDirectorAttachments(options.attachments, assertActive);
      if (attachments.length) runtime.setAttachments(attachments);
      const prompt = JSON.stringify({
        request: options.prompt.slice(0, 16000),
        history,
        canvas: runtime.context(),
      });
      try {
        await this.request(
          '/run',
          {
            runId: runtime.runId,
            boardId: runtime.boardId,
            sessionId: options.sessionId || runtime.runId,
            prompt,
            ...(attachments.length ? { images: attachments.map((attachment) => attachment.data) } : {}),
          },
          controller.signal
        );
      } catch (error) {
        if (!(error instanceof BridgeOffline)) throw error;
        // A lost start response is ambiguous. Query the original run only.
      }
      assertActive();
      await onProgress('正在连接本机配置的 Codex 模型…');
      while (!controller.signal.aborted) {
        assertActive();
        const batch = await recover(
          '/events?runId=' +
            encodeURIComponent(runtime.runId) +
            '&after=' +
            after
        );
        if (!Array.isArray(batch.events) || batch.events.length > 128)
          throw new Error('助手事件响应无效');
        for (const event of batch.events as BridgeEvent[]) {
          assertActive();
          if (event.runId !== runtime.runId || !Number.isSafeInteger(event.seq))
            throw new Error('助手运行归属不匹配');
          if (event.seq <= after) continue;
          if (event.seq !== after + 1)
            throw new Error('助手事件顺序不完整，请核对画布');
          if (event.type === 'model') {
            this.update({
              connected: true,
              model: event.model,
              provider: event.provider,
            });
          } else if (event.type === 'tool') {
            if (
              !event.callId ||
              !DIRECTOR_TOOLS.includes(event.name as DirectorCall['name']) ||
              !event.arguments
            )
              throw new Error('助手请求了不支持的工具');
            const call = {
              name: event.name,
              arguments: event.arguments,
            } as DirectorCall;
            let receipt: DirectorReceipt;
            try {
              receipt = runtime.execute(event.callId, call);
            } catch (error) {
              assertActive();
              receipt = { success: false, error: (error as Error).message };
            }
            assertActive();
            transcript.push(
              (receipt.success ? '✓ ' : '✕ ') +
                (event.name === 'canvas_apply_operations' ||
                event.name === 'canvas_arrange_elements'
                  ? '应用画布编辑'
                  : event.name === 'canvas_read_context'
                  ? '读取画布'
                  : event.name === 'canvas_focus_elements'
                  ? '选中画布元素'
                  : '撤销本轮操作') +
                (receipt.error ? '：' + receipt.error : '')
            );
            await onProgress(transcript.join(String.fromCharCode(10, 10)));
            await recover('/receipt', {
              runId: runtime.runId,
              callId: event.callId,
              result: receipt,
            });
          } else if (
            event.type === 'message' &&
            typeof event.text === 'string'
          ) {
            if (event.text.length > 8000) throw new Error('助手响应超过限制');
            transcript.push(event.text.slice(0, 8000));
            await onProgress(transcript.join(String.fromCharCode(10, 10)));
          } else if (event.type === 'done') {
            if (event.error || event.status !== 'completed')
              throw new Error(errors[event.error || 'CODEX_TURN_FAILED']);
            return (
              transcript.join(String.fromCharCode(10, 10)) || '本轮未修改画布。'
            );
          } else if (event.type === 'stopped')
            throw new Error(
              errors[event.reason || ''] || '本地创作已停止，已完成的编辑保留。'
            );
          else throw new Error('助手事件类型无效');
          after = event.seq;
        }
        if (batch.terminal) throw new Error('助手已结束但缺少结果，请核对画布');
        await pause(300, controller.signal);
      }
      throw new Error('创作已停止');
    } catch (error) {
      if (error instanceof BridgeOffline) {
        this.token = null;
        this.update({ connected: false, error: error.message });
      }
      throw error;
    } finally {
      clearTimeout(deadline);
      options.signal.removeEventListener('abort', abort);
      window.removeEventListener('pagehide', abort);
      // Stop on cancellation or errors; never replay an uncertain edit.
      if (this.token)
        await this.request('/cancel', { runId: runtime.runId }).catch(
          () => undefined
        );
      if (this.active === controller) this.active = null;
    }
  }
}
export const codexBridge = new CodexBridgeClient();
