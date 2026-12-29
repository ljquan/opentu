import { describe, expect, it } from 'vitest';
import { MessageRole, MessageStatus } from '../../types/chat.types';
import {
  directorMessage,
  historicalMessage,
  portableChatRecord,
  readHistory,
  type DirectorHistory,
} from './history';

const legacy = {
  id: 'msg',
  sessionId: 'chat',
  content: '{"mcp":"canvas_apply_operations"}',
  timestamp: 1,
  role: MessageRole.ASSISTANT,
  status: MessageStatus.SUCCESS,
};
const common = {
  version: 1,
  boardId: 'board',
  runId: 'run',
  engine: 'codex',
} as const;

describe('director history compatibility', () => {
  it('does not rewrite old chat or interpret tool-like text', () => {
    expect(historicalMessage(legacy)).toBe(legacy);
    const row = { key: legacy.id, value: legacy };
    expect(portableChatRecord(row)).toBe(row);
  });

  it('backfills incomplete snapshots on read without persisting any approval', () => {
    const original = {
      ...legacy,
      status: MessageStatus.STREAMING,
      director: { ...common, extra: 'future' },
    } as unknown as typeof legacy & { director: DirectorHistory };
    const result = historicalMessage(original);
    expect(result).toMatchObject({
      status: MessageStatus.SUCCESS,
      director: { state: 'review', steps: [], extra: 'future' },
    });
    expect(result.content).toContain('待核对');
    expect(historicalMessage(result)).toEqual(result);
    expect(original.director.state).toBeUndefined();
    expect(original.status).toBe(MessageStatus.STREAMING);
  });

  it('only transfers bounded v1 summaries on both backup and restore', () => {
    const step = {
      id: 'tool',
      tool: 'canvas_apply_operations',
      success: true,
      elementIds: ['a', null],
      arguments: { token: 'private' },
    };
    const unsafe = {
      ...common,
      state: 'running',
      steps: [null, {}, ...Array(60).fill(step)],
      token: 'private',
      approval: true,
      threadId: 'private',
    };
    const row = {
      key: 'msg',
      value: { ...legacy, director: unsafe, unrelated: 'kept' },
    };
    const output = portableChatRecord(row);
    expect(output.value).toMatchObject({
      unrelated: 'kept',
      director: { state: 'review' },
    });
    expect(JSON.stringify(output)).not.toMatch(/private|approval|arguments/);
    expect(readHistory(unsafe)?.steps).toHaveLength(46);
    expect(readHistory(unsafe)?.steps[0].elementIds).toEqual(['a']);
    expect(portableChatRecord(JSON.parse(JSON.stringify(output)))).toEqual(
      output
    );
  });

  it('retains unknown versions locally and falls back to readable text for transfer', () => {
    const message = {
      ...legacy,
      director: { ...common, version: 9, token: 'private' },
    } as unknown as typeof legacy & { director: DirectorHistory };
    expect(historicalMessage(message)).toBe(message);
    expect(portableChatRecord({ key: 'msg', value: message }).value).toEqual(
      legacy
    );
  });

  it.each(['completed', 'stopped', 'failed'] as const)(
    'preserves %s without a live stream',
    (state) => {
      const record = directorMessage(
        'chat',
        'msg',
        1,
        { ...common, state, steps: [] },
        '结果'
      );
      expect(record.content).toBe('结果');
      expect(record.status).toBe(
        state === 'failed' ? MessageStatus.FAILED : MessageStatus.SUCCESS
      );
      expect(historicalMessage(record)).toEqual(record);
    }
  );
});
