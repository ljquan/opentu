import { useEffect, useState } from 'react';
import { Button, Dialog } from 'tdesign-react';
import { CloseIcon, VideoIcon } from 'tdesign-icons-react';
import { DialogType, useDrawnix } from '../../hooks/use-drawnix';
import { useTaskQueue } from '../../hooks/useTaskQueue';
import { useI18n } from '../../i18n';
import {
  acknowledgeAnnouncement,
  getUnseenActiveAnnouncement,
  type ProductAnnouncementConfig,
} from '../../services/product-announcement-service';
import './product-announcement.scss';

const FIRST_ANNOUNCEMENT_DELAY_MS = 1200;

interface ProductAnnouncementModalProps {
  blocked?: boolean;
}

export function ProductAnnouncementModal({
  blocked = false,
}: ProductAnnouncementModalProps) {
  const { activeTasks, isLoading } = useTaskQueue();
  const { appState, openDialog } = useDrawnix();
  const { language, t } = useI18n();
  const [announcement, setAnnouncement] =
    useState<ProductAnnouncementConfig | null>(null);
  const copy = announcement?.content[language === 'en' ? 'en' : 'zh'];
  const shouldDefer =
    blocked ||
    isLoading ||
    activeTasks.length > 0 ||
    appState.openSettings ||
    appState.openCleanConfirm ||
    appState.openDialogTypes.size > 0 ||
    appState.openCommandPalette === true ||
    appState.openCanvasSearch === true;

  useEffect(() => {
    if (shouldDefer) {
      setAnnouncement(null);
      return;
    }

    let image: HTMLImageElement | undefined;
    const timeout = window.setTimeout(() => {
      const nextAnnouncement = getUnseenActiveAnnouncement();
      if (!nextAnnouncement?.image) return;

      image = new Image();
      image.onload = () => setAnnouncement(nextAnnouncement);
      image.onerror = () => setAnnouncement(null);
      image.src = nextAnnouncement.image;
    }, FIRST_ANNOUNCEMENT_DELAY_MS);

    return () => {
      window.clearTimeout(timeout);
      if (image) {
        image.onload = null;
        image.onerror = null;
      }
    };
  }, [shouldDefer]);

  const dismiss = () => {
    if (announcement) acknowledgeAnnouncement(announcement.id);
    setAnnouncement(null);
  };

  const openAnnouncementAction = () => {
    dismiss();
    if (announcement?.action?.type === 'open-video-model') {
      openDialog(DialogType.aiVideoGeneration, {
        initialModel: announcement.action.modelId,
      });
    }
  };

  if (shouldDefer || !announcement || !copy) return null;

  return (
    <Dialog
      visible
      header={false}
      footer={false}
      placement="center"
      closeBtn={false}
      closeOnOverlayClick
      closeOnEscKeydown
      onClose={dismiss}
      dialogClassName="product-announcement-dialog"
      width="min(840px, calc(100vw - 32px))"
      zIndex={5220}
    >
      <section
        aria-labelledby="product-announcement-title"
        className="product-announcement"
      >
        <button
          aria-label={t('announcement.close')}
          className="product-announcement__close"
          onClick={dismiss}
          type="button"
        >
          <CloseIcon />
        </button>
        <div className="product-announcement__visual">
          <img
            alt={copy.imageAlt}
            className="product-announcement__image"
            onError={() => setAnnouncement(null)}
            src={announcement.image}
          />
          <div className="product-announcement__visual-caption">
            <span>OPENTU · VIDEO STUDIO</span>
            <span>01 / 01</span>
          </div>
        </div>
        <div className="product-announcement__content">
          <span className="product-announcement__eyebrow">
            <span
              aria-hidden="true"
              className="product-announcement__eyebrow-dot"
            />
            {copy.eyebrow}
          </span>
          <h2 id="product-announcement-title">{copy.title}</h2>
          <p className="product-announcement__description">
            {copy.description}
          </p>
          <p className="product-announcement__detail">{copy.detail}</p>
          <div className="product-announcement__actions">
            {announcement.action && (
              <Button
                className="product-announcement__primary"
                icon={<VideoIcon />}
                onClick={openAnnouncementAction}
                size="large"
                theme="primary"
              >
                {copy.actionLabel}
              </Button>
            )}
            <button
              className="product-announcement__secondary"
              onClick={dismiss}
              type="button"
            >
              {t('announcement.acknowledge')}
            </button>
          </div>
        </div>
      </section>
    </Dialog>
  );
}
