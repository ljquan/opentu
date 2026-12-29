import {
  MessageRole,
  MessageStatus,
  type ChatMessage,
} from '../../types/chat.types';

export interface DirectorHistory {
  version: 1;
  boardId: string;
  engine: 'provider' | 'codex';
  runId: string;
  state: 'review' | 'completed' | 'stopped' | 'failed';
  steps: { id: string; tool: string; success: boolean; elementIds: string[] }[];
}

// Serialize a historical snapshot only. Live locks, approval callbacks, tokens,
// tool arguments and thread handles never belong to the portable format.
export function readHistory(value: unknown): DirectorHistory | undefined {
  if (!value || typeof value !== 'object') return;
  const data = value as Record<string, unknown>;
  const { boardId, engine, runId, state } = data;
  if (
    data.version !== 1 ||
    !isId(boardId) ||
    !isId(runId) ||
    (engine !== 'provider' && engine !== 'codex')
  )
    return;
  const steps: DirectorHistory['steps'] = [];
  if (Array.isArray(data.steps)) {
    for (const step of data.steps.slice(0, 48)) {
      if (
        !step ||
        !isId(step.id) ||
        !isId(step.tool) ||
        typeof step.success !== 'boolean'
      )
        continue;
      steps.push({
        id: step.id,
        tool: step.tool,
        success: step.success,
        elementIds: Array.isArray(step.elementIds)
          ? step.elementIds.slice(0, 20).filter(isId)
          : [],
      });
    }
  }
  return {
    version: 1,
    runId,
    boardId,
    engine,
    steps,
    state:
      state === 'completed' || state === 'stopped' || state === 'failed'
        ? state
        : 'review',
  };
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 200;
}

const REVIEW = '创作记录待核对。请检查画布和任务队列，刷新不会自动重放操作。';

function reviewText(text: string) {
  return text.endsWith(REVIEW)
    ? text
    : [text, REVIEW].filter(Boolean).join('\n\n');
}

// Message status describes the saved text. Only the live hook owns a stream.
// Normalize on read without rewriting older clients' data or unknown extensions.
export function historicalMessage(message: ChatMessage): ChatMessage {
  const history = readHistory(message.director);
  if (!history) return message;
  return {
    ...message,
    director: { ...message.director, ...history },
    status:
      history.state === 'failed' ? MessageStatus.FAILED : MessageStatus.SUCCESS,
    content:
      history.state === 'review'
        ? reviewText(message.content)
        : message.content,
  };
}

export function portableChatRecord(record: { key: string; value: unknown }) {
  if (
    !record.value ||
    typeof record.value !== 'object' ||
    !('director' in record.value)
  )
    return record;
  const { director, ...rest } = record.value;
  const history = readHistory(director);
  if (!history) return { key: record.key, value: rest };
  const content =
    'content' in rest && typeof rest.content === 'string' ? rest.content : '';
  return {
    key: record.key,
    value: historicalMessage({
      ...rest,
      content,
      director: history,
    } as ChatMessage),
  };
}

// Keep the fallback content readable even on clients without director support.
// Only a confirmed end event can replace a review snapshot with success.
export function directorMessage(
  sessionId: string,
  id: string,
  timestamp: number,
  director: DirectorHistory,
  text: string
): ChatMessage {
  return historicalMessage({
    id,
    timestamp,
    sessionId,
    role: MessageRole.ASSISTANT,
    director,
    status: MessageStatus.SUCCESS,
    content: text,
  });
}
