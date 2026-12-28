import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { chatStorageService as storage } from '../chat-storage-service';
import { reserveDraft } from './reservation';

it('blocks both uncertain and committed workflow resubmissions across sessions', async () => {
  const session = await storage.createSession();
  const other = await storage.createSession();
  const input = {
    boardId: session.id,
    nodeId: 'one',
    workflowId: 'first',
    batchId: 'batch',
    engine: 'provider' as const,
    sessionId: session.id,
  };
  const finish = await reserveDraft(input);
  const second = { ...input, workflowId: 'second', sessionId: other.id };
  await expect(reserveDraft(second)).rejects.toThrow('已有提交记录');
  const [message] = await storage.getMessages(session.id);
  expect(message.director?.state).toBe('review');
  await finish();
  await expect(reserveDraft(second)).rejects.toThrow('已有提交记录');
  expect((await storage.getMessage(message.id))?.director).toMatchObject({
    state: 'completed',
    steps: [{ id: 'first', success: true, elementIds: ['one'] }],
  });
  expect((await storage.getSession(session.id))?.messageCount).toBe(1);
  await reserveDraft({ ...second, nodeId: 'redo' });
  await reserveDraft({ ...second, boardId: 'different' });
  expect(await storage.getMessages(other.id)).toHaveLength(2);
});

it('refuses a missing workflow or removed session', async () => {
  const session = await storage.createSession();
  const input = {
    boardId: session.id,
    nodeId: 'one',
    workflowId: '',
    batchId: 'batch',
    engine: 'codex' as const,
    sessionId: session.id,
  };
  await expect(reserveDraft(input)).rejects.toThrow('工作流或会话');
  await storage.deleteSession(session.id);
  await expect(reserveDraft({ ...input, workflowId: 'first' })).rejects.toThrow(
    '工作流或会话'
  );
});

it('retains local extensions on completion and rejects a write for another run', async () => {
  const session = await storage.createSession();
  const finish = await reserveDraft({
    sessionId: session.id,
    boardId: session.id,
    batchId: 'batch',
    nodeId: 'shot',
    workflowId: 'wf',
    engine: 'provider',
  });
  const [message] = await storage.getMessages(session.id);
  const extended = { ...message.director!, futureField: 'keep' };
  await storage.updateMessage(message.id, { director: extended });
  await finish();
  await expect(
    storage.updateMessage(message.id, {
      director: { ...extended, runId: 'wrong' },
    })
  ).rejects.toThrow('归属');
  expect((await storage.getMessage(message.id))?.director).toMatchObject({
    state: 'completed',
    futureField: 'keep',
    runId: 'batch',
  });
});

it('allows one explicit retry per failed task attempt, independently of the original draft', async () => {
  const session = await storage.createSession();
  const input = {
    boardId: session.id,
    nodeId: 'shot',
    workflowId: 'wf',
    batchId: 'batch',
    engine: 'provider' as const,
    sessionId: session.id,
  };
  await (
    await reserveDraft(input)
  )();
  const retry = { taskId: 'task', attempt: 'failed-attempt' };
  const finish = await reserveDraft({ ...input, retry });
  await expect(reserveDraft({ ...input, retry })).rejects.toThrow(
    '已有提交记录'
  );
  await finish();
  await expect(reserveDraft({ ...input, retry })).rejects.toThrow(
    '已有提交记录'
  );
  await reserveDraft({ ...input, retry: { ...retry, attempt: 'new-failure' } });
  expect(await storage.getMessages(session.id)).toHaveLength(3);
});
