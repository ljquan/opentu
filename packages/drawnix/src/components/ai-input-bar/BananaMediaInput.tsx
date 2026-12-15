import React, { useEffect, useRef, useState } from 'react';
import {
  BANANA_MEDIA_BYTES,
  readBananaAttachments,
  type BananaAttachment,
} from '../../constants/nano-banana';
import { unifiedCacheService } from '../../services/unified-cache-service';

interface Props {
  value?: string;
  gateway: boolean;
  onChange: (value: string) => void;
}

export function BananaMediaInput({ value, gateway, onChange }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  let items: BananaAttachment[];
  try {
    items = readBananaAttachments(value);
  } catch {
    return (
      <button type="button" onClick={() => onChange('')}>
        清除无效的参考文件记录
      </button>
    );
  }
  const update = (next: BananaAttachment[]) =>
    onChange(next.length ? JSON.stringify(next) : '');

  async function add(files: File[]) {
    if (!files.length) return;
    setError('');
    setBusy(true);
    try {
      if (items.length + files.length > 14)
        throw new Error('最多添加 14 项参考素材');
      let bytes = files.reduce((sum, file) => sum + file.size, 0);
      for (const item of items) {
        const blob = await unifiedCacheService.getCachedBlob(item.url, {
          allowNetwork: false,
        });
        if (!blob) throw new Error(`请移除并重新添加 ${item.name}`);
        bytes += blob.size;
      }
      if (bytes > BANANA_MEDIA_BYTES)
        throw new Error('视频和 PDF 合计不能超过 50 MB');
      const prepared = files.map((file) => {
        const pdf = file.type === 'application/pdf';
        if (
          !file.size ||
          (!file.type.startsWith('video/') && !(gateway && pdf))
        )
          throw new Error(`不支持文件 ${file.name}`);
        return {
          file,
          name: file.name,
          url:
            '/__aitu_cache__/banana-media/' +
            crypto.randomUUID() +
            (pdf ? '.pdf' : '.video'),
        };
      });
      const next = [...items];
      for (const { file, name, url } of prepared) {
        if (!(await unifiedCacheService.cacheToCacheStorageOnly(url, file)))
          throw new Error(`${name} 保存到本地缓存失败`);
        next.push({ url, name });
      }
      if (active.current) update(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '参考文件读取失败');
    } finally {
      setBusy(false);
    }
  }
  return (
    <fieldset disabled={busy} onKeyDown={(event) => event.stopPropagation()}>
      <input
        aria-label={gateway ? '添加视频或 PDF' : '添加视频'}
        type="file"
        multiple
        accept={gateway ? 'video/*,application/pdf' : 'video/*'}
        onChange={(event) => {
          const files = Array.from(event.target.files || []);
          event.target.value = '';
          void add(files);
        }}
      />
      {items.map((item, index) => (
        <div key={item.url + index}>
          <span>{item.name}</span>
          <button
            type="button"
            aria-label={'移除 ' + item.name}
            onClick={() => update(items.filter((_, i) => i !== index))}
          >
            移除
          </button>
          {gateway &&
            !item.url.endsWith('.pdf') &&
            (
              [
                ['startOffset', '开始秒数'],
                ['endOffset', '结束秒数'],
                ['fps', '每秒帧数'],
              ] as const
            ).map(([key, label]) => (
              <label key={key}>
                {label}
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={item[key] || ''}
                  onChange={(event) =>
                    update(
                      items.map((entry, i) =>
                        i === index
                          ? { ...entry, [key]: event.target.value }
                          : entry
                      )
                    )
                  }
                />
              </label>
            ))}
        </div>
      ))}
      {error && <div role="alert">{error}</div>}
    </fieldset>
  );
}
