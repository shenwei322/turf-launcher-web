export type ToastKind = "info" | "success" | "error";

export interface ToastItem {
  id: number;
  text: string;
  kind: ToastKind;
}

const LIMIT = 4;

let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeToast(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function toastSnapshot() {
  return items;
}

// 调用点只传文案，类型按措辞归类，避免每个页面都改签名。
function guessKind(text: string): ToastKind {
  if (/失败|错误|无法|超时|不可用|不存在|拒绝|超限/.test(text)) return "error";
  if (/^已|成功|完成|复制/.test(text)) return "success";
  return "info";
}

export function pushToast(text: string, kind?: ToastKind) {
  const nextKind = kind ?? guessKind(text);

  // 同一句文案连点时只保留一条并重新计时，否则连点会把四条位置占满。
  const duplicated = items.some((item) => item.text === text && item.kind === nextKind);
  const rest = duplicated ? items.filter((item) => !(item.text === text && item.kind === nextKind)) : items;

  items = [...rest, { id: nextId++, text, kind: nextKind }].slice(-LIMIT);
  emit();
}

export function dismissToast(id: number) {
  const next = items.filter((item) => item.id !== id);
  if (next.length === items.length) return;
  items = next;
  emit();
}
