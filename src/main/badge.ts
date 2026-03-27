import { nativeImage } from 'electron';

function badgeLabel(count: number): string {
  if (count > 99) {
    return '99+';
  }
  return String(count);
}

export function createUnreadOverlay(count: number) {
  if (count <= 0) {
    return null;
  }

  const label = badgeLabel(count);
  const baseSize = 64;
  const fontSize = Math.round(baseSize * (label.length > 2 ? 0.42 : 0.54));
  const textX = baseSize / 2;
  const textY = Math.round(baseSize * 0.68);
  const circleR = baseSize / 2 - 4;
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${baseSize}" height="${baseSize}" viewBox="0 0 ${baseSize} ${baseSize}">
      <circle cx="${textX}" cy="${textX}" r="${circleR}" fill="#C2410C" />
      <text x="${textX}" y="${textY}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="${fontSize}" font-weight="700" fill="#FFFFFF">${label}</text>
    </svg>
  `;
  const svgImage = nativeImage.createFromDataURL(`data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`);
  if (svgImage.isEmpty()) {
    return null;
  }
  const pngImage = nativeImage.createFromBuffer(svgImage.toPNG());
  if (pngImage.isEmpty()) {
    return null;
  }
  const resized = pngImage.resize({ width: 16, height: 16 });
  return resized.isEmpty() ? null : resized;
}
