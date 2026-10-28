import { useEffect, useLayoutEffect, useRef, useState } from "react";
import gsap from "gsap";
import { MoreHorizontal, Plus, Shirt } from "lucide-react";
import { BackLink } from "../components/BackLink";
import { PixelAvatar } from "../components/PixelAvatar";
import type { Account } from "../data";

interface AccountPageProps {
  accounts: Account[];
  activeId: string;
  onToast: (message: string) => void;
  onActivate: (id: string) => void;
  onAdd: (account: Account) => void;
  onBack: () => void;
}

function fakeUuid() {
  const hex = "0123456789abcdef";
  let out = "";
  for (let index = 0; index < 32; index += 1) {
    if (index === 8 || index === 12 || index === 16 || index === 20) out += "-";
    out += hex[Math.floor(Math.random() * 16)];
  }
  return out;
}

export function AccountPage({
  accounts,
  activeId,
  onToast,
  onActivate,
  onAdd,
  onBack,
}: AccountPageProps) {
  const [addOpen, setAddOpen] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const addWrapRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const ctx = gsap.context(() => {
      gsap.from(".page-head > *", {
        y: 10,
        opacity: 0,
        duration: 0.4,
        stagger: 0.06,
        ease: "power3.out",
      });
      gsap.from(".account-row", {
        y: 12,
        opacity: 0,
        duration: 0.42,
        stagger: 0.05,
        ease: "power3.out",
        delay: 0.06,
      });
    }, root);

    return () => ctx.revert();
  }, []);

  useLayoutEffect(() => {
    if (!addOpen || !popRef.current) return;

    const tween = gsap.fromTo(
      popRef.current,
      { opacity: 0, y: -6, scale: 0.98 },
      { opacity: 1, y: 0, scale: 1, duration: 0.18, ease: "power2.out" }
    );

    return () => {
      tween.kill();
    };
  }, [addOpen]);

  useEffect(() => {
    if (!addOpen) return;

    const handleDown = (event: MouseEvent) => {
      if (addWrapRef.current && !addWrapRef.current.contains(event.target as Node)) {
        setAddOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAddOpen(false);
    };

    document.addEventListener("mousedown", handleDown);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleDown);
      document.removeEventListener("keydown", handleKey);
    };
  }, [addOpen]);

  const activate = (account: Account) => {
    onActivate(account.id);
    onToast(`已切换到 ${account.name}`);
  };

  const addOffline = () => {
    setAddOpen(false);
    const index = accounts.length + 1;
    const next: Account = {
      id: `offline-${Date.now()}`,
      name: `Player${index}`,
      type: "离线账户",
      uuid: fakeUuid(),
      tone: index,
    };
    onAdd(next);
    onToast(`已添加离线账户 ${next.name}`);
  };

  return (
    <div className="page" ref={rootRef}>
      <header className="page-head">
        <div>
          <BackLink onBack={onBack} />
          <h1 className="page-title">账户管理</h1>
        </div>

        <div className="head-actions add-wrap" ref={addWrapRef}>
          <button
            type="button"
            className="btn outline"
            onClick={() => onToast("皮肤管理：上传 / 切换 / 预览")}
          >
            <Shirt size={15} />
            皮肤
          </button>
          <button type="button" className="btn outline" onClick={() => setAddOpen((value) => !value)}>
            <Plus size={15} />
            添加账户
          </button>

          {addOpen && (
            <div className="add-pop" ref={popRef}>
              <button
                type="button"
                className="add-item"
                onClick={() => {
                  setAddOpen(false);
                  onToast("微软 OAuth 登录流程尚未接入");
                }}
              >
                <span className="add-title">微软账户登录</span>
                <span className="add-hint">正版账户 · 需要浏览器授权</span>
              </button>
              <button type="button" className="add-item" onClick={addOffline}>
                <span className="add-title">添加离线账户</span>
                <span className="add-hint">无需网络 · 仅本地使用</span>
              </button>
            </div>
          )}
        </div>
      </header>

      <div className="account-list">
        {accounts.map((account) => {
          const isActive = account.id === activeId;
          return (
            <div key={account.id} className={`row account-row${isActive ? " on" : ""}`}>
              <span className="account-avatar">
                <PixelAvatar tone={account.tone} size={40} />
              </span>

              <div className="row-main">
                <div className="row-title">
                  {account.name}
                  {isActive && <span className="badge accent">当前</span>}
                  <span className="badge">{account.type}</span>
                </div>
                <div className="row-sub">UUID {account.uuid}</div>
              </div>

              <span className={`row-date${account.status?.includes("过期") ? " expired" : ""}`}>
                {account.status ?? ""}
              </span>

              <div className="row-actions">
                {!isActive && (
                  <button type="button" className="btn plain switch-btn" onClick={() => activate(account)}>
                    切换
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  title="更多"
                  onClick={() => onToast(`${account.name}：重命名 / 复制 UUID / 删除`)}
                >
                  <MoreHorizontal size={16} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
