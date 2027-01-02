/**
 * Chat Service
 *
 * Handles AI chat API communication with streaming support using the unified Gemini API client.
 * Supports generic OpenAI-compatible APIs via the client configuration.
 */

import { defaultGeminiClient } from '../utils/gemini-api';
import type { GeminiMessage } from '../utils/gemini-api/types';
import {
  buildImagePartsFromAttachmentInputs,
  buildImagePartsFromChatAttachments,
  countImageAttachmentInputs,
  countImageParts,
} from '../utils/gemini-api/message-utils';
import type { Attachment, ChatMessage, StreamEvent } from '../types/chat.types';
import { MessageRole } from '../types/chat.types';
import { analytics } from '../utils/umami-analytics';
import type { ModelRef } from '../utils/settings-manager';
import {
  getTextBindingMaxImageCount,
  resolveInvocationPlanFromRoute,
  supportsTextBindingImageInput,
} from './provider-routing';

// Current abort controller for cancellation
let currentAbortController: AbortController | null = null;

// 媒体 URL 映射，用于在响应中替换回原始 URL
interface MediaUrlMap {
  [placeholder: string]: string;
}

/**
 * 替换消息中的图片/视频 URL 为带索引的占位符，并返回映射表
 * 用于发送给文本模型时减少 token 消耗，响应后可替换回原始 URL
 */
function extractAndReplaceMediaUrls(content: string): {
  sanitized: string;
  urlMap: MediaUrlMap;
} {
  const urlMap: MediaUrlMap = {};
  let imageIndex = 1;
  let videoIndex = 1;
  let mediaIndex = 1;

  let result = content;

  // 替换 base64 图片
  result = result.replace(
    /data:image\/[^;]+;base64,[A-Za-z0-9+/=]+/g,
    (match) => {
      const placeholder = `[图片${imageIndex}]`;
      urlMap[placeholder] = match;
      imageIndex++;
      return placeholder;
    }
  );

  // 替换 base64 视频
  result = result.replace(
    /data:video\/[^;]+;base64,[A-Za-z0-9+/=]+/g,
    (match) => {
      const placeholder = `[视频${videoIndex}]`;
      urlMap[placeholder] = match;
      videoIndex++;
      return placeholder;
    }
  );

  // 替换 blob URL
  result = result.replace(/blob:[^\s"'<>]+/g, (match) => {
    const placeholder = `[媒体${mediaIndex}]`;
    urlMap[placeholder] = match;
    mediaIndex++;
    return placeholder;
  });

  // 替换远程图片 URL (常见图片扩展名)
  result = result.replace(
    /https?:\/\/[^\s"'<>]+\.(png|jpg|jpeg|gif|webp|svg|bmp)(\?[^\s"'<>]*)?/gi,
    (match) => {
      const placeholder = `[图片${imageIndex}]`;
      urlMap[placeholder] = match;
      imageIndex++;
      return placeholder;
    }
  );

  // 替换远程视频 URL (常见视频扩展名)
  result = result.replace(
    /https?:\/\/[^\s"'<>]+\.(mp4|webm|mov|avi|mkv)(\?[^\s"'<>]*)?/gi,
    (match) => {
      const placeholder = `[视频${videoIndex}]`;
      urlMap[placeholder] = match;
      videoIndex++;
      return placeholder;
    }
  );

  return { sanitized: result, urlMap };
}

/**
 * 将响应中的占位符替换回原始 URL
 */
function restoreMediaUrls(content: string, urlMap: MediaUrlMap): string {
  let result = content;
  for (const [placeholder, url] of Object.entries(urlMap)) {
    // 使用全局替换，因为模型可能多次引用同一个占位符
    result = result.split(placeholder).join(url);
  }
  return result;
}

/** Convert ChatMessage to GeminiMessage format */
async function convertToGeminiMessages(
  messages: ChatMessage[],
  options: {
    includeImageAttachments?: boolean;
    maxImageCount?: number;
  } = {}
): Promise<{
  geminiMessages: GeminiMessage[];
  urlMap: MediaUrlMap;
}> {
  const combinedUrlMap: MediaUrlMap = {};
  let remainingImageSlots = options.maxImageCount ?? Number.POSITIVE_INFINITY;

  const geminiMessages = await Promise.all(
    messages
      .filter((m) => m.status === 'success' || m.status === 'streaming')
      .map(async (m) => {
      const { sanitized, urlMap } = extractAndReplaceMediaUrls(m.content);
      // 合并 URL 映射
      Object.assign(combinedUrlMap, urlMap);
      const content: GeminiMessage['content'] = [
        { type: 'text', text: sanitized },
      ];

      if (
        options.includeImageAttachments &&
        m.role === MessageRole.USER &&
        m.attachments &&
        m.attachments.length > 0 &&
        remainingImageSlots > 0
      ) {
        const imageParts = await buildImagePartsFromChatAttachments(
          m.attachments,
          remainingImageSlots
        );
        remainingImageSlots -= imageParts.length;
        content.push(...imageParts);
      }

      return {
        role: m.role === MessageRole.USER ? 'user' : 'assistant',
        content,
      };
      })
  );

  return {
    geminiMessages: geminiMessages as GeminiMessage[],
    urlMap: combinedUrlMap,
  };
}

/** Send message and get streaming response */
export async function sendChatMessage(
  messages: ChatMessage[],
  newContent: string,
  attachments: Array<File | Attachment> = [],
  onStream: (event: StreamEvent) => void,
  temporaryModel?: string | ModelRef | null,
  systemPrompt?: string,
  requestSignal?: AbortSignal,
  responseMode: 'stream' | 'complete' = 'stream'
): Promise<string> {
  return sendChatMessageDirect(
    messages,
    newContent,
    attachments,
    onStream,
    temporaryModel,
    systemPrompt,
    requestSignal,
    responseMode
  );
}

/** Send chat message directly (legacy mode) */
async function sendChatMessageDirect(
  messages: ChatMessage[],
  newContent: string,
  attachments: Array<File | Attachment> = [],
  onStream: (event: StreamEvent) => void,
  temporaryModel?: string | ModelRef | null,
  systemPrompt?: string,
  requestSignal?: AbortSignal,
  responseMode: 'stream' | 'complete' = 'stream'
): Promise<string> {
  // Cancel any existing request
  // Director requests own cancellation; legacy callers retain stopGeneration.
  if (!requestSignal) currentAbortController?.abort();
  const controller = new AbortController();
  if (!requestSignal) currentAbortController = controller;
  const signal = requestSignal || controller.signal;
  const release = () => {
    if (currentAbortController === controller) currentAbortController = null;
  };
  const taskId = Date.now().toString();
  const startTime = Date.now();

  // 确定使用的模型名称（临时模型优先）
  const modelName =
    (typeof temporaryModel === 'string'
      ? temporaryModel
      : temporaryModel?.modelId) ||
    defaultGeminiClient.getConfig().modelName ||
    'unknown';

  try {
    // Track chat start
    analytics.trackModelCall({
      taskId,
      taskType: 'chat',
      model: modelName,
      promptLength: newContent.length,
      hasUploadedImage: attachments.length > 0,
      startTime,
    });

    // Build history with URL extraction
    const textPlan = resolveInvocationPlanFromRoute('text', temporaryModel);
    const supportsImageInput = supportsTextBindingImageInput(textPlan?.binding);
    const maxImageCount = getTextBindingMaxImageCount(textPlan?.binding);
    const currentImageCount = countImageAttachmentInputs(attachments);
    if (responseMode === 'complete' && currentImageCount > 0) {
      if (!supportsImageInput) throw new Error('当前创作模型不支持参考图片，请更换模型');
      if (currentImageCount > maxImageCount) throw new Error('参考图片数量超过当前模型上限');
    }
    const maxHistoryImageCount = Math.max(maxImageCount - currentImageCount, 0);

    const { geminiMessages: history, urlMap: historyUrlMap } =
      await convertToGeminiMessages(messages, {
        includeImageAttachments: supportsImageInput,
        maxImageCount: maxHistoryImageCount,
      });

    // Process current message content
    const { sanitized: sanitizedContent, urlMap: currentUrlMap } =
      extractAndReplaceMediaUrls(newContent);

    // 合并所有 URL 映射
    const allUrlMap: MediaUrlMap = { ...historyUrlMap, ...currentUrlMap };

    const historyImageCount = countImageParts(history);
    const remainingCurrentImageSlots = Math.max(
      maxImageCount - historyImageCount,
      0
    );

    const currentMessageContent: GeminiMessage['content'] = [
      { type: 'text', text: sanitizedContent },
    ];

    if (supportsImageInput && attachments.length > 0 && remainingCurrentImageSlots > 0) {
      const imageParts = await buildImagePartsFromAttachmentInputs(
        attachments,
        remainingCurrentImageSlots
      );
      currentMessageContent.push(...imageParts);
    }

    // Combine into full message list
    const geminiMessages: GeminiMessage[] = [];

    // 如果有系统提示词，插入到开头
    if (systemPrompt) {
      geminiMessages.push({
        role: 'system',
        content: [{ type: 'text', text: systemPrompt }],
      });
    }

    // 添加历史消息和当前消息
    geminiMessages.push(...history, {
      role: 'user',
      content: currentMessageContent,
    });

    let fullContent = '';

    const publish = (content: string) => {
      if (signal.aborted) return;
      fullContent = restoreMediaUrls(content, allUrlMap);
      onStream({ type: 'content', content: fullContent });
    };
    // Structured canvas operations must arrive as a complete response. Ordinary
    // chat still displays accumulated text as it streams in.
    const response = await defaultGeminiClient.sendChat(
      geminiMessages,
      responseMode === 'complete' ? undefined : publish,
      signal,
      temporaryModel || undefined,
      responseMode === 'complete' ? 'json_object' : undefined
    );
    if (responseMode === 'complete' && !signal.aborted) {
      const choice = response?.choices?.[0];
      if (choice?.finish_reason != null && choice.finish_reason !== 'stop') {
        throw new Error('模型未正常结束响应，已停止本轮操作。');
      }
      const content = choice?.message?.content;
      if (typeof content !== 'string' || !content.trim()) {
        throw new Error('模型未返回可用的创作内容。');
      }
      publish(content);
    }

    if (signal.aborted) {
      throw new Error('Request cancelled');
    }

    // Track success
    const duration = Date.now() - startTime;
    analytics.trackModelSuccess({
      taskId,
      taskType: 'chat',
      model: modelName,
      duration,
      resultSize: fullContent.length,
    });

    onStream({ type: 'done' });
    release();
    return fullContent;
  } catch (error: any) {
    release();
    const duration = Date.now() - startTime;

    if (
      signal.aborted ||
      error.message === 'Request cancelled' ||
      error.name === 'AbortError'
    ) {
      analytics.trackTaskCancellation({
        taskId,
        taskType: 'chat',
        duration,
      });
      onStream({ type: 'done' });
      throw new Error('Request cancelled');
    }

    const errorMessage =
      error instanceof Error ? error.message : 'Unknown error occurred';

    analytics.trackModelFailure({
      taskId,
      taskType: 'chat',
      model: modelName,
      duration,
      error: errorMessage,
    });

    onStream({ type: 'error', error: errorMessage });
    throw error;
  }
}

/** Stop current generation */
export function stopGeneration(): void {
  if (currentAbortController) {
    currentAbortController.abort();
    currentAbortController = null;
  }
}

/** Check if generation is in progress */
export function isGenerating(): boolean {
  return currentAbortController !== null;
}

// Export as service object
export const chatService = {
  sendChatMessage,
  stopGeneration,
  isGenerating,
};
