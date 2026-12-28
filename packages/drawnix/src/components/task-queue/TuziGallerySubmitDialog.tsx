import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Dialog, MessagePlugin } from 'tdesign-react';
import type { GalleryAccess } from '../../hooks/useTuziGalleryAccess';
import { galleryResultUrls, readGalleryWork } from '../../services/tuzi-gallery-media';
import { TaskType, type Task } from '../../types/task.types';
import './tuzi-gallery-submit.scss';

const textFields = [
  { name: 'title', label: '标题', max: 100 },
  { name: 'author', label: '署名', max: 60 },
  { name: 'model_name', label: '模型', max: 180 },
  { name: 'prompt', label: '提示词', max: 8000, multiline: true },
  { name: 'description', label: '作品说明', max: 3000, multiline: true },
  { name: 'notes', label: '创作手记（选填）', max: 12000, multiline: true, optional: true },
] as const;

interface Props {
  task: Task;
  access: GalleryAccess;
  onClose: () => void;
}

interface Preview {
  index: number;
  file: File;
  url: string;
}

export function TuziGallerySubmitDialog({ task, access, onClose }: Props) {
  const urls = useMemo(() => galleryResultUrls(task), [task]);
  const [index, setIndex] = useState(0);
  const [topic, setTopic] = useState('');
  const [fields, setFields] = useState({
    title: task.result?.title || task.params.title || '',
    author: '',
    model_name: task.params.model || '',
    prompt: task.params.prompt || '',
    description: '',
    notes: '',
  });
  const [consent, setConsent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mediaError, setMediaError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const inFlight = useRef(false);

  useEffect(() => {
    const source = urls[index];
    if (!source) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      controller.abort();
      setMediaError('读取作品超时，请重试');
    }, 60_000);
    let objectUrl: string | undefined;
    setPreview(null);
    setMediaError('');
    readGalleryWork(task.type, source, controller.signal)
      .then((file) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(file);
        setPreview({ index, file, url: objectUrl });
      })
      .catch((reason) => {
        if (!controller.signal.aborted) {
          setMediaError(reason instanceof Error ? reason.message : '无法读取作品，请重试');
        }
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [attempt, index, task.type, urls]);

  const close = () => {
    if (!inFlight.current) onClose();
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (inFlight.current || uncertain) return;
    if (!access.client.isCurrentGalleryAccount()) {
      setError('兔子账户已变化，请重新绑定并重新打开投稿窗口');
      return;
    }
    if (!preview || preview.index !== index || !consent || !access.categories.some((item) => item.slug === topic)) {
      setError('请确认作品、选择分类并勾选展示授权');
      return;
    }
    const form = new FormData();
    for (const field of textFields) {
      const value = fields[field.name].trim();
      const optional = 'optional' in field && field.optional;
      if ((!optional && !value) || value.includes('\0') || Array.from(value).length > field.max) {
        setError(`${field.label}不符合要求（最多 ${field.max} 字）`);
        return;
      }
      form.set(field.name, value);
    }
    form.set('topic', topic);
    form.set('consent', 'true');
    form.set('work', preview.file);
    inFlight.current = true;
    setLoading(true);
    setError('');
    try {
      const caseId = await access.client.submitGalleryCase(form);
      MessagePlugin.success(`投稿成功，案例编号 ${caseId}，等待审核`);
      onClose();
    } catch (reason) {
      const failure = reason as { code?: string; status?: number };
      if (failure?.code === 'TOKEN_INVALID' || failure?.code === 'ACCOUNT_DISABLED') {
        setError('兔子账户不可用，请检查绑定状态后重试');
      } else if (failure?.status === 413) {
        setError('上传超过当前站点限制，请选择更小的作品');
      } else if (failure?.code === 'REQUEST_FAILED' && failure.status !== undefined && failure.status < 500) {
        setError('案例库未接受投稿，请确认分类和作品信息后重试');
      } else {
        setUncertain(true);
        setError('无法确认投稿结果。请先在兔子案例库「我的投稿」中核对，确认没有记录后再重试。');
      }
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  };

  return (
    <Dialog visible header="提交到兔子创作案例" onClose={close} footer={null}
      width={560} closeOnOverlayClick={false} closeOnEscKeydown={!loading}>
      <form className="tuzi-gallery-submit" onSubmit={submit}>
        <p>审核通过后，作品、署名、模型和提示词等信息将公开展示。</p>
        <fieldset disabled={loading}>
          {urls.length > 1 && (
            <label>作品<select value={index} onChange={(event) => setIndex(Number(event.target.value))}>
              {urls.map((_, position) => <option value={position} key={position}>结果 {position + 1}</option>)}
            </select></label>
          )}
          {preview?.index === index ? (
            <div className="tuzi-gallery-submit__preview">
              {task.type === TaskType.IMAGE && <img src={preview.url} alt="待投稿作品" />}
              {task.type === TaskType.VIDEO && <video src={preview.url} controls preload="metadata" aria-label="待投稿视频" />}
              {task.type === TaskType.AUDIO && <audio src={preview.url} controls preload="metadata" aria-label="待投稿音频" />}
            </div>
          ) : mediaError ? (
            <div role="alert">{mediaError} <Button type="button" size="small" onClick={() => setAttempt(attempt + 1)}>重新读取</Button></div>
          ) : <p role="status">正在读取作品…</p>}
          <label>分类<select value={topic} onChange={(event) => setTopic(event.target.value)}>
            <option value="">请选择分类</option>
            {access.categories.map((item) => <option key={item.slug} value={item.slug}>{item.name}</option>)}
          </select></label>
          {textFields.map((field) => {
            const props = {
              value: fields[field.name],
              onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
                setFields({ ...fields, [field.name]: event.target.value }),
            };
            return <label key={field.name}>{field.label}
              {'multiline' in field ? <textarea {...props} rows={3} /> : <input {...props} />}
            </label>;
          })}
          <label className="tuzi-gallery-submit__consent">
            <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
            我确认拥有作品的展示授权，且投稿内容不包含私人信息。
          </label>
        </fieldset>
        {error && <p role="alert" className="tuzi-gallery-submit__error">{error}</p>}
        <div className="tuzi-gallery-submit__actions">
          <Button type="button" onClick={close} disabled={loading}>取消</Button>
          {uncertain && <Button type="button" onClick={() => { setUncertain(false); setError(''); }}>已确认无记录</Button>}
          <Button type="submit" theme="primary" disabled={loading || !preview || uncertain} loading={loading}>提交审核</Button>
        </div>
      </form>
    </Dialog>
  );
}
