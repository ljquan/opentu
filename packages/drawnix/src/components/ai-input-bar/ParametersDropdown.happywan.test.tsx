import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ParametersDropdown } from './ParametersDropdown';
vi.mock('../shared/hover', () => ({
  HoverTip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
afterEach(cleanup);

describe.each(['happywan', 'happywan-prime'])('%s controls', (model) => {
  it('keeps resolution and ratio independent and exposes action constraints and smart-duration cost', () => {
    function Controls() {
      const [params, setParams] = useState<Record<string, string>>({
        size: '1080P',
        ratio: '21:9',
        duration: '5',
      });
      return (
        <ParametersDropdown
          isOpen
          modelId={model}
          selectedParams={params}
          onParamChange={(key, value) =>
            setParams((prev) => ({ ...prev, [key]: value }))
          }
        />
      );
    }
    render(<Controls />);
    fireEvent.click(screen.getByRole('button', { name: '480P' }));
    expect(
      screen.getByRole('button', { name: '21:9', pressed: true })
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: '智能时长（按 45 秒预扣）' })
    );
    expect(
      screen.getByRole('button', { name: '480P', pressed: true })
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '编辑视频' }));
    expect(screen.getByText(/编辑需视频、自适应比例和智能时长/)).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: '高级功能' }));
    fireEvent.click(screen.getByRole('button', { name: '生成音轨关闭' }));
    expect(
      screen.getByRole('button', { name: '生成音轨关闭', pressed: true })
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'MOV' }));
    expect(
      screen.getByRole('button', { name: 'MOV', pressed: true })
    ).toBeTruthy();
    expect(screen.queryByText('随机种子')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});
