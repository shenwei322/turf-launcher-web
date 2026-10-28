interface PixelAvatarProps {
  tone?: number;
  size?: number;
}

const PALETTES = [
  { skin: "#c79a6b", hair: "#33231a", shadow: "#b0855f", eye: "#3e5fa8" },
  { skin: "#e6b78f", hair: "#a45f2b", shadow: "#d0a077", eye: "#3f8f4f" },
  { skin: "#b98a5e", hair: "#241d18", shadow: "#a0764c", eye: "#4a4a4a" },
];

/** 8×8 像素头像，同一个组件支持多套配色 */
export function PixelAvatar({ tone = 0, size = 28 }: PixelAvatarProps) {
  const palette = PALETTES[Math.abs(tone) % PALETTES.length];

  return (
    <svg viewBox="0 0 8 8" width={size} height={size} shapeRendering="crispEdges" aria-hidden="true">
      <rect width="8" height="8" fill={palette.skin} />
      <rect width="8" height="2" fill={palette.hair} />
      <rect x="0" y="2" width="1" height="3" fill={palette.hair} />
      <rect x="7" y="2" width="1" height="3" fill={palette.hair} />
      <rect x="1" y="3" width="1" height="1" fill="#f2f2f2" />
      <rect x="2" y="3" width="1" height="1" fill={palette.eye} />
      <rect x="5" y="3" width="1" height="1" fill={palette.eye} />
      <rect x="6" y="3" width="1" height="1" fill="#f2f2f2" />
      <rect x="3" y="4" width="2" height="1" fill={palette.shadow} />
      <rect x="2" y="5" width="4" height="1" fill={palette.shadow} />
      <rect x="2" y="6" width="4" height="1" fill={palette.hair} />
      <rect x="0" y="7" width="8" height="1" fill={palette.shadow} />
    </svg>
  );
}
