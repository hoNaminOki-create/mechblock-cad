import { useEffect, useRef, useState } from 'react';
import { requestPartThumbnail } from '../scene/thumbnailRenderer';

interface PartThumbnailProps {
  partTypeId: string;
  color: string;
}

export function PartThumbnail({ partTypeId, color }: PartThumbnailProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [isVisible, setIsVisible] = useState(false);
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '120px' },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!isVisible) return;
    let active = true;
    const cancel = requestPartThumbnail(partTypeId, color, (url) => {
      if (active) setDataUrl(url);
    });
    return () => {
      active = false;
      cancel();
    };
  }, [isVisible, partTypeId, color]);

  return (
    <div
      ref={containerRef}
      className="w-full h-14 flex items-center justify-center rounded bg-neutral-100 border border-neutral-200/80 overflow-hidden"
    >
      {dataUrl ? (
        <img
          src={dataUrl}
          alt={partTypeId}
          draggable={false}
          className="w-full h-full object-contain pointer-events-none select-none"
        />
      ) : (
        <div className="w-10 h-6 rounded bg-neutral-200 animate-pulse" />
      )}
    </div>
  );
}
