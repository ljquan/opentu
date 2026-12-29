import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, X } from 'lucide-react';
import { copyToClipboard } from '../../utils/runtime-helpers';
import { codexBridge } from '../../services/canvas-director/codex-engine';
import { HoverTip } from '../shared';

export function CodexConnection() {
  const state = useSyncExternalStore(codexBridge.subscribe, codexBridge.getSnapshot);
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [panelPosition, setPanelPosition] = useState({ bottom: 0, left: 0, width: 330, maxHeight: 460 });
  const command = 'npm run codex:bridge:install && npm run codex:bridge -- --origin ' + window.location.origin;
  const handleCopy = async () => {
    try {
      await copyToClipboard(command);
      setCopied(true);
    } catch {
      setError('复制失败，请手动选择并复制启动命令。');
    }
  };
  useLayoutEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const drawerWidth = triggerRef.current?.closest('.chat-drawer')?.getBoundingClientRect().width ?? 420;
      const width = Math.min(380, drawerWidth - 32, window.innerWidth - 24);
      const contentTop = triggerRef.current?.closest('.chat-drawer__content')?.getBoundingClientRect().top ?? 0;
      setPanelPosition({
        bottom: window.innerHeight - rect.top + 8,
        left: Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12)),
        width,
        maxHeight: Math.max(0, Math.min(460, rect.top - contentTop - 16)),
      });
    };
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panelRef.current?.contains(event.target) && !triggerRef.current?.contains(event.target)) setOpen(false);
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    updatePosition();
    const observer = new ResizeObserver(updatePosition);
    const dock = triggerRef.current?.closest('.chat-drawer__composer-dock');
    if (dock) observer.observe(dock);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('keydown', dismissOnEscape, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('keydown', dismissOnEscape, true);
    };
  }, [open]);
  return <div className="chat-drawer__codex">
    <button ref={triggerRef} type="button" onClick={() => { setOpen(!open); setCopied(false); }} aria-expanded={open}>
      {state.connected ? 'Codex 已连接' : '连接本地 Codex'}
    </button>
    {state.connected && <HoverTip content={state.provider}><span>{state.model || '跟随本机配置'}</span></HoverTip>}
    {open && createPortal(<div ref={panelRef} className="chat-drawer__codex-panel" style={panelPosition} role="region" aria-label="本地 Codex 连接">
      <header className="chat-drawer__codex-panel-header">
        <div><strong>连接本地 Codex</strong><span>沿用本机的模型配置，在当前画布创作。</span></div>
        <button type="button" aria-label="关闭本地 Codex 连接面板" onClick={() => { setOpen(false); triggerRef.current?.focus(); }}><X size={16} /></button>
      </header>
      {!state.connected ? <>
        <details className="chat-drawer__codex-setup">
          <summary>首次使用？启动本地助手</summary>
          <p>在本机项目目录运行以下命令，并保持终端开启。</p>
          <code>{command}</code>
          <button className="chat-drawer__codex-copy" type="button" aria-label="复制 Codex 启动命令" onClick={() => void handleCopy()}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? '已复制命令' : '复制命令'}
          </button>
        </details>
        <form onSubmit={async event => {
        event.preventDefault(); setBusy(true); setError('');
        try { await codexBridge.connect(code); setCode(''); setOpen(false); }
        catch (reason) { setError((reason as Error).message); } finally { setBusy(false); }
      }}>
          <label>一次性配对码<input aria-label="Codex 配对码" placeholder="粘贴终端中的配对码" autoComplete="off" maxLength={80} value={code} onChange={e => setCode(e.target.value)} /></label>
          <button className="chat-drawer__codex-submit" type="submit" disabled={busy || !code.trim()}>{busy ? '连接中…' : '配对连接'}</button>
        </form>
      </> : <div className="chat-drawer__codex-connected"><span><Check size={16} />本机助手已连接</span><small>当前模型：{state.model || '跟随本机配置'}</small><button type="button" disabled={busy} onClick={async () => { setBusy(true); try { await codexBridge.disconnect(); } catch (reason) { setError((reason as Error).message); } finally { setBusy(false); } }}>断开连接并停止</button></div>}
      {(error || state.error) && <p role="alert">{error || state.error}</p>}
      <footer>推理仍发送至本机配置的模型服务；图片、视频使用画布模型。请允许本地网络访问，刷新后需重新启动助手配对。</footer>
    </div>, document.body)}
  </div>;
}
