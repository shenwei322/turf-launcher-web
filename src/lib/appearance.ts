export interface Appearance {
  /// 主题色（#rrggbb）。
  accent: string;
  /// 背景图片（压缩后的 data URL）；空字符串表示不设置。
  background: string;
}

export const DEFAULT_ACCENT = "#3f9d57";

export const ACCENT_PRESETS = [
  "#3f9d57",
  "#2f80ed",
  "#7b61ff",
  "#e0568a",
  "#e0873f",
  "#2fb3a3",
  "#d9534f",
  "#4b5563",
];

const STORAGE_KEY = "turf.appearance";
const MAX_BACKGROUND_BYTES = 12 * 1024 * 1024;

function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  const full =
    value.length === 3
      ? value
          .split("")
          .map((char) => char + char)
          .join("")
      : value;
  const parsed = Number.parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(parsed)) return [63, 157, 87];
  return [(parsed >> 16) & 255, (parsed >> 8) & 255, parsed & 255];
}

function shade(hex: string, delta: number): string {
  const [r, g, b] = hexToRgb(hex).map((channel) =>
    Math.max(0, Math.min(255, channel + delta))
  );
  return `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

function mix(hex: string, target: [number, number, number], ratio: number): string {
  const [r, g, b] = hexToRgb(hex).map((channel, index) =>
    Math.round(channel + (target[index] - channel) * ratio)
  );
  return `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

/// 默认主题色下这两个派生色的原值；自定义色无法用公式精确复现（最佳拟合仍差 2–10），
/// 所以默认色直接用原值，保证默认外观与改造前逐像素一致。
const DEFAULT_DEEP_RGB = "45, 118, 63";
const DEFAULT_ON_SOFT = "#6fae81";

export function loadAppearance(): Appearance {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Appearance>;
      return {
        accent: /^#[0-9a-f]{6}$/i.test(parsed.accent ?? "") ? parsed.accent! : DEFAULT_ACCENT,
        background: typeof parsed.background === "string" ? parsed.background : "",
      };
    }
  } catch {
    // 本地存储损坏时回退默认外观。
  }
  return { accent: DEFAULT_ACCENT, background: "" };
}

export function applyAppearance(appearance: Appearance) {
  const root = document.documentElement;
  const [r, g, b] = hexToRgb(appearance.accent);
  const isDefault = appearance.accent.toLowerCase() === DEFAULT_ACCENT;
  root.style.setProperty("--accent", appearance.accent);
  root.style.setProperty("--accent-hover", shade(appearance.accent, -12));
  root.style.setProperty("--accent-soft", `rgba(${r}, ${g}, ${b}, 0.12)`);
  // CSS 里所有强调色透明度都写 rgba(var(--accent-rgb), X)，换色时必须同步这三个派生值，
  // 否则页面里的选中态、描边、焦点环与投影会停留在旧主题色。
  root.style.setProperty("--accent-rgb", `${r}, ${g}, ${b}`);
  root.style.setProperty(
    "--accent-deep-rgb",
    isDefault ? DEFAULT_DEEP_RGB : hexToRgb(mix(appearance.accent, [0, 0, 0], 0.25)).join(", ")
  );
  root.style.setProperty(
    "--accent-on-soft",
    isDefault ? DEFAULT_ON_SOFT : mix(appearance.accent, [255, 255, 255], 0.22)
  );
  root.style.setProperty(
    "--app-bg",
    appearance.background ? `url("${appearance.background}")` : "none"
  );
}

export function saveAppearance(appearance: Appearance) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(appearance));
  } catch {
    // 背景图过大时可能超出 localStorage 配额；界面仍应用当前外观。
  }
  applyAppearance(appearance);
}

/// 背景图压到最长边 1920、JPEG 0.82，避免 localStorage 被原图撑爆。
export function readBackgroundFile(file: File): Promise<string> {
  if (file.size > MAX_BACKGROUND_BYTES) {
    return Promise.reject(new Error("图片不能超过 12 MB"));
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, 1920 / Math.max(image.width, image.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext("2d");
      if (!context) {
        reject(new Error("无法处理图片"));
        return;
      }
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/jpeg", 0.82));
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("无法读取图片"));
    };
    image.src = url;
  });
}
