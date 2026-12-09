/**
 * useTaskExecutor Hook
 *
 * Automatically monitors and executes pending tasks in the background.
 * Handles task lifecycle: execution, timeout detection, retry logic.
 * All tasks are executed directly in the main thread.
 */

import { getFlux31TaskOutputFormat } from '../constants/flux-31-image';
import { toImageTaskError } from '../utils/image-error-details';

import { useEffect, useRef } from 'react';
import { legacyTaskQueueService } from '../services/task-queue';
import { generationAPIService } from '../services/generation-api-service';
import { characterAPIService } from '../services/character-api-service';
import { characterStorageService } from '../services/character-storage-service';
import { unifiedCacheService } from '../services/unified-cache-service';
import { Task, TaskStatus, TaskType } from '../types/task.types';
import type { CacheWarning } from '../types/cache-warning.types';
import { CharacterStatus } from '../types/character.types';
import { isResumableAsyncImageTask, isTaskTimeout } from '../utils/task-utils';
import { AI_GENERATION_CONCURRENCY_LIMIT } from '../constants/TASK_CONSTANTS';
import { classifyApiCredentialError } from '../utils/api-auth-error-event';
import {
  assertTaskInvocationRouteAvailable,
  resolveTaskInvocationRouteModel,
  shouldUseStrictTaskInvocationRoute,
} from '../services/task-invocation-route';
import { cacheRemoteUrls } from '../services/media-executor/fallback-utils';
import {
  getImageSubmissionRequestId,
  imageGenerationRecoveryService,
  isCurrentImageRecoveryAttempt,
  isImageRequestRecoveryCandidate,
} from '../services/image-generation-recovery-service';
import { isImageSubmissionOutcomeUnknownError } from '../services/provider-routing';
import {
  isPptExplainerTask,
  readPptExplainerState,
} from '../services/ppt-explainer/validation';

function inferImageFormat(url: string): string {
  const pathname = url.split(/[?#]/, 1)[0] || '';
  const extension = pathname.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  return !extension || extension === 'bin' ? 'png' : extension;
}

function createCacheUnavailableWarning(): CacheWarning {
  return {
    status: 'failed',
    reasonCode: 'unknown',
    message:
      '该资源未能缓存到浏览器，原始链接可能会过期，请尽快下载保存。',
    detectedAt: Date.now(),
    expiresHint: '原始链接可能带有效期',
  };
}

function isRecoveryWritebackWatchdogAbort(signal: AbortSignal): boolean {
  const reason = signal.reason;
  return Boolean(
    signal.aborted &&
      reason instanceof Error &&
      reason.name === 'TimeoutError' &&
      reason.message === 'Image recovery terminal callback timed out'
  );
}

async function waitForPromiseOrAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal
): Promise<T> {
  signal.throwIfAborted();

  let removeAbortListener: () => void = () => undefined;
  const aborted = new Promise<never>((_, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    removeAbortListener = () => signal.removeEventListener('abort', abort);
  });

  try {
    return await Promise.race([promise, aborted]);
  } finally {
    removeAbortListener();
  }
}

/**
 * 从 API 错误体中提取原始错误消息
 */
function extractApiErrorMessage(apiErrorBody: string): string | null {
  if (!apiErrorBody) return null;

  try {
    const parsed = JSON.parse(apiErrorBody);
    // 尝试常见的错误消息字段
    if (parsed.error?.message) return parsed.error.message;
    if (parsed.message) return parsed.message;
    if (parsed.error && typeof parsed.error === 'string') return parsed.error;
    if (parsed.detail) return parsed.detail;
    if (parsed.msg) return parsed.msg;
  } catch {
    // 如果不是 JSON，直接返回原始内容
    return apiErrorBody;
  }
  return null;
}

/**
 * Converts error to user-friendly message
 * 优先保留原始 API 错误信息，便于用户理解和反馈
 */
function getFriendlyErrorMessage(error: any): string {
  const message = error?.message || String(error);
  const apiErrorBody = error?.apiErrorBody || '';
  const httpStatus = error?.httpStatus;
  const credentialErrorKind = classifyApiCredentialError(error);

  // 首先尝试从 API 错误体中提取原始错误消息
  const apiErrorMessage = extractApiErrorMessage(apiErrorBody);

  // 检查 API 错误体中的特定错误类型
  const combinedText = `${message} ${apiErrorBody}`;
  if (
    combinedText.includes('insufficient_user_quota') ||
    combinedText.includes('预扣费额度失败')
  ) {
    return '账户额度不足，请充值后重试';
  }

  // 检查 Google Gemini 内容政策违规
  if (
    message.includes('PROHIBITED_CONTENT') ||
    message.includes('has been blocked by Google Gemini')
  ) {
    return message; // 直接返回原始错误信息，保留详细说明
  }

  // 检查 AI 模型拒绝生成的情况（返回文本而非图片）
  if (
    message.includes('cannot') ||
    message.includes('I cannot') ||
    message.includes("I can't")
  ) {
    return 'AI 拒绝生成此内容';
  }
  if (message.includes('unable to') || message.includes('not able to')) {
    return 'AI 无法处理此请求';
  }

  // HTTP 请求超时（AbortSignal.timeout）
  if (message.includes('signal') && message.includes('timed out')) {
    return '请求超时，服务器响应过慢，正在自动重试';
  }

  // 任务超时
  if (message.includes('TIMEOUT') || message.includes('超时')) {
    return '生成超时，请稍后重试';
  }

  // 网络错误
  if (
    message.includes('network') ||
    message.includes('Network') ||
    message.includes('fetch') ||
    message.includes('Failed to fetch')
  ) {
    return '网络连接失败，请检查网络后重试';
  }

  // 限流
  if (
    message.includes('rate limit') ||
    message.includes('429') ||
    httpStatus === 429
  ) {
    return '请求过于频繁，请稍后重试';
  }

  if (credentialErrorKind === 'invalid') {
    return 'API Key 无效或已过期，请重新配置';
  }

  if (credentialErrorKind === 'missing') {
    return '缺少 API Key，请先在设置中配置';
  }

  // 认证错误
  if (message.includes('401') || httpStatus === 401) {
    return '接口返回 401，请检查鉴权方式、账号权限或服务端策略';
  }

  // 权限错误（非额度问题）
  if (
    (message.includes('403') || httpStatus === 403) &&
    !apiErrorBody.includes('quota')
  ) {
    return 'API 访问被拒绝，请检查配置';
  }

  // 服务器错误 - 如果有原始 API 错误消息，附加显示
  if (message.includes('500') || httpStatus === 500) {
    return apiErrorMessage
      ? `AI 服务器内部错误: ${apiErrorMessage}`
      : 'AI 服务器内部错误，正在自动重试';
  }
  if (message.includes('502') || httpStatus === 502) {
    return apiErrorMessage
      ? `AI 服务暂时不可用: ${apiErrorMessage}`
      : 'AI 服务暂时不可用（502），正在自动重试';
  }
  if (message.includes('503') || httpStatus === 503) {
    return apiErrorMessage
      ? `AI 服务繁忙: ${apiErrorMessage}`
      : 'AI 服务繁忙（503），正在自动重试';
  }
  if (message.includes('504') || httpStatus === 504) {
    return apiErrorMessage
      ? `AI 服务响应超时: ${apiErrorMessage}`
      : 'AI 服务响应超时（504），正在自动重试';
  }

  // 如果有原始 API 错误消息，优先返回
  if (apiErrorMessage) {
    return apiErrorMessage;
  }

  // 返回原始错误消息（不再截断）
  return message;
}

/**
 * Hook for automatic task execution
 *
 * Responsibilities:
 * - Monitor pending tasks and start execution
 * - Handle task timeout detection
 * - Implement retry logic with exponential backoff
 * - Update task status based on results
 *
 * All tasks are executed in the main thread.
 *
 * @example
 * function App() {
 *   useTaskExecutor(); // Tasks will execute automatically
 *   return <YourComponents />;
 * }
 */
// 最大并发任务数，防止页面加载时大量任务同时执行导致 OOM
const MAX_CONCURRENT_TASKS = AI_GENERATION_CONCURRENCY_LIMIT;
// 页面加载后延迟执行积压任务，避免与页面初始化竞争资源
const STARTUP_DELAY_MS = 2000;

export function useTaskExecutor(isTaskStorageReady = true): void {
  const executingTasksRef = useRef<Map<string, symbol>>(new Map());
  const pendingQueueRef = useRef<Array<{ task: Task; token: symbol }>>([]);
  const timeoutCheckIntervalRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    if (!isTaskStorageReady) {
      return;
    }

    let isActive = true;
    const pendingTimeoutWritebacks = new Set<string>();

    const persistRejectedRecoveryStart = async (
      task: Task,
      requestId: string,
      startedAt: number,
      reason: 'invalid-task' | 'expired' | 'route-unavailable'
    ): Promise<void> => {
      const expired = reason === 'expired';
      const failure = {
        code: expired ? 'RECOVERY_TIMEOUT' : 'RECOVERY_ROUTE_UNAVAILABLE',
        message: expired
          ? '图片结果恢复超时'
          : '原供应商配置不可用，无法继续恢复图片结果',
        details: {
          originalError: expired
            ? 'Image recovery deadline expired'
            : 'Image recovery route is unavailable',
          timestamp: Date.now(),
        },
      };

      let lastError: unknown;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (!isActive) return;
        const current = legacyTaskQueueService.getTask(task.id);
        if (!isCurrentImageRecoveryAttempt(current, requestId, startedAt)) {
          return;
        }
        try {
          if (
            await legacyTaskQueueService.failImageAttempt(
              task.id,
              requestId,
              failure
            )
          ) {
            return;
          }
          lastError = new Error('Recovery start failure was not persisted');
        } catch (error) {
          lastError = error;
        }
      }

      console.error(
        `[TaskExecutor] Failed to persist rejected recovery start for image task ${task.id}:`,
        lastError
      );
    };

    const startImageRequestRecovery = (task: Task): boolean => {
      if (
        executingTasksRef.current.has(task.id) ||
        legacyTaskQueueService.isTaskExecutionActive(task.id)
      ) {
        imageGenerationRecoveryService.stop(task.id);
        return false;
      }

      if (!isImageRequestRecoveryCandidate(task)) {
        imageGenerationRecoveryService.stop(task.id);
        return false;
      }

      const requestId = getImageSubmissionRequestId(task);
      const startedAt = task.startedAt ?? task.createdAt;
      let resolvedUrls: string[] | null = null;
      let resolvedFormat: string | undefined;
      let cacheWarning: CacheWarning | undefined;
      const startResult = imageGenerationRecoveryService.start(task, {
        onSucceeded: async (result, signal) => {
          if (!isActive || signal.aborted) return;
          const shouldStopWriteback = () =>
            !isActive ||
            (signal.aborted && !isRecoveryWritebackWatchdogAbort(signal));
          let current = legacyTaskQueueService.getTask(task.id);
          if (!isCurrentImageRecoveryAttempt(current, requestId, startedAt)) {
            return;
          }

          if (!resolvedUrls) {
            let sources = result.urls;
            resolvedFormat = inferImageFormat(result.url);
            const outputFormat = getFlux31TaskOutputFormat(task.params);
            if (outputFormat) {
              const { resolveFlux31ImageResult } = await import('../services/model-adapters/flux-31-image-result');
              const image = await resolveFlux31ImageResult(result, outputFormat, { signal });
              sources = image.urls;
              resolvedFormat = image.format;
            }
            try {
              resolvedUrls = await waitForPromiseOrAbort(
                cacheRemoteUrls(sources, task.id, 'image', resolvedFormat, {
                  forceRemoteCache: true,
                  returnLocalCacheUrl: true,
                  cacheKey: requestId,
                  extraMetadata: task.params.assetMetadata
                    ? { ...task.params.assetMetadata }
                    : undefined,
                  resultVisibility: task.params.resultVisibility,
                  signal,
                  onCacheWarning: (warning) => {
                    cacheWarning ||= warning;
                  },
                }),
                signal
              );
            } catch (error) {
              if (shouldStopWriteback()) {
                return;
              }
              resolvedUrls = sources;
              cacheWarning ||= createCacheUnavailableWarning();
              console.warn(
                `[TaskExecutor] Failed to cache recovered image task ${task.id}, using remote URL:`,
                error
              );
            }
          }
          if (shouldStopWriteback()) {
            return;
          }

          current = legacyTaskQueueService.getTask(task.id);
          if (!isCurrentImageRecoveryAttempt(current, requestId, startedAt)) {
            return;
          }

          const completed = await legacyTaskQueueService.completeImageAttempt(
            task.id,
            requestId,
            {
              url: resolvedUrls[0] || result.url,
              urls: resolvedUrls.length > 1 ? resolvedUrls : undefined,
              format: resolvedFormat ?? inferImageFormat(result.url),
              size: 0,
              resultKind: 'image',
              ...(cacheWarning ? { cacheWarning } : {}),
            }
          );
          if (shouldStopWriteback()) {
            return;
          }
          if (!completed) {
            current = legacyTaskQueueService.getTask(task.id);
            if (isCurrentImageRecoveryAttempt(current, requestId, startedAt)) {
              throw new Error('恢复图片结果写入失败，稍后重试');
            }
            return;
          }
          current = legacyTaskQueueService.getTask(task.id);
          if (
            !current ||
            getImageSubmissionRequestId(current) !== requestId ||
            (current.startedAt || current.createdAt) !== startedAt
          ) {
            return;
          }
          if (current.status !== TaskStatus.COMPLETED || !current.result?.url) {
            if (isCurrentImageRecoveryAttempt(current, requestId, startedAt)) {
              throw new Error('恢复图片结果尚未写入完成，稍后重试');
            }
            return;
          }

          if (signal.aborted) {
            return;
          }

          try {
            await unifiedCacheService.registerImageMetadata(
              resolvedUrls[0] || result.url,
              {
                taskId: task.id,
                model: task.params.model,
                prompt: task.params.prompt,
                params: task.params,
                resultVisibility: task.params.resultVisibility,
              }
            );
          } catch (error) {
            console.error(
              `[TaskExecutor] Failed to register metadata for recovered image task ${task.id}:`,
              error
            );
          }
        },
        onFailed: async (error, signal) => {
          if (!isActive || signal.aborted) return;
          const current = legacyTaskQueueService.getTask(task.id);
          if (!isCurrentImageRecoveryAttempt(current, requestId, startedAt)) {
            return;
          }
          const failed = await legacyTaskQueueService.failImageAttempt(
            task.id,
            requestId,
            {
              code: error.code,
              message: error.message,
              details: {
                originalError: error.message,
                timestamp: Date.now(),
              },
            }
          );
          if (signal.aborted || !isActive) {
            return;
          }
          if (!failed) {
            const latest = legacyTaskQueueService.getTask(task.id);
            if (isCurrentImageRecoveryAttempt(latest, requestId, startedAt)) {
              throw new Error('恢复失败状态写入失败，稍后重试');
            }
          }
        },
      });
      if (startResult.status === 'rejected') {
        void persistRejectedRecoveryStart(
          task,
          requestId,
          startedAt,
          startResult.reason
        );
        return false;
      }
      return true;
    };

    // All tasks execute in main thread

    const claimTaskExecution = (
      taskId: string,
      expectedToken?: symbol
    ): symbol | undefined => {
      if (executingTasksRef.current.has(taskId)) {
        return undefined;
      }
      const token = legacyTaskQueueService.getTaskExecutionToken(taskId);
      if (
        !token ||
        (expectedToken && token !== expectedToken) ||
        !legacyTaskQueueService.isTaskExecutionTokenCurrent(taskId, token)
      ) {
        return undefined;
      }
      executingTasksRef.current.set(taskId, token);
      return token;
    };

    const isCurrentTaskExecution = (taskId: string, token: symbol): boolean =>
      isActive &&
      executingTasksRef.current.get(taskId) === token &&
      legacyTaskQueueService.isTaskExecutionTokenCurrent(taskId, token);

    // 尝试从等待队列中执行下一个任务（并发控制）
    // 注意：引用了 executeTask，但 executeTask 也是 const，
    // 由于 tryExecuteNext 只在异步回调中被调用，此时 executeTask 已定义
    const tryExecuteNext = () => {
      if (!isActive) return;
      while (
        pendingQueueRef.current.length > 0 &&
        executingTasksRef.current.size < MAX_CONCURRENT_TASKS
      ) {
        const next = pendingQueueRef.current.shift();
        if (next && !executingTasksRef.current.has(next.task.id)) {
          executeTask(next.task, next.token);
        }
      }
    };

    // 任务完成后释放并发槽位，触发队列中下一个任务
    const onTaskFinished = (taskId: string, token: symbol) => {
      if (executingTasksRef.current.get(taskId) !== token) {
        return;
      }
      executingTasksRef.current.delete(taskId);
      tryExecuteNext();
    };

    const resumeAudioTask = async (task: Task, expectedToken?: symbol) => {
      const taskId = task.id;
      const remoteId = task.remoteId!;

      const executionToken = claimTaskExecution(taskId, expectedToken);
      if (!executionToken) return;

      try {
        if (shouldUseStrictTaskInvocationRoute(task)) {
          assertTaskInvocationRouteAvailable('audio', task);
        }
        const result = await generationAPIService.resumeAudioGeneration(
          taskId,
          remoteId,
          resolveTaskInvocationRouteModel(task)
        );

        if (!isCurrentTaskExecution(taskId, executionToken)) return;

        legacyTaskQueueService.updateTaskStatus(taskId, TaskStatus.COMPLETED, {
          result,
        });
      } catch (error: any) {
        if (!isCurrentTaskExecution(taskId, executionToken)) return;

        const errorCode = error.code || (error.httpStatus
          ? `HTTP_${error.httpStatus}`
          : error.name || 'ERROR');
        const errorMessage = getFriendlyErrorMessage(error);
        const originalErrorInfo =
          error.fullResponse ||
          error.apiErrorBody ||
          error.message ||
          String(error);

        legacyTaskQueueService.updateTaskStatus(taskId, TaskStatus.FAILED, {
          error: {
            code: errorCode,
            message: errorMessage,
            details: {
              originalError: originalErrorInfo,
              timestamp: Date.now(),
            },
          },
        });
      } finally {
        onTaskFinished(taskId, executionToken);
      }
    };

    // Function to resume an async image task that has a remoteId
    const resumeAsyncImageTask = async (task: Task, expectedToken?: symbol) => {
      const taskId = task.id;
      const remoteId = task.remoteId!;
      const requestId = getImageSubmissionRequestId(task);

      if (legacyTaskQueueService.isTaskExecutionActive(taskId)) {
        return;
      }
      const executionToken = claimTaskExecution(taskId, expectedToken);
      if (!executionToken) return;

      try {
        if (shouldUseStrictTaskInvocationRoute(task)) {
          assertTaskInvocationRouteAvailable('image', task);
        }
        const result = await generationAPIService.resumeAsyncImageGeneration(
          taskId,
          remoteId,
          resolveTaskInvocationRouteModel(task),
          requestId
        );

        if (!isCurrentTaskExecution(taskId, executionToken)) return;

        const format = result.format || inferImageFormat(result.url);
        const originalUrls = result.urls?.length ? result.urls : [result.url];
        let resolvedUrls = originalUrls;
        let cacheWarning: CacheWarning | undefined;
        try {
          resolvedUrls = await cacheRemoteUrls(
            originalUrls,
            taskId,
            'image',
            format,
            {
              forceRemoteCache: true,
              returnLocalCacheUrl: true,
              cacheKey: requestId,
              extraMetadata: task.params.assetMetadata
                ? { ...task.params.assetMetadata }
                : undefined,
              resultVisibility: task.params.resultVisibility,
              onCacheWarning: (warning) => {
                cacheWarning ||= warning;
              },
            }
          );
        } catch (error) {
          cacheWarning ||= createCacheUnavailableWarning();
          console.warn(
            `[TaskExecutor] Failed to cache resumed async image task ${taskId}, using remote URL:`,
            error
          );
        }

        if (!isCurrentTaskExecution(taskId, executionToken)) return;
        const resolvedResult = {
          ...result,
          url: resolvedUrls[0] || result.url,
          urls: resolvedUrls.length > 1 ? resolvedUrls : undefined,
          format,
          ...(cacheWarning ? { cacheWarning } : {}),
        };

        const completed = await legacyTaskQueueService.completeImageAttempt(
          taskId,
          requestId,
          resolvedResult
        );
        if (!completed || !isCurrentTaskExecution(taskId, executionToken))
          return;

        const currentTask = legacyTaskQueueService.getTask(taskId);
        if (
          !currentTask ||
          currentTask.status !== TaskStatus.COMPLETED ||
          getImageSubmissionRequestId(currentTask) !== requestId
        ) {
          return;
        }

        if (resolvedResult.url) {
          try {
            await unifiedCacheService.registerImageMetadata(
              resolvedResult.url,
              {
                taskId: task.id,
                model: task.params.model,
                prompt: task.params.prompt,
                params: task.params,
                resultVisibility: task.params.resultVisibility,
              }
            );
          } catch (error) {
            console.error(
              `[TaskExecutor] Failed to register metadata for resumed async image task ${taskId}:`,
              error
            );
          }
        }
      } catch (error: any) {
        if (!isCurrentTaskExecution(taskId, executionToken)) return;

        const errorCode = error.code || (error.httpStatus
          ? `HTTP_${error.httpStatus}`
          : error.name || 'ERROR');
        const errorMessage = getFriendlyErrorMessage(error);
        const originalErrorInfo =
          error.fullResponse ||
          error.apiErrorBody ||
          error.message ||
          String(error);

        await legacyTaskQueueService.failImageAttempt(taskId, requestId, {
          code: errorCode,
          message: errorMessage,
          details: {
            ...toImageTaskError(error, errorCode).details,
            originalError: originalErrorInfo,
            timestamp: Date.now(),
          },
        });
      } finally {
        onTaskFinished(taskId, executionToken);
      }
    };

    // Function to execute a character task
    const executeCharacterTask = async (task: Task, expectedToken?: symbol) => {
      const taskId = task.id;

      const executionToken = claimTaskExecution(taskId, expectedToken);
      if (!executionToken) return;

      try {
        // Update status to processing
        legacyTaskQueueService.updateTaskStatus(taskId, TaskStatus.PROCESSING);

        const { sourceVideoTaskId, characterTimestamps, model, prompt } =
          task.params;

        if (!sourceVideoTaskId) {
          throw new Error('缺少源视频任务ID');
        }

        // Create character via API with polling
        const result = await characterAPIService.createCharacterWithPolling(
          {
            videoTaskId: sourceVideoTaskId,
            characterTimestamps,
            localTaskId: task.params.sourceLocalTaskId,
            sourcePrompt: prompt,
            sourceModel: model,
          },
          {
            onStatusChange: (_status: CharacterStatus) => undefined,
          }
        );

        if (!isCurrentTaskExecution(taskId, executionToken)) return;

        // Save character to storage
        await characterStorageService.saveCharacter({
          id: result.characterId,
          username: result.username,
          profilePictureUrl: result.profile_picture_url,
          permalink: result.permalink,
          sourceTaskId: task.params.sourceLocalTaskId || '',
          sourceVideoId: sourceVideoTaskId,
          sourcePrompt: prompt,
          characterTimestamps,
          status: 'completed' as CharacterStatus,
          createdAt: task.createdAt,
          completedAt: Date.now(),
        });

        if (!isCurrentTaskExecution(taskId, executionToken)) {
          await characterStorageService.deleteCharacter(result.characterId);
          return;
        }

        // Mark task as completed with character info
        legacyTaskQueueService.updateTaskStatus(taskId, TaskStatus.COMPLETED, {
          result: {
            url: result.profile_picture_url,
            format: 'character',
            size: 0,
            characterUsername: result.username,
            characterProfileUrl: result.profile_picture_url,
            characterPermalink: result.permalink,
          },
          remoteId: result.characterId,
        });
      } catch (error: any) {
        if (!isCurrentTaskExecution(taskId, executionToken)) return;

        console.error(`[TaskExecutor] Character task ${taskId} failed:`, error);

        const updatedTask = legacyTaskQueueService.getTask(taskId);
        if (!updatedTask) return;

        const errorCode = error.code || (error.httpStatus
          ? `HTTP_${error.httpStatus}`
          : error.name || 'ERROR');
        const errorMessage = getFriendlyErrorMessage(error);
        const originalErrorInfo =
          error.fullResponse ||
          error.apiErrorBody ||
          error.message ||
          String(error);
        const errorDetails = {
          ...toImageTaskError(error, errorCode).details,
          originalError: originalErrorInfo,
          timestamp: Date.now(),
        };

        // Check if we should retry - disabled, mark as failed directly
        legacyTaskQueueService.updateTaskStatus(taskId, TaskStatus.FAILED, {
          error: {
            code: errorCode,
            message: errorMessage,
            details: errorDetails,
          },
        });
      } finally {
        onTaskFinished(taskId, executionToken);
      }
    };

    // Function to execute a single task
    const executeTask = async (task: Task, expectedToken?: symbol) => {
      // Document batch tasks are started exclusively through the deferred bridge;
      // generic recovery/queue scans must never consume their pending ticket.
      if (task.params.documentBatch || task.params.workflow) {
        return;
      }
      if (expectedToken) {
        if (
          !legacyTaskQueueService.isTaskExecutionTokenCurrent(
            task.id,
            expectedToken
          )
        ) {
          return;
        }
        const currentTask = legacyTaskQueueService.getTask(task.id);
        if (!currentTask) return;
        task = currentTask;
      }
      const taskId = task.id;
      const submissionRequestId =
        task.type === TaskType.IMAGE
          ? getImageSubmissionRequestId(task)
          : undefined;
      const submissionStartedAt = task.startedAt || task.createdAt;
      let shouldStartRecoveryAfterExecution = false;

      if (isImageRequestRecoveryCandidate(task)) {
        startImageRequestRecovery(task);
        return;
      }

      if (isPptExplainerTask(task)) {
        const state = readPptExplainerState(task);
        if (state?.stage === 'review_pending') return;
        if (
          task.status !== TaskStatus.PENDING &&
          task.status !== TaskStatus.PROCESSING
        ) {
          return;
        }
        const executionToken = claimTaskExecution(taskId, expectedToken);
        if (!executionToken) return;
        try {
          const { runPptExplainerTask } = await import(
            '../services/ppt-explainer/orchestrator'
          );
          if (!isCurrentTaskExecution(taskId, executionToken)) return;
          await runPptExplainerTask(taskId);
        } finally {
          onTaskFinished(taskId, executionToken);
        }
        return;
      }

      // Check if this is a resumable async image task
      if (
        task.status === TaskStatus.PROCESSING &&
        isResumableAsyncImageTask(task)
      ) {
        return resumeAsyncImageTask(task, expectedToken);
      }

      // Skip resumable video tasks — handled by FallbackMediaExecutor.resumePendingTasks()
      if (
        task.type === TaskType.VIDEO &&
        task.remoteId &&
        task.status === TaskStatus.PROCESSING
      ) {
        return;
      }

      if (
        task.type === TaskType.AUDIO &&
        task.remoteId &&
        task.status === TaskStatus.PROCESSING
      ) {
        return resumeAudioTask(task, expectedToken);
      }

      if (task.status !== TaskStatus.PENDING) {
        return;
      }

      // Check if this is a character task
      if (task.type === TaskType.CHARACTER) {
        return executeCharacterTask(task, expectedToken);
      }

      const executionToken = claimTaskExecution(taskId, expectedToken);
      if (!executionToken) return;
      const isCurrentSubmissionAttempt = () => {
        if (!isCurrentTaskExecution(taskId, executionToken)) return false;
        if (!submissionRequestId) return true;
        const currentTask = legacyTaskQueueService.getTask(taskId);
        return Boolean(
          currentTask &&
            currentTask.status === TaskStatus.PROCESSING &&
            getImageSubmissionRequestId(currentTask) === submissionRequestId &&
            (currentTask.startedAt || currentTask.createdAt) ===
              submissionStartedAt
        );
      };

      try {
        // Update status to processing
        if (submissionRequestId) {
          const activated = await legacyTaskQueueService.activateImageAttempt(
            taskId,
            submissionRequestId
          );
          if (!activated) return;
        } else {
          legacyTaskQueueService.updateTaskStatus(
            taskId,
            TaskStatus.PROCESSING
          );
        }

        // Execute the generation
        const result = await generationAPIService.generate(
          taskId,
          task.params,
          task.type
        );

        if (!isActive || !isCurrentSubmissionAttempt()) return;

        let completed = true;
        if (submissionRequestId) {
          completed = await legacyTaskQueueService.completeImageAttempt(
            taskId,
            submissionRequestId,
            result
          );
        } else {
          legacyTaskQueueService.updateTaskStatus(
            taskId,
            TaskStatus.COMPLETED,
            { result }
          );
        }
        if (!completed || !isActive) return;
        if (submissionRequestId) {
          const currentTask = legacyTaskQueueService.getTask(taskId);
          if (
            !currentTask ||
            currentTask.status !== TaskStatus.COMPLETED ||
            getImageSubmissionRequestId(currentTask) !== submissionRequestId
          ) {
            return;
          }
        }

        // Register image/video metadata in unified cache
        if (result.url) {
          try {
            await unifiedCacheService.registerImageMetadata(result.url, {
              taskId: task.id,
              model: task.params.model,
              prompt: task.params.prompt,
              params: task.params,
              resultVisibility: task.params.resultVisibility,
            });
          } catch (error) {
            console.error(
              `[TaskExecutor] Failed to register metadata for task ${taskId}:`,
              error
            );
          }
        }
      } catch (error: any) {
        if (!isActive || !isCurrentSubmissionAttempt()) return;

        console.error(`[TaskExecutor] Task ${taskId} failed:`, error);

        const updatedTask = legacyTaskQueueService.getTask(taskId);
        if (!updatedTask) return;

        // Extract error details - 优先使用 API 返回的详细错误信息
        const errorCode = error.code || (error.httpStatus
          ? `HTTP_${error.httpStatus}`
          : error.name || 'ERROR');
        const errorMessage = getFriendlyErrorMessage(error);
        // 如果有完整响应，使用它；否则使用 API 错误体或错误消息
        const originalErrorInfo =
          error.fullResponse ||
          error.apiErrorBody ||
          error.message ||
          String(error);
        const errorDetails = {
          ...toImageTaskError(error, errorCode).details,
          originalError: originalErrorInfo,
          timestamp: Date.now(),
        };

        const taskError = {
          code: errorCode,
          message: errorMessage,
          details: errorDetails,
        };
        if (submissionRequestId) {
          if (isImageSubmissionOutcomeUnknownError(error)) {
            shouldStartRecoveryAfterExecution =
              await legacyTaskQueueService.markImageAttemptRecovering(
                taskId,
                submissionRequestId
              );
            return;
          }
          await legacyTaskQueueService.failImageAttempt(
            taskId,
            submissionRequestId,
            taskError
          );
        } else {
          // Check if we should retry - disabled, mark as failed directly
          legacyTaskQueueService.updateTaskStatus(taskId, TaskStatus.FAILED, {
            error: taskError,
          });
        }
      } finally {
        onTaskFinished(taskId, executionToken);
        if (shouldStartRecoveryAfterExecution && isActive) {
          const recoveryTask = legacyTaskQueueService.getTask(taskId);
          if (recoveryTask) {
            startImageRequestRecovery(recoveryTask);
          }
        }
      }
    };

    // 将任务加入执行队列（带并发控制）
    const enqueueTask = (task: Task) => {
      if (task.params.documentBatch || task.params.workflow) return;
      const token = legacyTaskQueueService.getTaskExecutionToken(task.id);
      if (
        !token ||
        !legacyTaskQueueService.isTaskExecutionTokenCurrent(task.id, token)
      ) {
        return;
      }

      const activeToken = executingTasksRef.current.get(task.id);
      if (activeToken) {
        if (activeToken === token) return;
        generationAPIService.cancelRequest(task.id);
        executingTasksRef.current.delete(task.id);
      }

      const queuedIndex = pendingQueueRef.current.findIndex(
        (item) => item.task.id === task.id
      );
      if (queuedIndex >= 0) {
        pendingQueueRef.current[queuedIndex] = { task, token };
        return;
      }

      if (executingTasksRef.current.size < MAX_CONCURRENT_TASKS) {
        executeTask(task, token);
      } else {
        pendingQueueRef.current.push({ task, token });
      }
    };

    // Function to check for pending tasks and resumable video tasks
    const processPendingTasks = () => {
      if (!isActive) return;

      const tasks = legacyTaskQueueService.getAllTasks();

      // Process pending tasks
      const pendingTasks = tasks.filter(
        (task) =>
          task.status === TaskStatus.PENDING &&
          readPptExplainerState(task)?.stage !== 'review_pending'
      );

      const resumablePptExplainerTasks = tasks.filter(
        (task) =>
          task.status === TaskStatus.PROCESSING && isPptExplainerTask(task)
      );

      // Process resumable tasks (processing with remoteId) — video tasks excluded, handled by FallbackMediaExecutor
      const resumableTasks = tasks.filter(
        (task) =>
          task.status === TaskStatus.PROCESSING &&
          isResumableAsyncImageTask(task)
      );
      const resumableAudioTasks = tasks.filter(
        (task) =>
          task.type === TaskType.AUDIO &&
          task.remoteId &&
          task.status === TaskStatus.PROCESSING
      );
      const recoverableImageRequestTasks = tasks.filter(
        task => !task.params.documentBatch && !task.params.workflow && isImageRequestRecoveryCandidate(task)
      );

      console.warn(
        `[TaskExecutor] processPendingTasks: ${tasks.length} total, ${pendingTasks.length} pending, ${resumableTasks.length} resumable-image, ${resumableAudioTasks.length} resumable-audio, ${resumablePptExplainerTasks.length} resumable-ppt-explainer, ${recoverableImageRequestTasks.length} recoverable-image, ${executingTasksRef.current.size} executing`
      );

      pendingTasks.forEach((task) => {
        if (!task.params.documentBatch && !task.params.workflow) {
          enqueueTask(task);
        }
      });
      resumableTasks.forEach((task) => {
        enqueueTask(task);
      });
      resumableAudioTasks.forEach((task) => {
        enqueueTask(task);
      });
      resumablePptExplainerTasks.forEach((task) => {
        enqueueTask(task);
      });
      recoverableImageRequestTasks.forEach(startImageRequestRecovery);
    };

    // Function to check for timed out tasks
    const checkTimeouts = () => {
      if (!isActive) return;

      const tasks = legacyTaskQueueService.getAllTasks();
      const processingTasks = tasks.filter(
        (task) =>
          task.status === TaskStatus.PROCESSING && !task.params.documentBatch && !task.params.workflow && !isPptExplainerTask(task)
      );

      processingTasks.forEach((task) => {
        if (isTaskTimeout(task)) {
          const isRecoveryTimeout =
            task.type === TaskType.IMAGE &&
            isImageRequestRecoveryCandidate(task);
          if (
            isRecoveryTimeout &&
            imageGenerationRecoveryService.hasPendingTerminalWriteback(task.id)
          ) {
            return;
          }
          console.warn(`[TaskExecutor] Task ${task.id} timed out`);

          if (isRecoveryTimeout) {
            imageGenerationRecoveryService.stop(task.id);
          } else {
            generationAPIService.cancelRequest(task.id);
          }

          const timeoutDetails = {
            originalError: `Task ${task.id} timed out after processing`,
            timestamp: Date.now(),
          };
          // Check if we should retry - disabled, mark as failed directly
          const timeoutError = {
            code: isRecoveryTimeout ? 'RECOVERY_TIMEOUT' : 'TIMEOUT',
            message: isRecoveryTimeout ? '图片结果恢复超时' : '任务执行超时',
            details: timeoutDetails,
          };
          if (task.type === TaskType.IMAGE) {
            const requestId = getImageSubmissionRequestId(task);
            if (pendingTimeoutWritebacks.has(task.id)) {
              return;
            }
            pendingTimeoutWritebacks.add(task.id);
            void legacyTaskQueueService
              .failImageAttempt(task.id, requestId, timeoutError)
              .catch((error) => {
                console.error(
                  '[TaskExecutor] Failed to persist image timeout:',
                  error
                );
              })
              .finally(() => {
                pendingTimeoutWritebacks.delete(task.id);
              });
          } else {
            legacyTaskQueueService.updateTaskStatus(
              task.id,
              TaskStatus.FAILED,
              { error: timeoutError }
            );
          }
        }
      });
    };

    // Subscribe to task updates to catch new pending tasks and resumable video tasks
    const subscription = legacyTaskQueueService
      .observeTaskUpdates()
      .subscribe((event) => {
        if (!isActive) return;

        if (event.type === 'taskDeleted') {
          imageGenerationRecoveryService.stop(event.task.id);
          generationAPIService.cancelRequest(event.task.id);
          executingTasksRef.current.delete(event.task.id);
          pendingQueueRef.current = pendingQueueRef.current.filter(
            (item) => item.task.id !== event.task.id
          );
          tryExecuteNext();
          return;
        }

        if (event.type === 'taskCreated' || event.type === 'taskUpdated') {
          const task = event.task;
          if (task.params.workflow) return;

          if (event.type === 'taskCreated') {
            processPendingTasks();
            return;
          }

          const isPendingOrResumable =
            task.status === TaskStatus.PENDING ||
            (task.status === TaskStatus.PROCESSING &&
              (isPptExplainerTask(task) ||
                (Boolean(task.remoteId) &&
                  (isResumableAsyncImageTask(task) ||
                    task.type === TaskType.AUDIO))));
          if (!isPendingOrResumable) {
            pendingQueueRef.current = pendingQueueRef.current.filter(
              (item) => item.task.id !== task.id
            );
          }
          if (task.status === TaskStatus.CANCELLED) {
            generationAPIService.cancelRequest(task.id);
            executingTasksRef.current.delete(task.id);
            tryExecuteNext();
          }

          if (isImageRequestRecoveryCandidate(task)) {
            startImageRequestRecovery(task);
            return;
          }
          imageGenerationRecoveryService.stop(task.id);

          // Execute pending tasks
          if (task.status === TaskStatus.PENDING) {
          if (!task.params.documentBatch && !task.params.workflow) {
              enqueueTask(task);
            }
          } else if (
            !executingTasksRef.current.has(task.id) &&
            task.status === TaskStatus.PROCESSING &&
            isPptExplainerTask(task)
          ) {
            enqueueTask(task);
          }
          // Resume async image tasks that have remoteId and are in processing state (video tasks excluded, handled by FallbackMediaExecutor)
          else if (
            !executingTasksRef.current.has(task.id) &&
            task.remoteId &&
            task.status === TaskStatus.PROCESSING &&
            isResumableAsyncImageTask(task)
          ) {
            enqueueTask(task);
          } else if (
            !executingTasksRef.current.has(task.id) &&
            task.remoteId &&
            task.type === TaskType.AUDIO &&
            task.status === TaskStatus.PROCESSING
          ) {
            enqueueTask(task);
          }
        }
      });

    // Process existing pending tasks on mount (delayed to avoid competing with page initialization)
    // The subscription above will catch tasks created/restored after this point
    const startupTimers = [0, 3000, 8000].map((delay) =>
      setTimeout(processPendingTasks, STARTUP_DELAY_MS + delay)
    );

    // Set up timeout checker (every 10 seconds)
    timeoutCheckIntervalRef.current = setInterval(checkTimeouts, 10000);

    // Cleanup
    return () => {
      isActive = false;
      subscription.unsubscribe();
      startupTimers.forEach(clearTimeout);
      pendingQueueRef.current = [];
      pendingTimeoutWritebacks.clear();

      if (timeoutCheckIntervalRef.current) {
        clearInterval(timeoutCheckIntervalRef.current);
      }

      // Cancel all ongoing requests
      executingTasksRef.current.forEach((_token, taskId) => {
        generationAPIService.cancelRequest(taskId);
      });
      executingTasksRef.current.clear();
      void import('../services/ppt-explainer/orchestrator').then(
        ({ suspendPptExplainerRuns }) => suspendPptExplainerRuns()
      );
      imageGenerationRecoveryService.stopAll();
    };
  }, [isTaskStorageReady]);
}
