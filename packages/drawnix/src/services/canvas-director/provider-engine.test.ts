import { describe, expect, it, vi } from 'vitest';
import { normalizeDirectorRead } from './provider-engine';
import { parseDirectorResponse } from './runtime';

vi.mock('../chat-service', () => ({ chatService: {} }));

const query = JSON.stringify({
  content: '查询草稿',
  next: [{ mcp: 'canvas_read_context', args: { query: '铅笔' } }],
});

describe('provider read echo', () => {
  it('normalizes exactly two identical complete reads before recording history', () => {
    for (const gap of ['', '\n', '\r\n', ' \t\n  ']) {
      expect(normalizeDirectorRead(query + gap + query)).toBe(query);
    }
    expect(normalizeDirectorRead(query)).toBe(query);
    expect(() => parseDirectorResponse(query + query)).toThrow();
  });

  it('rejects ambiguous responses, duplicate edits and oversized reads', () => {
    const edit = JSON.stringify({
      content: '编辑',
      next: [{ mcp: 'canvas_apply_operations', args: {
        operations: [{ kind: 'create_text', text: '示例' }],
      } }],
    });
    for (const raw of [
      edit + edit,
      edit + '\n' + edit,
      query + '\n' + edit,
      query + '\r\n' + query.replace('铅笔', '纸张'),
      query + '\u00a0' + query,
      query + edit,
      query + query.replace('铅笔', '纸张'),
      query + query.slice(0, -1),
      query.repeat(3),
      query.replace('铅笔', '字'.repeat(32000)).repeat(2),
      query.replace('canvas_read_context', 'director_undo_operation').repeat(2),
      JSON.stringify({ content: '结束', next: [] }).repeat(2),
    ]) {
      expect(() => parseDirectorResponse(normalizeDirectorRead(raw))).toThrow();
    }
  });
});
