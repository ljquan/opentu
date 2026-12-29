import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Image, Pencil, Type, Video } from 'lucide-react';
import './canvas-create-menu.scss';

export type CanvasCreateAction = 'text' | 'image' | 'video' | 'edit' | 'line';
interface Props {
  x: number;
  y: number;
  hasSource: boolean;
  onAction: (action: CanvasCreateAction) => void;
  onClose: () => void;
}

/** Menu coordinates never replace the original world coordinates for creation. */
export function CanvasCreateMenu({
  x,
  y,
  hasSource,
  onAction,
  onClose,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ x, y });
  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const rect = menu.getBoundingClientRect();
    setPosition({
      x: Math.max(8, Math.min(x, window.innerWidth - rect.width - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - rect.height - 8)),
    });
    menu
      .querySelector<HTMLButtonElement>('button')
      ?.focus({ preventScroll: true });
    const outside = (event: Event) => {
      if (!menu.contains(event.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('wheel', outside, true);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('wheel', outside, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, [x, y, hasSource, onClose]);
  const actions = [
    {
      id: 'text',
      label: '文字',
      description: hasSource
        ? '看图描述、提取内容与创作'
        : '创建可编辑文本节点',
      Icon: Type,
    },
    {
      id: 'image',
      label: '图片',
      description: hasSource ? '以此图为参考创建图片节点' : '创建图片生成节点',
      Icon: Image,
    },
    {
      id: 'video',
      label: '视频',
      description: hasSource ? '用参考图创建视频节点' : '创建视频生成节点',
      Icon: Video,
    },
    ...(hasSource
      ? [
          {
            id: 'edit',
            label: '快捷编辑',
            description: '打开图片编辑器',
            Icon: Pencil,
          },
        ]
      : []),
    {
      id: 'line',
      label: '普通连线',
      description: '仅连接画布，不作为参考',
      Icon: ArrowRight,
    },
  ];
  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label="画布创建菜单"
      className="canvas-create-menu"
      style={{ left: position.x, top: position.y }}
      onContextMenu={(event) => event.preventDefault()}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape' || event.key === 'Tab') {
          if (event.key === 'Escape') {
            event.preventDefault();
          }
          onClose();
          return;
        }
        const buttons = Array.from(
          ref.current?.querySelectorAll<HTMLButtonElement>('button') || []
        );
        const index = buttons.indexOf(
          document.activeElement as HTMLButtonElement
        );
        let next: number;
        if (event.key === 'ArrowDown') next = (index + 1) % buttons.length;
        else if (event.key === 'ArrowUp')
          next = (index - 1 + buttons.length) % buttons.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = buttons.length - 1;
        else return;
        event.preventDefault();
        buttons[next]?.focus();
      }}
    >
      <div className="canvas-create-menu__title">
        {hasSource ? '引用此图片' : '创建画布节点'}
      </div>
      {actions.map(({ id, label, description, Icon }) => (
        <button
          key={id}
          type="button"
          role="menuitem"
          aria-label={label}
          className={
            'canvas-create-menu__item' +
            (id === 'line' ? ' canvas-create-menu__item--line' : '')
          }
          onClick={() => onAction(id as CanvasCreateAction)}
        >
          <Icon size={17} aria-hidden />
          <span className="canvas-create-menu__copy">
            <strong>{label}</strong>
            <span>{description}</span>
          </span>
        </button>
      ))}
    </div>,
    document.body
  );
}
