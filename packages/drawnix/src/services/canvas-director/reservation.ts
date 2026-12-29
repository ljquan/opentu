import { chatStorageService } from '../chat-storage-service';
import { directorMessage, type DirectorHistory } from './history';

// Called under the board Web Lock. A second tab might still have the old
// draft on its canvas after the first tab released the lock. Check the
// shared IndexedDB, not just the tab's copy. Never renew an uncertain claim.
export async function reserveDraft(input: {
  sessionId: string;
  boardId: string;
  batchId: string;
  nodeId: string;
  workflowId: string;
  retry?: { taskId: string; attempt: string };
  engine: DirectorHistory['engine'];
}) {
  const { sessionId, boardId, batchId, nodeId, workflowId, engine } = input;
  const id =
    'director-media:' +
    JSON.stringify(
      input.retry
        ? [boardId, nodeId, input.retry.taskId, input.retry.attempt]
        : [boardId, nodeId]
    );
  if (await chatStorageService.getMessage(id)) {
    throw new Error(
      '该草稿已有提交记录，请先核对任务队列。需要重做时，请新建分镜草稿。'
    );
  }
  if (!workflowId || !(await chatStorageService.getSession(sessionId)))
    throw new Error('无法确认工作流或会话');
  const timestamp = Date.now();
  const history: DirectorHistory = {
    version: 1,
    runId: batchId,
    engine,
    boardId,
    state: 'review',
    steps: [
      {
        id: workflowId,
        tool: input.retry
          ? 'media.retry_generation'
          : 'media.submit_generation',
        success: false,
        elementIds: [nodeId],
      },
    ],
  };
  await chatStorageService.addMessage(
    directorMessage(
      sessionId,
      id,
      timestamp,
      history,
      '生成请求待核对 · 工作流 ' + workflowId
    )
  );
  return async () => {
    await chatStorageService.updateMessage(
      id,
      directorMessage(
        sessionId,
        id,
        timestamp,
        {
          ...history,
          state: 'completed',
          steps: [{ ...history.steps[0], success: true }],
        },
        '草稿已交给生成流程 · 工作流 ' + workflowId + '。结果以任务队列为准。'
      )
    );
  };
}
