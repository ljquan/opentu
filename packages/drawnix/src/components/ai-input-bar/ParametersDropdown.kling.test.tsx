import React, { useState } from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ParametersDropdown } from './ParametersDropdown';

vi.mock('../shared/hover', () => ({
  HoverTip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
afterEach(cleanup);

describe('Kling independent size and ratio controls', () => {
  it('offers paired draft and final choices, all six ratios and no 4.0 controls', () => {
    const onParamChange = vi.fn();
    render(<ParametersDropdown isOpen modelId="kling-4.5-preview"
      selectedParams={{ size: '1080p', duration: '5', ratio: '16:9' }} onParamChange={onParamChange} />);
    expect(screen.getByRole('button', { name: '1080p 正片', pressed: true })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '480p 样片' }));
    expect(onParamChange).toHaveBeenCalledWith('size', '480p');
    for (const name of ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'])
      expect(screen.getByRole('button', { name })).toBeTruthy();
    expect(screen.queryByText('自适应')).toBeNull();
    expect(screen.queryByText('水印')).toBeNull();
  });

  it('allows explicit public first and last frames in the advanced controls', () => {
    const onParamChange = vi.fn();
    render(<ParametersDropdown isOpen modelId="kling-4.5-preview"
      selectedParams={{}} onParamChange={onParamChange} />);
    fireEvent.click(screen.getByLabelText('高级功能'));
    for (const [label, key] of [['首帧 URL', 'first_frame'], ['尾帧 URL', 'last_frame']]) {
      const value = 'https://img.example.org/frame.png';
      fireEvent.change(screen.getByPlaceholderText(label), { target: { value } });
      expect(onParamChange.mock.calls.at(-1)?.slice(0, 2)).toEqual([key, value]);
    }
  });

  it('preserves the other selection when changing resolution or ratio', () => {
    function Controls() {
      const [params, setParams] = useState({ size: '720p', ratio: '21:9' });
      return (
        <ParametersDropdown
          isOpen
          modelId="kling-4.0"
          selectedParams={params}
          onParamChange={(id, value) =>
            setParams((prev) => ({ ...prev, [id]: value }))
          }
        />
      );
    }
    render(<Controls />);
    const size = within(
      screen
        .getByText('视频尺寸')
        .closest('.parameters-dropdown__section') as HTMLElement
    );
    const ratio = within(
      screen
        .getByText('视频比例')
        .closest('.parameters-dropdown__section') as HTMLElement
    );
    expect(
      size.getAllByRole('button').map((button) => button.textContent)
    ).toEqual(['1080P', '720P']);
    expect(
      ratio.getAllByRole('button').map((button) => button.textContent)
    ).toEqual(['自适应', '16:9', '9:16', '1:1', '21:9']);
    fireEvent.click(size.getByRole('button', { name: '1080P' }));
    expect(
      size.getByRole('button', { name: '1080P', pressed: true })
    ).toBeTruthy();
    expect(
      ratio.getByRole('button', { name: '21:9', pressed: true })
    ).toBeTruthy();
    fireEvent.click(ratio.getByRole('button', { name: '9:16' }));
    expect(
      ratio.getByRole('button', { name: '9:16', pressed: true })
    ).toBeTruthy();
    expect(
      size.getByRole('button', { name: '1080P', pressed: true })
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: '720p · 21:9' })).toBeNull();
  });

  it('displays a saved combined size as separate selected values', () => {
    render(
      <ParametersDropdown
        isOpen
        modelId="kling-4.0"
        selectedParams={{ size: '1680x720' }}
        onParamChange={vi.fn()}
      />
    );
    expect(
      screen.getByRole('button', { name: '720P', pressed: true })
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: '21:9', pressed: true })
    ).toBeTruthy();
  });
});
