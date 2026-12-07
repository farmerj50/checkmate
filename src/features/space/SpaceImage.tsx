import { useSpaceImage } from './useSpaceImage';
export function SpaceImage({
  id,
  alt,
  className,
}: {
  id: string;
  alt: string;
  className?: string;
}) {
  const src = useSpaceImage(id);
  return src ? (
    <img src={src} alt={alt} className={className} loading="lazy" />
  ) : (
    <div
      className={`space-image-placeholder ${className ?? ''}`}
      role="img"
      aria-label={`${alt} (unavailable or loading)`}
    >
      ◇
    </div>
  );
}
