/**
 * Gemini API 类型定义
 */

import type {
  ProviderAuthStrategy,
  ProviderModelBinding,
  ResolvedProviderContext,
} from '../../services/provider-routing/types';

export interface GeminiConfig {
  apiKey: string;
  baseUrl: string;
  modelName?: string;
  /** Request-local hint for structured text, never stored in provider settings. */
  responseFormat?: 'json_object';
  timeout?: number;
  authType?: ProviderAuthStrategy;
  providerType?: string;
  extraHeaders?: Record<string, string>;
  protocol?: string | null;
  binding?: ProviderModelBinding | null;
  provider?: ResolvedProviderContext | null;
}

export interface ImageInput {
  file?: File;
  base64?: string;
  url?: string;
}

export type GeminiMessagePart =
  | {
      type: 'text';
      text?: string;
    }
  | {
      type: 'image_url';
      referenceType?: 'BASE_IMAGE' | 'MASK';
      require2KSource?: boolean;
      image_url?: {
        url: string;
      };
    }
  | {
      /** base64 内联数据（视频/音频/PDF 等） */
      type: 'inline_data';
      videoMetadata?: Record<string, string | number>;
      mimeType: string;
      data: string;
    }
  | {
      /** 远程文件 URI（如 YouTube URL） */
      type: 'file_uri';
      fileUri: string;
    };

export interface GeminiMessage {
  role: 'user' | 'assistant' | 'system';
  content: GeminiMessagePart[];
}

export interface VideoGenerationOptions {
  max_tokens?: number;
  temperature?: number;
  top_p?: number;
  presence_penalty?: number;
  frequency_penalty?: number;
}

export interface GeminiResponse {
  images?: Array<{ url: string; b64_json?: string; mime_type?: string }>;
  choices: Array<{
    finish_reason?: string | null;
    message: {
      role: string;
      content: string;
    };
  }>;
}

export interface ProcessedContent {
  textContent: string;
  images: Array<{
    type: 'base64' | 'url';
    data: string;
    index: number;
  }>;
  videos?: Array<{
    type: 'url';
    data: string;
    index: number;
  }>;
  originalContent: string;
}
