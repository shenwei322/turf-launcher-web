interface GrassBlockProps {
  size?: number;
  className?: string;
}

/** 等轴测草方块，纯 SVG，无外部资源 */
export function GrassBlock({ size = 96, className }: GrassBlockProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      className={className}
      aria-hidden="true"
      shapeRendering="geometricPrecision"
    >
      {/* 右侧面 */}
      <polygon points="94,27 50,50 50,96 94,73" fill="#6b5236" />
      <polygon points="94,27 50,50 50,58 94,35" fill="#4a8334" />
      <polygon points="62,59 68,62 62,65 56,62" fill="#5b452d" />
      <polygon points="80,50 86,53 80,56 74,53" fill="#775c3d" />

      {/* 左侧面 */}
      <polygon points="6,27 50,50 50,96 6,73" fill="#8a6b48" />
      <polygon points="6,27 50,50 50,58 6,35" fill="#5ea344" />
      <polygon points="15,48 21,51 15,54 9,51" fill="#7a5d3e" />
      <polygon points="33,59 39,62 33,65 27,62" fill="#9c7c55" />
      <polygon points="18,68 24,71 18,74 12,71" fill="#7a5d3e" />

      {/* 顶面 */}
      <polygon points="50,4 94,27 50,50 6,27" fill="#74c25e" />
      <polygon points="34,25 40,28 34,31 28,28" fill="#63af4e" />
      <polygon points="60,35 66,38 60,41 54,38" fill="#63af4e" />
      <polygon points="66,20 70,22 66,24 62,22" fill="#85cf6e" />
      <polygon points="26,34 30,36 26,38 22,36" fill="#85cf6e" />
    </svg>
  );
}
