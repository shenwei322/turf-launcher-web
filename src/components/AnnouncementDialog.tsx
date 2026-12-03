import { Megaphone } from "lucide-react";
import { Modal } from "./Modal";
import { Markdown } from "./Markdown";
import { formatDateTime } from "../lib/launcherUpdate";
import type { Announcement } from "../lib/download";

const LEVEL_LABEL: Record<string, string> = {
  info: "公告",
  warning: "注意",
  important: "重要公告",
};

export function AnnouncementDialog({
  notice,
  onClose,
}: {
  notice: Announcement;
  onClose: () => void;
}) {
  const level = notice.level ?? "info";

  return (
    <Modal open title="公告" onClose={onClose} width={560} className="notice-modal">
      <div className="notice-dialog-head" data-modal-item>
        <span className={`notice-level ${level}`}>
          <Megaphone size={13} strokeWidth={1.8} />
          {LEVEL_LABEL[level] ?? "公告"}
        </span>
        <strong>{notice.title}</strong>
        {notice.createdAt > 0 && (
          <span className="notice-dialog-date">{formatDateTime(notice.createdAt)}</span>
        )}
      </div>
      <div className="notice-dialog-body" data-modal-item>
        <Markdown text={notice.content || "暂无公告内容。"} />
      </div>
      <div className="notice-dialog-actions" data-modal-item>
        <button type="button" className="btn primary" onClick={onClose}>
          我知道了
        </button>
      </div>
    </Modal>
  );
}
