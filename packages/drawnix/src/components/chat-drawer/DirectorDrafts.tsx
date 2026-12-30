import { useEffect, useRef, useState } from 'react';
import { HoverTip } from '../shared/hover';
import {
  addSelectedElement,
  clearSelectedElement,
  type PlaitBoard,
  type PlaitElement,
} from '@plait/core';
import {
  useChatDrawer,
  type DrawerGenerationSubmitParams,
} from '../../contexts/ChatDrawerContext';
import {
  GENERATION_NODE_CHANGE,
  isGenerationNode,
  notifyGenerationNodeChange,
  snapshotGenerationReferences,
  validateGenerationNode,
  type GenerationNodeElement,
} from '../../services/generation-node';
import {
  assertConfirmedCanvasDraft,
  type ConfirmedCanvasDraft,
} from '../../services/canvas-director/draft-submission';
import { withDirectorLease } from '../../services/canvas-director/provider-engine';
import {
  resultInput,
  createShotDraft,
  canReferenceResult,
} from '../../services/canvas-director/storyboard';
import { reserveDraft } from '../../services/canvas-director/reservation';
import {
  createModelRef,
  resolveInvocationRoute,
} from '../../utils/settings-manager';
import { loadScopedAIInputModelParams } from '../../services/ai-generation-preferences-service';
import { taskQueueService } from '../../services/task-queue';
import { taskStorageReader } from '../../services/task-storage-reader';
import { TaskStatus, TaskType } from '../../types/task.types';
import { isImageGenerationAnchorElement } from '../../types/image-generation-anchor.types';
import { isGenerationProgress, readGenerationOrigin } from '../../services/generation-node-lifecycle';

function failedShots(board: PlaitBoard | null) {
  const shots = [];
  for (const anchor of board?.children || []) {
    if (!isImageGenerationAnchorElement(anchor) || anchor.phase !== 'failed')
      continue;
    const draft = readGenerationOrigin(anchor)?.draft;
    if (!draft || !anchor.workflowId) continue;
    const ids = new Set([
      anchor.primaryTaskId,
      ...(Array.isArray(anchor.taskIds) ? anchor.taskIds : []),
    ]);
    for (const id of ids) {
      const task = id && taskQueueService.getTask(id);
      if (
        !task ||
        task.type !== TaskType.IMAGE ||
        task.status !== TaskStatus.FAILED ||
        task.params.workflowId !== anchor.workflowId ||
        task.params.generationNodeId !== draft.id ||
        task.params.documentBatch ||
        task.params.workflow ||
        task.error?.code === 'SUBMISSION_PERSISTENCE_FAILED' ||
        !task.params.submissionRequestId
      )
        continue;
      shots.push({
        id: task.id,
        attempt: task.params.submissionRequestId,
        workflowId: anchor.workflowId,
        nodeId: draft.id,
        prompt: draft.generationNode.prompt,
        model: task.params.model,
      });
    }
  }
  return shots.slice(-12);
}

/** Existing v1 drafts/workflow cards own persistence, generation and retries. */
export function DirectorDrafts({
  board,
  boardId,
  sessionId,
  engine,
  disabled = false,
}: {
  board: PlaitBoard | null;
  boardId?: string | null;
  sessionId?: string | null;
  engine?: string;
  disabled?: boolean;
}) {
  const { submitGenerationFromDrawer, generationSubmitterReady } =
    useChatDrawer();
  const [drafts, setDrafts] = useState<GenerationNodeElement[]>([]);
  const [failures, setFailures] = useState<ReturnType<typeof failedShots>>([]);
  const [results, setResults] = useState<PlaitElement[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState<ConfirmedCanvasDraft[]>([]);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [running, setRunning] = useState(0);
  const [failedCount, setFailedCount] = useState(0);
  const [draftCount, setDraftCount] = useState(0);
  const [notice, setNotice] = useState('');
  const busyRef = useRef(false);
  const batch = useRef<AbortController | null>(null);
  const cancelled = useRef(false);
  const owner = useRef({ board, boardId, sessionId, engine });
  owner.current = { board, boardId, sessionId, engine };
  useEffect(() => {
    cancelled.current = false;
    setExpanded(false);
    setSelected([]);
    setPreview([]);
    setNotice('');
    return () => {
      cancelled.current = true;
      batch.current?.abort();
    };
  }, [board, boardId, sessionId, engine]);
  useEffect(() => {
    const refresh = () => {
      const retryable = failedShots(board);
      setFailures(retryable);
      setFailedCount(Math.max(retryable.length, (board?.children || []).filter(element =>
        isGenerationProgress(element) && (element.phase === 'failed' || element.workflow?.status === 'failed')
      ).length));
      setRunning((board?.children || []).filter(element =>
        isGenerationProgress(element) &&
        element.phase !== 'completed' && element.phase !== 'failed' &&
        element.workflow?.status !== 'completed' && element.workflow?.status !== 'failed' &&
        element.workflow?.status !== 'cancelled'
      ).length);
      const allDrafts = board?.children.filter(isGenerationNode) || [];
      setDraftCount(allDrafts.length);
      setDrafts(allDrafts.slice(-24));
      setResults(
        (board?.children.filter((element) => resultInput(element)) || []).slice(
          -12
        )
      );
    };
    refresh();
    const change = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.board === board && detail.dataChanged !== false) refresh();
    };
    window.addEventListener(GENERATION_NODE_CHANGE, change);
    return () => window.removeEventListener(GENERATION_NODE_CHANGE, change);
  }, [board, boardId]);

  useEffect(() => {
    if (preview.length || notice || busy) setExpanded(true);
  }, [preview.length, notice, busy]);

  const prepare = () => {
    setNotice('');
    if (!board || !boardId || !sessionId) {
      setNotice('请先在当前画板开始一轮创作');
      return;
    }
    const captured = owner.current;
    try {
      if (!selected.length || selected.length > 8)
        throw new Error('每批请选择 1–8 个草稿');
      const confirmations = selected.map((nodeId) => {
        const node = board.children.find((element) => element.id === nodeId);
        if (!isGenerationNode(node)) throw new Error('草稿已删除，请重新选择');
        const original = node.generationNode;
        const route = resolveInvocationRoute(
          original.generationType,
          original.modelRef || original.model
        );
        const modelRef = createModelRef(route.profileId, route.modelId);
        if (!modelRef || !route.apiKey || !route.baseUrl)
          throw new Error(
            '媒体模型未配置，请先点击草稿的“检查并生成”选择模型和渠道'
          );
        if (
          original.modelRef &&
          (original.modelRef.profileId !== modelRef.profileId ||
            original.modelRef.modelId !== modelRef.modelId)
        )
          throw new Error('草稿的原模型或渠道不可用，请重新选择');
        const data = structuredClone({
          ...original,
          model: route.modelId,
          modelRef,
          params: Object.keys(original.params).length
            ? original.params
            : loadScopedAIInputModelParams(
                original.generationType,
                route.modelId,
                route.profileId + '::' + route.modelId
              ),
          references: snapshotGenerationReferences(original, board.children),
        });
        if (!data.prompt.trim()) throw new Error('草稿缺少提示词，请先编辑');
        const errors = validateGenerationNode(data, board.children);
        if (errors.length) throw new Error(errors.join('；'));
        const confirmation: ConfirmedCanvasDraft = {
          board,
          boardId,
          nodeId,
          originalData: JSON.stringify(original),
          data,
          isCurrent: () =>
            !cancelled.current &&
            owner.current.board === captured.board &&
            owner.current.boardId === captured.boardId &&
            owner.current.sessionId === captured.sessionId &&
            owner.current.engine === captured.engine,
        };
        assertConfirmedCanvasDraft(confirmation, board, boardId);
        return confirmation;
      });
      if (confirmations.reduce((sum, item) => sum + item.data.count, 0) > 16)
        throw new Error(
          '每批最多生成 16 个结果，请减少草稿数量或各草稿的生成数量'
        );
      setPreview(confirmations);
    } catch (error) {
      setNotice((error as Error).message);
      setPreview([]);
    }
  };

  const submit = async () => {
    if (
      busyRef.current ||
      !preview.length ||
      disabled ||
      !sessionId ||
      !boardId
    )
      return;
    const controller = new AbortController();
    batch.current = controller;
    const batchId = crypto.randomUUID();
    busyRef.current = true;
    setBusy(true);
    setNotice('');
    const confirmations = preview;
    setPreview([]);
    let submitted = 0;
    try {
      await withDirectorLease(boardId, controller.signal, async () => {
        // Validate the entire approval before submitting its first paid request.
        for (const item of confirmations)
          assertConfirmedCanvasDraft(
            item,
            owner.current.board,
            owner.current.boardId
          );
        for (const item of confirmations) {
          assertConfirmedCanvasDraft(
            item,
            owner.current.board,
            owner.current.boardId
          );
          if (controller.signal.aborted) throw new Error('已停止后续提交');
          const data = item.data;
          const route = resolveInvocationRoute(
            data.generationType,
            data.modelRef
          );
          if (
            !route.apiKey ||
            !route.baseUrl ||
            route.profileId !== data.modelRef?.profileId ||
            route.modelId !== data.modelRef?.modelId
          )
            throw new Error('媒体模型配置已变化，请重新确认');
          let finish: (() => Promise<void>) | undefined;
          const canvasDraft: ConfirmedCanvasDraft = {
            ...item,
            isCurrent: () => item.isCurrent() && !controller.signal.aborted,
            beforeCommit: async (workflowId) => {
              finish = await reserveDraft({
                boardId,
                sessionId,
                batchId,
                workflowId,
                nodeId: item.nodeId,
                engine: engine === 'codex' ? 'codex' : 'provider',
              });
            },
          };
          const params: DrawerGenerationSubmitParams = {
            canvasDraft,
            prompt: data.prompt,
            generationType: data.generationType,
            selectedContent: data.references.map((ref) => ({
              ...ref,
              type: 'image' as const,
            })),
            selectedModel: data.model || '',
            selectedModelRef: data.modelRef,
            selectedParams: data.params,
            selectedCount: data.count,
            targetSessionId: sessionId,
          };
          if (!(await submitGenerationFromDrawer(params)))
            throw new Error('画布生成器尚未就绪，请稍后重新确认');
          if (item.board.children.some((element) => element.id === item.nodeId))
            throw new Error('生成未提交，请检查模型、参数或凭据后重新确认');
          if (!finish) throw new Error('未取得工作流编号，请先核对任务队列');
          submitted++;
          await finish();
        }
      });
      if (!confirmations[0].isCurrent()) return;
      setSelected([]);
      setNotice(
        '已将 ' +
          submitted +
          ' 个草稿交给现有生成流程。在对话中查看进度和结果。图片生成失败时，可单独重试该分镜。'
      );
    } catch (error) {
      if (!confirmations[0].isCurrent()) return;
      setSelected((previous) =>
        previous.filter(
          (id) =>
            !confirmations
              .slice(0, submitted)
              .some((item) => item.nodeId === id)
        )
      );
      setNotice(
        '已提交 ' +
          submitted +
          ' 个草稿；其余已停止。' +
          (error as Error).message +
          ' 已受理的任务可能继续产生费用。'
      );
    } finally {
      batch.current = null;
      busyRef.current = false;
      setBusy(false);
    }
  };

  const retryShot = async (shot: ReturnType<typeof failedShots>[number]) => {
    if (!board || !boardId || !sessionId || busyRef.current || disabled) return;
    const controller = new AbortController();
    batch.current = controller;
    busyRef.current = true;
    setBusy(true);
    setNotice('');
    try {
      await withDirectorLease(boardId, controller.signal, async () => {
        const check = () => {
          if (
            controller.signal.aborted ||
            board.options.readonly ||
            owner.current.board !== board ||
            owner.current.boardId !== boardId ||
            owner.current.sessionId !== sessionId ||
            owner.current.engine !== engine ||
            !failedShots(board).some(
              (item) =>
                item.id === shot.id &&
                item.attempt === shot.attempt &&
                item.nodeId === shot.nodeId
            )
          )
            throw new Error('分镜状态已变化，请核对任务队列');
        };
        check();
        const stored = await taskStorageReader.getTask(shot.id);
        if (
          stored?.status !== TaskStatus.FAILED ||
          stored.params.submissionRequestId !== shot.attempt
        )
          throw new Error('正在核对失败任务，请稍后检查任务队列');
        check();
        const finish = await reserveDraft({
          sessionId,
          boardId,
          batchId: crypto.randomUUID(),
          nodeId: shot.nodeId,
          workflowId: shot.workflowId,
          engine: engine === 'codex' ? 'codex' : 'provider',
          retry: { taskId: shot.id, attempt: shot.attempt },
        });
        check();
        const retried = await taskQueueService.retryTask(shot.id);
        if (retried === false)
          throw new Error('重试未能原子提交，请核对任务队列');
        const attempt = taskQueueService.getTask(shot.id)?.params
          .submissionRequestId;
        if (!attempt || attempt === shot.attempt)
          throw new Error('未确认重试已生效，请核对任务队列');
        await finish();
      });
    } catch (error) {
      if (!controller.signal.aborted) setNotice((error as Error).message);
    } finally {
      busyRef.current = false;
      batch.current = null;
      setBusy(false);
      setFailures(failedShots(owner.current.board));
    }
  };

  if (
    (!drafts.length &&
      !results.length &&
      !failedCount &&
      !running &&
      !notice &&
      !busy) ||
    !board
  )
    return null;
  const reuse = (result: PlaitElement, action: 'redo' | 'image' | 'video') => {
    try {
      const current = board.children.find(element => element.id === result.id);
      if (!current) throw new Error('结果已移除，请刷新后重试');
      createShotDraft(board, current, action);
      setPreview([]);
      setNotice('已新建可编辑草稿，原分镜保留。尚未提交生成。');
    } catch (error) {
      setNotice((error as Error).message);
    }
  };
  return (
    <details className="chat-drawer__director-drafts" open={expanded}
      onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>
        <span>当前画板</span>
        <span className="chat-drawer__task-counts">
          {busy ? '正在提交' : [
            draftCount ? `${draftCount} 个待确认` : '',
            running ? `${running} 个生成中` : '',
            failedCount ? `${failedCount} 个失败` : '',
          ].filter(Boolean).join(' · ') || `${results.length} 个结果`}
        </span>
      </summary>
      <div className="chat-drawer__task-details">
      <p>
        检查提示词、引用和媒体模型后再生成；费用按供应商实际用量结算。
      </p>
      {failedCount > failures.length && <p role="status">有 {failedCount - failures.length} 个失败节点，请在画布或任务队列中查看原因。</p>}
      {failures.length > 0 && (
        <section aria-label="失败分镜">
          <strong>图片生成失败</strong>
          <p>仅重试选中的失败任务，可能再次计费。请先核对任务队列。</p>
          <ul>
            {failures.map((shot) => (
              <li key={shot.id}>
                <HoverTip content={shot.prompt}>
                  <span>
                    {shot.model} · {shot.prompt}
                  </span>
                </HoverTip>
                <button
                  type="button"
                  disabled={busy || disabled}
                  onClick={() => void retryShot(shot)}
                >
                  重试此分镜
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {draftCount > drafts.length && <p>显示最近 {drafts.length} 个草稿，共 {draftCount} 个；其余可在画布中选中编辑。</p>}
      <ul className="chat-drawer__draft-list">
        {drafts.map((node, index) => (
          <li key={node.id}>
            <label>
              <input
                type="checkbox"
                aria-label={'选择生成草稿 ' + (index + 1)}
                disabled={busy || disabled}
                checked={selected.includes(node.id)}
                onChange={(event) => {
                  setPreview([]);
                  setSelected((ids) =>
                    event.target.checked
                      ? [...ids, node.id]
                      : ids.filter((id) => id !== node.id)
                  );
                }}
              />
              <span className="chat-drawer__draft-copy">
                <span className="chat-drawer__draft-kind">
                  {node.generationNode.generationType === 'video' ? '视频草稿' : '图片草稿'} · {index + 1}
                </span>
                <span className="chat-drawer__draft-prompt" title={node.generationNode.prompt}>
                  {node.generationNode.prompt || '未填写提示词'}
                </span>
              </span>
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const current = board.children.find(
                  (element) => element.id === node.id
                );
                if (!isGenerationNode(current)) return;
                clearSelectedElement(board);
                addSelectedElement(board, current);
                notifyGenerationNodeChange(board, current.id);
              }}
            >
              检查并生成
            </button>
          </li>
        ))}
      </ul>
      {drafts.length > 0 && (
        <button
          className="chat-drawer__draft-batch"
          type="button"
          disabled={
            !selected.length || busy || disabled || !generationSubmitterReady
          }
          onClick={prepare}
        >
          预览生成所选草稿
        </button>
      )}
      {preview.length > 0 && (
        <section aria-label="生成确认">
          <p>
            确认提交 {preview.length} 个草稿，共{' '}
            {preview.reduce((sum, item) => sum + item.data.count, 0)}{' '}
            个结果。此操作可能产生费用；撤销画布编辑不会撤销已受理的生成。
          </p>
          <ul>
            {preview.map((item) => (
              <li key={item.nodeId}>
                <strong>
                  {item.data.generationType === 'video' ? '视频' : '图片'} ×{' '}
                  {item.data.count} · {item.data.model}
                </strong>
                <p>
                  渠道：{item.data.modelRef?.profileId}；参考图：
                  {item.data.references.length}
                </p>
                <p>{item.data.prompt}</p>
                <pre>{JSON.stringify(item.data.params, null, 2)}</pre>
              </li>
            ))}
          </ul>
          <button
            type="button"
            disabled={busy || disabled}
            onClick={() => void submit()}
          >
            确认付费生成
          </button>
          <button type="button" onClick={() => setPreview([])}>
            取消
          </button>
        </section>
      )}
      {results.length > 0 && (
        <section aria-label="分镜结果">
          <strong>最近的分镜结果（{results.length}）</strong>
          <ul>
            {results.map((result, index) => (
              <li key={result.id}>
                <HoverTip content={resultInput(result)?.prompt}>
                  <span>
                    {index + 1}. {resultInput(result)?.prompt || '分镜'}
                  </span>
                </HoverTip>
                <button
                  type="button"
                  disabled={busy || disabled}
                  onClick={() => reuse(result, 'redo')}
                >
                  重做草稿
                </button>
                {canReferenceResult(result) && (
                  <>
                    <button
                      type="button"
                      disabled={busy || disabled}
                      onClick={() => reuse(result, 'image')}
                    >
                      参考生图
                    </button>
                    <button
                      type="button"
                      disabled={busy || disabled}
                      onClick={() => reuse(result, 'video')}
                    >
                      转视频草稿
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {busy && (
        <p role="status">
          正在提交所选草稿…{' '}
          <button type="button" onClick={() => batch.current?.abort()}>
            停止后续提交
          </button>
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      </div>
    </details>
  );
}
