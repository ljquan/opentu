import { directorUnavailableReason } from '../services/canvas-director/availability';
/**
 * useChatHandler Hook
 *
 * Adapter hook that connects our Gemini API and storage
 * with the local lightweight chat handler interface.
 */

import {
  useState,
  useCallback,
  useEffect,
  useRef,
  type SetStateAction,
} from 'react';
import { chatStorageService } from '../services/chat-storage-service';
import { chatService } from '../services/chat-service';
import { MessageStatus, MessageRole } from '../types/chat.types';
import type { ChatMessage, WorkflowMessageData } from '../types/chat.types';
import type { ChatHandler, Message } from '../types/chat-ui.types';
import type { ModelRef } from '../utils/settings-manager';
import type { DrawnixBoard } from './use-drawnix';
import { generateSystemPrompt } from '../services/agent';
import {
  CanvasDirectorRuntime,
} from '../services/canvas-director/runtime';
import { directorMessage, type DirectorHistory } from '../services/canvas-director/history';
import { codexBridge } from '../services/canvas-director/codex-engine';
import { runProviderDirector, withDirectorLease } from '../services/canvas-director/provider-engine';
import {
  parseToolCalls,
  extractTextContent,
} from '../services/agent/tool-parser';
import { mcpRegistry, initializeMCP } from '../mcp';
import type { ToolCall, MCPTaskResult } from '../mcp/types';
import {
  WORKFLOW_MESSAGE_PREFIX,
  injectModelForGenerationTool,
  toChatUIMessage,
  fromChatUIMessage,
  toApiMessage,
  extractMessageText,
} from './chat-utils';

// 确保 MCP 模块已初始化
initializeMCP();

/** 工具调用结果 */
interface ToolCallResult {
  toolCall: ToolCall;
  success: boolean;
  data?: unknown;
  error?: string;
  taskId?: string;
}

interface UseChatHandlerOptions {
  sessionId: string | null;
  creativeMode?: boolean;
  directorEngine?: 'provider' | 'codex';
  canvasBoard?: DrawnixBoard | null;
  canvasBoardId?: string | null;
  selectedElementIds?: string[];
  /** 临时模型（仅在当前会话中使用，不影响全局设置） */
  temporaryModel?: string | ModelRef | null;
  /** 工具调用回调 - 当 AI 响应中包含工具调用时触发 */
  onToolCalls?: (
    toolCalls: ToolCall[],
    messageId: string,
    executeTools: () => Promise<ToolCallResult[]>,
    /** AI 分析内容（JSON 中的 content 字段） */
    aiAnalysis?: string,
    /** 触发工具调用的原始会话 */
    targetSessionId?: string
  ) => void;
  /** 工作流消息更新回调 */
  onWorkflowUpdate?: (messageId: string, workflow: WorkflowMessageData) => void;
}

export function useChatHandler(options: UseChatHandlerOptions): ChatHandler & {
  isLoading: boolean;
  setMessagesWithRaw: (
    newMessages: Message[],
    rawChatMessages?: ChatMessage[]
  ) => void;
  appendMessagesWithRaw: (
    newMessages: Message[],
    rawChatMessages?: ChatMessage[]
  ) => void;
  updateRawMessageWorkflow: (
    messageId: string,
    workflow: WorkflowMessageData
  ) => void;
} {
  const { sessionId, temporaryModel, onToolCalls, onWorkflowUpdate } = options;
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;

  // 生成系统提示词（包含 MCP 工具定义）
  const systemPromptRef = useRef<string>(generateSystemPrompt());

  // 存储回调的 ref，避免依赖变化
  const onToolCallsRef = useRef(onToolCalls);
  onToolCallsRef.current = onToolCalls;
  const onWorkflowUpdateRef = useRef(onWorkflowUpdate);
  onWorkflowUpdateRef.current = onWorkflowUpdate;
  // 存储临时模型的 ref，确保 sendMessage 使用最新选择的模型
  const temporaryModelRef = useRef(temporaryModel);
  temporaryModelRef.current = temporaryModel;
  const creativeModeRef = useRef(options.creativeMode === true);
  creativeModeRef.current = options.creativeMode === true;
  const canvasBoardRef = useRef(options.canvasBoard || null);
  canvasBoardRef.current = options.canvasBoard || null;
  const canvasBoardIdRef = useRef(options.canvasBoardId || null);
  canvasBoardIdRef.current = options.canvasBoardId || null;
  const canvasBoardIdentity = options.canvasBoardId || (options.canvasBoard as {id?:string} | null)?.id || null;
  const canvasBoardIdentityRef = useRef(canvasBoardIdentity);
  canvasBoardIdentityRef.current = canvasBoardIdentity;
  const directorEngineRef = useRef(options.directorEngine || 'provider');
  directorEngineRef.current = options.directorEngine || 'provider';
  const creativeRunTokenRef = useRef(0);
  const creativeAbortRef = useRef<AbortController | null>(null);
  const selectedElementIdsRef = useRef(options.selectedElementIds || []);
  selectedElementIdsRef.current = options.selectedElementIds || [];

  const [messages, setMessages] = useState<Message[]>([]);
  const [status, setStatus] = useState<ChatHandler['status']>('ready');
  const [isLoading, setIsLoading] = useState(false);
  const stopDirectorRef = useRef<(() => Promise<ChatMessage>) | null>(null);
  const currentAssistantMsgRef = useRef<string | null>(null);
  // 保存原始的 ChatMessage 列表，用于构建完整的历史上下文
  const rawMessagesRef = useRef<ChatMessage[]>([]);
  // 防止重复发送的锁
  const isSendingRef = useRef(false);

  // Pending callbacks/tools belong to one committed session, mode and board only.
  useEffect(() => {
    setStatus('ready');
    return () => {
      stopDirectorRef.current = null;
      creativeRunTokenRef.current += 1;
      creativeAbortRef.current?.abort();
      isSendingRef.current = false;
      currentAssistantMsgRef.current = null;
    };
  }, [
    sessionId,
    options.creativeMode,
    options.directorEngine,
    options.canvasBoard,
    options.canvasBoardId,
    canvasBoardIdentity,
  ]);

  // Load messages when session changes
  useEffect(() => {
    if (!sessionId) {
      setIsLoading(false);
      setMessages([]);
      rawMessagesRef.current = [];
      return;
    }

    let cancelled = false;
    const loadMessages = async () => {
      setIsLoading(true);
      try {
        const loaded = await chatStorageService.getMessages(sessionId);
        if (cancelled) return;
        rawMessagesRef.current = loaded; // 保存原始消息（包含 workflow 数据）
        setMessages(loaded.map(toChatUIMessage));
      } catch (error) {
        if (cancelled) return;
        console.error('[useChatHandler] Failed to load messages:', error);
        setMessages([]);
        rawMessagesRef.current = [];
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    void loadMessages();
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  // Send message implementation
  const sendMessage = useCallback(
    async (msg: Message) => {
      if (!sessionId) return;
      const targetSessionId = sessionId;
      const isTargetSessionCurrent = () =>
        sessionIdRef.current === targetSessionId;
      const setMessagesForTarget = (updater: SetStateAction<Message[]>) => {
        if (isTargetSessionCurrent()) {
          setMessages(updater);
        }
      };
      const setStatusForTarget = (nextStatus: ChatHandler['status']) => {
        if (isTargetSessionCurrent()) {
          setStatus(nextStatus);
        }
      };

      if (creativeModeRef.current && directorUnavailableReason()) return;

      // 防止重复发送
      if (isSendingRef.current) {
        console.warn(
          '[useChatHandler] Message already being sent, ignoring duplicate call'
        );
        return;
      }
      creativeAbortRef.current?.abort();
      const abortController = new AbortController();
      creativeAbortRef.current = abortController;
      const runToken = ++creativeRunTokenRef.current;
      // Capture ownership and context before the first storage await.
      const creativeMode = creativeModeRef.current;
      const directorEngine = directorEngineRef.current;
      const targetBoard = canvasBoardRef.current;
      const targetBoardId = canvasBoardIdRef.current;
      const targetBoardIdentity = canvasBoardIdentityRef.current;
      const selectedIds = [...selectedElementIdsRef.current];
      const model = temporaryModelRef.current;
      const isBoardCurrent = () => {
        const liveIdentity =
          canvasBoardIdRef.current ||
          (canvasBoardRef.current as { id?: string } | null)?.id ||
          null;
        return (
          canvasBoardRef.current === targetBoard &&
          canvasBoardIdRef.current === targetBoardId &&
          liveIdentity === targetBoardIdentity
        );
      };
      const isRunCurrent = () =>
        runToken === creativeRunTokenRef.current &&
        !abortController.signal.aborted &&
        isTargetSessionCurrent() &&
        creativeModeRef.current === creativeMode &&
        directorEngineRef.current === directorEngine &&
        (!creativeMode || isBoardCurrent());
      const directorRuntime = creativeMode && targetBoard && targetBoardIdentity
        ? new CanvasDirectorRuntime(
            targetBoard,
            targetBoardIdentity,
            crypto.randomUUID(),
            isRunCurrent,
            selectedIds
          )
        : null;
      const assistantMsgId = chatStorageService.generateId();
      let streamErrorHandled = false;
      let streamFinished = false;
      let directorProgress = '';
      let timestamp = Date.now();
      let checkpoint: Promise<void> | undefined;
      const persist = (state: DirectorHistory['state'], text: string) => {
        if (!directorRuntime) throw new Error('当前没有可用画板');
        const record = directorMessage(targetSessionId, assistantMsgId, timestamp, {
          version: 1, runId: directorRuntime.runId, boardId: directorRuntime.boardId,
          engine: directorEngine, state, steps: directorRuntime.historySteps(),
        }, text);
        // Serialize stop behind any pending write. Only the first checkpoint
        // creates a message and increments the conversation count.
        checkpoint = checkpoint
          ? checkpoint.then(() => chatStorageService.updateMessage(assistantMsgId, record))
          : chatStorageService.addMessage(record);
        return checkpoint.then(() => {
          setMessagesForTarget(prev => prev.map(message => message.id === assistantMsgId
            ? { ...message, director: record.director } : message));
          return record;
        });
      };

      isSendingRef.current = true;
      try {
        setStatusForTarget('submitted');

        // Convert to our format and save
        const ourMsg = fromChatUIMessage(msg, targetSessionId);
        timestamp = Math.max(timestamp, (ourMsg.timestamp || timestamp) + 1);
        await chatStorageService.addMessage(ourMsg);
        if (!isRunCurrent()) return;

        // Update messages state
        setMessagesForTarget((prev) => [...prev, msg]);

        // Create assistant message placeholder
        if (!isRunCurrent()) return;
        currentAssistantMsgRef.current = assistantMsgId;

        const assistantMsg: Message = {
          id: assistantMsgId,
          role: 'assistant',
          parts: [{ type: 'text', text: '' }],
        };
        setMessagesForTarget((prev) => [...prev, assistantMsg]);
        setStatusForTarget('streaming');

        // Build conversation history from raw messages (preserves workflow data)
        // Use rawMessagesRef which contains the original ChatMessage with workflow data
        const history: ChatMessage[] = rawMessagesRef.current.map(toApiMessage);
        history.push(ourMsg);

        // Also update rawMessagesRef with the new user message
        if (isTargetSessionCurrent()) {
          rawMessagesRef.current = [...rawMessagesRef.current, ourMsg];
        }

        const userContent = extractMessageText(msg);
        if (creativeMode) {
          if (!directorRuntime) throw new Error('当前没有可用画板，请打开画板后重试');
          stopDirectorRef.current = () => persist('stopped', [directorProgress, '已停止后续创作，已应用的编辑保留。'].filter(Boolean).join('\n\n'));
          await persist('review', '');
          if (!isRunCurrent()) return;
          const resultText = await withDirectorLease(directorRuntime.boardId, abortController.signal, () =>
            (directorEngine === 'codex' ? codexBridge.run.bind(codexBridge) : runProviderDirector)({
              runtime: directorRuntime,
              sessionId: targetSessionId,
              history: history.slice(0, -1),
              prompt: extractMessageText(msg),
              attachments: ourMsg.attachments || [],
              model,
              signal: abortController.signal,
              onProgress: async text => {
                if (!isRunCurrent()) return;
                directorProgress = text;
                setMessagesForTarget(prev => prev.map(message => message.id === assistantMsgId
                  ? { ...message, parts: [{ type: 'text', text }] } : message));
                await persist('review', text);
              },
            })
          );
          if (!isRunCurrent()) return;
          const saved = await persist('completed', resultText);
          if (!isRunCurrent()) return;
          rawMessagesRef.current = [...rawMessagesRef.current, saved];
          setMessagesForTarget(prev => prev.map(message => message.id === assistantMsgId
            ? { ...message, parts: [{ type: 'text', text: resultText }] } : message));
          if (isRunCurrent()) {
            currentAssistantMsgRef.current = null;
            setStatusForTarget('ready');
          }
          return;
        }
        let fullContent = '';

        await chatService.sendChatMessage(
          history.slice(0, -1), // Exclude the new user message from history
          userContent,
          ourMsg.attachments || [],
          (event) => {
            if (!isRunCurrent() || streamFinished) return;
            if (event.type === 'content' && event.content) {
              fullContent = event.content;
              setMessagesForTarget((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, parts: [{ type: 'text', text: fullContent }] }
                    : m
                )
              );
            } else if (event.type === 'done') {
              streamFinished = true;
              // 解析工具调用
              const parsedToolCalls = parseToolCalls(fullContent);
              const toolCalls = parsedToolCalls;
              const finalText = fullContent;
              if (toolCalls.length === 0) {
                setMessagesForTarget((prev) =>
                  prev.map((message) =>
                    message.id === assistantMsgId
                      ? {
                          ...message,
                          parts: [{ type: 'text', text: finalText }],
                        }
                      : message
                  )
                );
              }
              const textContent = extractTextContent(fullContent) || fullContent;

              if (toolCalls.length > 0 && onToolCallsRef.current) {
                // 为生成工具注入正确的模型
                const processedToolCalls = toolCalls.map((tc) =>
                  injectModelForGenerationTool(tc)
                );

                // 有工具调用，创建执行函数
                let execution: Promise<ToolCallResult[]> | undefined;
                const performTools = async (): Promise<ToolCallResult[]> => {
                  if (!isRunCurrent()) {
                    return processedToolCalls.map((toolCall) => ({
                      toolCall: toolCall as ToolCall,
                      success: false,
                      error:
                        '发送后画板已切换，本次操作已取消。请在目标画板重新发送。',
                    }));
                  }
                  const results: ToolCallResult[] = [];
                  for (const toolCall of processedToolCalls) {
                    await new Promise<void>((resolve) =>
                      setTimeout(resolve, 0)
                    );
                    if (!isRunCurrent()) {
                      results.push({
                        toolCall: toolCall as ToolCall,
                        success: false,
                        error: '本次创作已停止或画板已切换，剩余操作已取消。',
                      });
                      break;
                    }
                    try {
                      const result = (await mcpRegistry.executeTool(toolCall, {
                        signal: abortController.signal,
                      })) as MCPTaskResult;
                      results.push({
                        toolCall: toolCall as ToolCall,
                        success: result.success,
                        data: result.data,
                        error: result.error,
                        taskId:
                          'taskId' in result && typeof result.taskId === 'string'
                            ? result.taskId
                            : undefined,
                      });
                    } catch (error: any) {
                      results.push({
                        toolCall: toolCall as ToolCall,
                        success: false,
                        error: error.message || '工具执行失败',
                      });
                    }
                  }
                  return results;
                };
                // Repeated UI confirmation or delivery reuses the same receipt.
                const executeTools = () =>
                  execution ?? (execution = performTools());

                // 更新消息为工作流消息格式（使用特殊前缀，以便 ChatDrawer 识别并渲染 WorkflowMessageBubble）
                const workflowMessageContent = `${WORKFLOW_MESSAGE_PREFIX}${assistantMsgId}`;
                setMessagesForTarget((prev) =>
                  prev.map((m) =>
                    m.id === assistantMsgId
                      ? {
                          ...m,
                          parts: [
                            { type: 'text', text: workflowMessageContent },
                          ],
                        }
                      : m
                  )
                );

                // 触发回调，让 ChatDrawer 处理工具执行和 UI 显示
                onToolCallsRef.current(
                  processedToolCalls as ToolCall[],
                  assistantMsgId,
                  executeTools,
                  textContent,
                  targetSessionId
                );
              }

              setStatusForTarget('ready');

              // Save assistant message
              // 如果有工具调用，保存为工作流消息格式（内容使用前缀，workflow 数据由 ChatDrawer 后续更新）
              const assistantChatMsg: ChatMessage = {
                id: assistantMsgId,
                sessionId: targetSessionId,
                role: MessageRole.ASSISTANT,
                content:
                  toolCalls.length > 0
                    ? `${WORKFLOW_MESSAGE_PREFIX}${assistantMsgId}`
                    : finalText,
                timestamp: Date.now(),
                status:
                  toolCalls.length > 0
                    ? MessageStatus.STREAMING
                    : MessageStatus.SUCCESS,
              };
              chatStorageService.addMessage(assistantChatMsg);
              // Update rawMessagesRef with the assistant message
              if (isTargetSessionCurrent()) {
                rawMessagesRef.current = [
                  ...rawMessagesRef.current,
                  assistantChatMsg,
                ];
              }
              currentAssistantMsgRef.current = null;
              // 重置发送锁
              isSendingRef.current = false;
            } else if (event.type === 'error' && event.error) {
              streamFinished = true;
              streamErrorHandled = true;
              setStatusForTarget('error');

              // Display error message in chat
              const errorText = `❌ 错误: ${event.error}`;
              setMessagesForTarget((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, parts: [{ type: 'text', text: errorText }] }
                    : m
                )
              );

              // Save error message
              const errorChatMsg: ChatMessage = {
                id: assistantMsgId,
                sessionId: targetSessionId,
                role: MessageRole.ASSISTANT,
                content: errorText,
                timestamp: Date.now(),
                status: MessageStatus.FAILED,
                error: event.error,
              };
              chatStorageService.addMessage(errorChatMsg);
              // Update rawMessagesRef with the error message
              if (isTargetSessionCurrent()) {
                rawMessagesRef.current = [
                  ...rawMessagesRef.current,
                  errorChatMsg,
                ];
              }

              currentAssistantMsgRef.current = null;
              // 重置发送锁
              isSendingRef.current = false;
            }
          },
          model, // 本轮发送时捕获的模型
          systemPromptRef.current, // 普通聊天提示词
          abortController.signal
        );
      } catch (error: any) {
        if (!isRunCurrent()) return;
        if (error.message !== 'Request cancelled' && !streamErrorHandled) {
          setStatusForTarget('error');
          console.error('[useChatHandler] Stream error:', error);

          // Display error in chat
          const errorText = [directorProgress, '❌ 错误: ' + (error.message || '未知错误')].filter(Boolean).join('\n\n');
          setMessagesForTarget((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? { ...m, parts: [{ type: 'text', text: errorText }] }
                : m
            )
          );

          // Save error message
          if (targetSessionId && assistantMsgId) {
            const errorChatMsg: ChatMessage = {
              id: assistantMsgId,
              sessionId: targetSessionId,
              role: MessageRole.ASSISTANT,
              content: errorText,
              timestamp: Date.now(),
              status: MessageStatus.FAILED,
              error: error.message || '未知错误',
            };
            if (checkpoint) await persist('failed', errorText).catch(() => undefined);
            else await chatStorageService.addMessage(errorChatMsg).catch(() => undefined);
            // Update rawMessagesRef with the error message
            if (!isRunCurrent()) return;
            if (isTargetSessionCurrent()) {
              rawMessagesRef.current = [
                ...rawMessagesRef.current,
                errorChatMsg,
              ];
            }
          }
        }
        currentAssistantMsgRef.current = null;
        // 重置发送锁
        isSendingRef.current = false;
      } finally {
        if (creativeAbortRef.current === abortController) {
          stopDirectorRef.current = null;
          isSendingRef.current = false;
        }
      }
    },
    [sessionId]
  );

  // Stop generation
  const stop = useCallback(async () => {
    creativeRunTokenRef.current += 1;
    creativeAbortRef.current?.abort();
    isSendingRef.current = false;
    setStatus('ready');

    const assistantId = currentAssistantMsgRef.current;
    const stopDirector = stopDirectorRef.current;
    stopDirectorRef.current = null;
    currentAssistantMsgRef.current = null;
    if (assistantId && stopDirector) {
      const stopped = await stopDirector().catch(() => null);
      if (sessionIdRef.current !== sessionId) return;
      const text = stopped?.content || '已停止后续创作，记录保存失败，请检查画布。';
      setMessages(previous => previous.map(message => message.id === assistantId
        ? { ...message, parts: [{type:'text',text}] } : message));
      if (stopped) rawMessagesRef.current = [...rawMessagesRef.current.filter(m => m.id !== assistantId), stopped];
      return;
    }
    if (assistantId && sessionId) {
      const currentMsg = messages.find(message => message.id === assistantId);
      if (currentMsg) {
        const content = extractMessageText(currentMsg) + (creativeModeRef.current
          ? String.fromCharCode(10,10) + '已停止后续创作；已应用的编辑保留。' : '');
        const saved: ChatMessage = { id: assistantId, sessionId, role: MessageRole.ASSISTANT,
          content, timestamp: Date.now(), status: MessageStatus.SUCCESS };
        setMessages(previous => previous.map(message => message.id === assistantId
          ? { ...message, parts: [{type:'text',text:content}] } : message));
        await chatStorageService.addMessage(saved).catch(() => undefined);
        if (sessionIdRef.current === sessionId) {
          rawMessagesRef.current = [...rawMessagesRef.current.filter(message => message.id !== assistantId), saved];
        }
      }
    }
  }, [sessionId, messages]);

  // Regenerate last response
  const regenerate = useCallback(
    (_opts?: { messageId?: string }) => {
      if (messages.length < 2) return;

      // Find the last user message
      const lastUserMsgIndex = [...messages]
        .reverse()
        .findIndex((m) => m.role === 'user');
      if (lastUserMsgIndex === -1) return;

      const actualIndex = messages.length - 1 - lastUserMsgIndex;
      const lastUserMsg = messages[actualIndex];

      // Remove messages after the user message
      const newMessages = messages.slice(0, actualIndex + 1);
      setMessages(newMessages);

      // Re-send the user message
      sendMessage(lastUserMsg);
    },
    [messages, sendMessage]
  );

  // 同时设置 UI 消息和原始消息（用于工作流场景）
  const setMessagesWithRaw = useCallback(
    (newMessages: Message[], rawChatMessages?: ChatMessage[]) => {
      setMessages(newMessages);
      if (rawChatMessages) {
        rawMessagesRef.current = rawChatMessages;
      }
    },
    []
  );

  const appendMessagesWithRaw = useCallback(
    (newMessages: Message[], rawChatMessages?: ChatMessage[]) => {
      setMessages((prev) => [...prev, ...newMessages]);
      if (rawChatMessages) {
        rawMessagesRef.current = [
          ...rawMessagesRef.current,
          ...rawChatMessages,
        ];
      }
    },
    []
  );

  // 更新原始消息中的工作流数据（用于工作流更新场景）
  const updateRawMessageWorkflow = useCallback(
    (messageId: string, workflow: WorkflowMessageData) => {
      rawMessagesRef.current = rawMessagesRef.current.map((msg) =>
        msg.id === messageId ? { ...msg, workflow } : msg
      );
    },
    []
  );

  return {
    messages,
    status,
    sendMessage,
    stop,
    regenerate,
    setMessages,
    setMessagesWithRaw,
    appendMessagesWithRaw,
    updateRawMessageWorkflow,
    isLoading,
  };
}
