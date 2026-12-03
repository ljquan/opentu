import React from 'react';
import { Download } from 'lucide-react';
import { useI18n } from '../../i18n';
import { ToolButton } from '../tool-button';
import './canvas-resources-button.scss';

export const CanvasResourcesButton: React.FC = () => {
  const { t } = useI18n();

  return (
    <ToolButton
      type="icon"
      icon={<Download size={20} />}
      className="canvas-resources-trigger"
      aria-label={t('resources.download')}
      tooltip={t('resources.download')}
      tooltipPlacement="right"
      visible={true}
      data-testid="toolbar-resources"
      data-track="toolbar_click_resources"
      onPointerDown={({ event }) => event.stopPropagation()}
      onClick={() => {
        window.open(
          'https://tuziapi.github.io/tuzi-switch/#td-r0-downloads',
          '_blank',
          'noopener,noreferrer'
        );
      }}
    />
  );
};
