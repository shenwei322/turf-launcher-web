import { Check, LoaderCircle } from "lucide-react";
import { Modal } from "./Modal";

export interface LaunchStep {
  label: string;
  done: boolean;
}

interface LaunchProgressDialogProps {
  open: boolean;
  steps: LaunchStep[];
  status: string;
  percent: number;
  onCancel: () => void;
}

/// 启动进度弹窗：步骤完成态由调用方推导，组件只负责展示。
export function LaunchProgressDialog({
  open,
  steps,
  status,
  percent,
  onCancel,
}: LaunchProgressDialogProps) {
  const active = steps.findIndex((step) => !step.done);

  return (
    <Modal
      open={open}
      title="启动游戏"
      onClose={onCancel}
      width={520}
      className="launch-progress-modal"
    >
      <div className="launch-progress-dialog">
        <div className="launch-progress-steps">
          {steps.map((step, index) => (
            <div
              className={`launch-progress-step${step.done ? " done" : index === active ? " active" : ""}`}
              key={step.label}
            >
              <span className="launch-progress-dot">
                {step.done ? (
                  <Check size={11} strokeWidth={3} />
                ) : index === active ? (
                  <LoaderCircle size={12} className="spin" />
                ) : null}
              </span>
              <span>{step.label}</span>
            </div>
          ))}
        </div>

        <div className="launch-progress-summary">
          <span>{status || "正在启动…"}</span>
          <strong>{Math.round(percent)}%</strong>
        </div>
        <div className="launch-progress-track">
          <div className="launch-progress-fill" style={{ width: `${Math.max(percent, 2)}%` }} />
        </div>

        <div className="launch-progress-actions">
          <span>正在启动…</span>
          <button type="button" className="btn" onClick={onCancel}>
            取消
          </button>
        </div>
      </div>
    </Modal>
  );
}
