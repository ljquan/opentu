import { KLING_45_MODEL } from '../constants/tuzi-video-models';
import { TaskStatus, TaskType, type Task } from '../types/task.types';
import { resolveTaskInvocationRouteModel } from './task-invocation-route';

export function getKlingDraftUpgrade(task: Task) {
  if (
    task.type !== TaskType.VIDEO ||
    task.status !== TaskStatus.COMPLETED ||
    task.params.model !== KLING_45_MODEL ||
    task.params.size !== '480p'
  )
    return;
  const id = task.remoteId?.trim() || task.result?.videoTaskId?.trim();
  const expires = task.result?.upgradeExpiresAt;
  const reason = !id
    ? '缺少样片任务 ID'
    : expires != null && expires <= Date.now()
    ? '样片转正期限已过'
    : undefined;
  return {
    id,
    reason,
    label:
      reason ||
      '转为 1080p 正片，单独计费' +
        (expires ? '，截止 ' + new Date(expires).toLocaleString() : ''),
  };
}

export function buildKlingDraftUpgradeParams(task: Task) {
  const upgrade = getKlingDraftUpgrade(task);
  if (!upgrade?.id || upgrade.reason)
    throw new Error(upgrade?.reason || '请选择已完成的 Kling 4.5 样片');
  const route = resolveTaskInvocationRouteModel(task);
  return {
    model: KLING_45_MODEL,
    modelRef: typeof route === 'string' ? null : route,
    prompt: '',
    size: '1080p',
    params: { draft_task_id: upgrade.id },
    sourceLocalTaskId: task.id,
  };
}
