import type { DrawnixBoard } from '../hooks/use-drawnix';

function readText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  const record = value as Record<string, unknown>;
  if (typeof record.text === 'string') return record.text;
  if (Array.isArray(record.children)) {
    return record.children.map(readText).filter(Boolean).join('');
  }
  return '';
}

/** Build a small, text-only snapshot of the currently selected canvas items. */
export function buildCanvasDirectorContext(
  board: DrawnixBoard | null,
  selectedIds: string[]
): string {
  if (!board) {
    return '创作模式已开启，但当前没有可用画板。不要调用画布工具。';
  }
  const selected = selectedIds
    .slice(0, 20)
    .map((id) => board.children.find((element) => element.id === id))
    .filter((element): element is NonNullable<typeof element> => !!element)
    .map((element) => {
      const record = element as typeof element & Record<string, unknown>;
      const points = record.points;
      const point = Array.isArray(points) ? points[0] : undefined;
      const text = readText(record.text);
      const title = typeof record.title === 'string' ? record.title : '';
      const generationNode = record.generationNode;
      const generationPrompt =
        generationNode && typeof generationNode === 'object' &&
        'prompt' in generationNode && typeof generationNode.prompt === 'string'
          ? generationNode.prompt
          : '';
      return {
        id: element.id,
        type: element.type,
        text: (text || title || generationPrompt || '').slice(0, 1200),
        position: Array.isArray(point) ? point : undefined,
      };
    });
  return [
    '你当前处于 OpenTu 画布创作模式。',
    '只能通过 insert_to_canvas 工具写入画布；不要调用媒体生成、文件、网络或其他工具。',
    '需要创作的文字、分镜说明、方案卡片请作为工具参数插入；只在成功回执后报告已落到画布。',
    '当前选中元素（最多 20 项；未选中时为空）：',
    JSON.stringify(selected),
  ].join('\n');
}
