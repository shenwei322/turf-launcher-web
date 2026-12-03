import { useEffect, useRef } from "react";
import { IdleAnimation, SkinViewer } from "skinview3d";

interface SkinViewer3DProps {
  /// 64×64 皮肤纹理地址；mc-heads 的 `/skin/<uuid>` 直出 PNG 且带 CORS 头，可直接喂给 three 的贴图加载器。
  skinUrl: string;
  /// skinview3d 的模型名：`default` 是经典（粗手臂），`slim` 是细手臂。
  model?: "default" | "slim";
  capeUrl?: string | null;
  nameTag?: string;
  showNameTag?: boolean;
  showCape?: boolean;
  height?: number;
  className?: string;
}

const SKIN_FAILED_FALLBACK = "/skins/default.png";

/// 3D 皮肤预览：外层只管挂载/销毁，贴图与开关都通过 props 同步。
export function SkinViewer3D({
  skinUrl,
  model = "default",
  capeUrl = null,
  nameTag = "",
  showNameTag = true,
  showCape = true,
  height = 340,
  className,
}: SkinViewer3DProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<SkinViewer | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const canvas = document.createElement("canvas");
    canvas.className = "skin-canvas";
    host.appendChild(canvas);

    const width = host.clientWidth || 280;
    const viewer = new SkinViewer({ canvas, width, height });
    viewer.autoRotate = true;
    viewer.autoRotateSpeed = 0.6;
    viewer.animation = new IdleAnimation();
    viewerRef.current = viewer;

    // 尺寸变化必须走 setSize：分别赋值 width/height 会让相机 aspect 停在初始值，模型被拉长。
    const resize = () => {
      viewer.setSize(host.clientWidth || width, height);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);

    return () => {
      observer.disconnect();
      viewer.dispose();
      viewerRef.current = null;
      canvas.remove();
    };
  }, [height]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    let cancelled = false;
    viewer.loadSkin(skinUrl, { model }).catch(() => {
      // 纹理取不到时退回默认皮肤，避免留一块空白画布。
      if (!cancelled) void viewer.loadSkin(SKIN_FAILED_FALLBACK, { model });
    });
    return () => {
      cancelled = true;
    };
  }, [skinUrl, model]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    if (showCape && capeUrl) {
      void viewer.loadCape(capeUrl).catch(() => undefined);
      return;
    }
    viewer.loadCape(null);
  }, [capeUrl, showCape]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    viewer.nameTag = showNameTag ? nameTag : null;
  }, [nameTag, showNameTag]);

  return <div className={`skin-viewer${className ? ` ${className}` : ""}`} ref={hostRef} />;
}
