import manifest from '@/data/galleryImages.json';

/** source → [file token, ...widths]. Made by scripts/build-gallery-images.mjs. */
const images = manifest as Record<string, (string | number)[]>;

/** Exact local-source list only. New/remote photos return undefined and keep their original src. */
export function gallerySrcSet(source: string): string | undefined {
  if (!Object.prototype.hasOwnProperty.call(images, source)) return undefined;
  const [token, ...widths] = images[source];
  return widths.map((width) => `/gallery-images/${token}-${width}.webp ${width}w`).join(', ');
}
