import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import gsap from "gsap";
import {
  Check,
  Copy,
  ExternalLink,
  LoaderCircle,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCw,
  Search,
  Star,
  Trash2,
  UserRound,
} from "lucide-react";
import { BackLink } from "../components/BackLink";
import { useConfirm } from "../lib/confirm";
import { EmptyState } from "../components/EmptyState";
import { Modal } from "../components/Modal";
import { PixelAvatar } from "../components/PixelAvatar";
import { Segmented } from "../components/Segmented";
import { Select } from "../components/Select";
import { SkinViewer3D } from "../components/SkinViewer3D";
import { downloadApi, isDesktop, type AccountInfo, type DeviceCode } from "../lib/download";

interface AccountPageProps {
  onToast: (message: string) => void;
  onBack: () => void;
}

type AddTab = "microsoft" | "offline" | "third";

function toneOf(id: string) {
  return id.split("").reduce((value, char) => value + char.charCodeAt(0), 0) % 8;
}

function expiryLabel(account: AccountInfo, now: number) {
  if (account.accountType === "离线账户") return "本地可用";
  return account.expiresAt * 1000 > now ? "令牌有效" : "启动时刷新";
}

function textOf(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/// 详情走二级 hash：#account/<账户 id>，与设置页的分区约定一致，切视图不重挂载页面。
function detailFromHash() {
  return window.location.hash.replace(/^#\/?/, "").split("/")[1] ?? "";
}

type TypeFilter = "all" | "Microsoft" | "离线账户" | "第三方账户";

const TYPE_LABEL: Record<string, string> = {
  Microsoft: "微软账户",
  离线账户: "离线账户",
  第三方账户: "第三方账户",
};

function typeKeyOf(account: AccountInfo): Exclude<TypeFilter, "all"> {
  if (account.accountType === "Microsoft" || account.accountType.toLowerCase() === "microsoft") {
    return "Microsoft";
  }
  if (account.accountType === "第三方账户") return "第三方账户";
  return "离线账户";
}

/// mc-heads 直接按 UUID 渲染皮肤，离线账户会回落到默认皮肤；纹理带 CORS 头，可直接喂给 3D 查看器。
function skinUrl(uuid: string, kind: "avatar" | "body" | "skin", size: number) {
  return kind === "skin"
    ? `https://mc-heads.net/skin/${uuid}`
    : `https://mc-heads.net/${kind}/${uuid}/${size}`;
}

/// 3D 查看器的贴图来源：离线账户没有公开纹理（mc-heads 对未知 UUID 返回 403），直接用本地默认皮肤。
function skinTextureOf(account: AccountInfo) {
  return typeKeyOf(account) === "离线账户"
    ? "/skins/default.png"
    : skinUrl(account.uuid, "skin", 0);
}

export function AccountPage({ onToast, onBack }: AccountPageProps) {
  const [accounts, setAccounts] = useState<AccountInfo[]>([]);
  const [activeId, setActiveId] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [addTab, setAddTab] = useState<AddTab>("microsoft");
  const [offlineName, setOfflineName] = useState("");
  const [device, setDevice] = useState<DeviceCode | null>(null);
  const [busy, setBusy] = useState(false);
  const [serverUrl, setServerUrl] = useState("https://littleskin.cn/api/yggdrasil");
  const [authUser, setAuthUser] = useState("");
  const [authPass, setAuthPass] = useState("");
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [detailId, setDetailId] = useState(() => detailFromHash());
  const [offlinePreview, setOfflinePreview] = useState("");

  const addAuthlib = async () => {
    if (busy || !authUser.trim() || !authPass) return;
    setBusy(true);
    try {
      const info = await downloadApi.addAuthlibAccount(
        serverUrl.trim(),
        authUser.trim(),
        authPass
      );
      await refresh();
      setAuthPass("");
      setAuthUser("");
      setAddOpen(false);
      onToast(`已添加并切换到 ${info.username}`);
    } catch (error) {
      onToast(textOf(error));
    } finally {
      setBusy(false);
    }
  };

  const [copied, setCopied] = useState("");
  const [now] = useState(() => Date.now());
  const [editTarget, setEditTarget] = useState<AccountInfo | null>(null);
  const [editName, setEditName] = useState("");
  const [editUuid, setEditUuid] = useState("");
  const [skinBroken, setSkinBroken] = useState(false);
  const { confirm, dialog: confirmDialog } = useConfirm();

  const rootRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    if (!isDesktop()) return;
    try {
      const data = await downloadApi.listAccounts();
      setAccounts(data.accounts);
      setActiveId(data.activeId);
    } catch (error) {
      onToast(textOf(error));
    }
  }, [onToast]);

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  useEffect(() => {
    const sync = () => setDetailId(detailFromHash());
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  // 离线用户名 → UUID 预览，走的是后端 add_offline 用的同一个算法，避免前后端算出两个值。
  useEffect(() => {
    const name = offlineName.trim();
    if (!isDesktop() || !name) {
      setOfflinePreview("");
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      downloadApi
        .offlineUuid(name)
        .then((uuid) => {
          if (!cancelled) setOfflinePreview(uuid);
        })
        .catch(() => {
          if (!cancelled) setOfflinePreview("");
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [offlineName]);

  const openDetail = (id: string) => {
    setDetailId(id);
    window.location.hash = `account/${id}`;
  };

  const closeDetail = () => {
    setDetailId("");
    window.location.hash = "account";
  };

  const keyword = search.trim().toLowerCase();
  const visibleAccounts = accounts.filter((account) => {
    const byType = typeFilter === "all" || typeKeyOf(account) === typeFilter;
    const bySearch =
      !keyword ||
      account.username.toLowerCase().includes(keyword) ||
      account.uuid.toLowerCase().includes(keyword);
    return byType && bySearch;
  });
  const detailAccount = accounts.find((account) => account.id === detailId) ?? null;

  const addOffline = async () => {
    const username = offlineName.trim();
    if (!username) {
      onToast("请输入离线用户名");
      return;
    }
    setBusy(true);
    try {
      const info = await downloadApi.addOfflineAccount(username);
      setActiveId(info.id);
      setOfflineName("");
      setAddOpen(false);
      await refresh();
      onToast(`已添加并切换到 ${info.username}`);
    } catch (error) {
      onToast(textOf(error));
    } finally {
      setBusy(false);
    }
  };

  const startMicrosoft = async () => {
    setBusy(true);
    try {
      const code = await downloadApi.startMicrosoftLogin();
      setDevice(code);
      onToast("请在浏览器中输入验证码完成授权");
      void downloadApi
        .finishMicrosoftLogin(code)
        .then(async (info) => {
          setDevice(null);
          setAddOpen(false);
          setActiveId(info.id);
          await refresh();
          onToast(`已登录 ${info.username}`);
        })
        .catch((error) => {
          setDevice(null);
          onToast(textOf(error));
        });
    } catch (error) {
      onToast(textOf(error));
    } finally {
      setBusy(false);
    }
  };

  const select = async (account: AccountInfo) => {
    try {
      await downloadApi.selectAccount(account.id);
      setActiveId(account.id);
      onToast(`已切换到 ${account.username}`);
    } catch (error) {
      onToast(textOf(error));
    }
  };

  const remove = async (account: AccountInfo) => {
    const ok = await confirm({
      title: "删除账户",
      message: `删除账户 ${account.username}？只会删除本地登录信息。`,
      confirmLabel: "删除",
      danger: true,
    });
    if (!ok) return;
    try {
      await downloadApi.removeAccount(account.id);
      if (editTarget?.id === account.id) setEditTarget(null);
      await refresh();
      onToast("账户已删除");
    } catch (error) {
      onToast(textOf(error));
    }
  };

  const copy = async (value: string) => {
    await navigator.clipboard.writeText(value);
    setCopied(value);
    window.setTimeout(() => setCopied(""), 1500);
  };

  const openEdit = (account: AccountInfo) => {
    setEditTarget(account);
    setEditName(account.username);
    setEditUuid(account.uuid);
    setSkinBroken(false);
  };

  const saveEdit = async () => {
    if (!editTarget) return;
    setBusy(true);
    try {
      const info = await downloadApi.updateAccount(
        editTarget.id,
        editName.trim() || undefined,
        editUuid.trim() || undefined
      );
      if (activeId === editTarget.id) setActiveId(info.id);
      setEditTarget(null);
      await refresh();
      onToast("账户信息已更新");
    } catch (error) {
      onToast(textOf(error));
    } finally {
      setBusy(false);
    }
  };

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
        y: 10,
        opacity: 0,
        duration: 0.3,
        stagger: 0.04,
        ease: "power3.out",
        delay: 0.08,
      });
      gsap.from(".account-note", {
        y: 8,
        opacity: 0,
        duration: 0.28,
        ease: "power2.out",
        delay: 0.16,
      });
    }, root);

    return () => ctx.revert();
  }, []);

  const offlineEdit = editTarget?.accountType === "离线账户";

  return (
    <div className={`page${detailAccount ? " is-detail" : ""}`} ref={rootRef}>
      <header className="page-head">
        <div>
          {detailAccount ? (
            <BackLink onBack={closeDetail} label="返回账户列表" />
          ) : (
            <BackLink onBack={onBack} />
          )}
          <h1 className="page-title">
            {detailAccount ? detailAccount.username : "账户管理"}
          </h1>
        </div>
        {!detailAccount && (
          <button type="button" className="btn primary" onClick={() => setAddOpen(true)}>
            <Plus size={15} />
            添加账户
          </button>
        )}
      </header>

      {detailAccount && (
        <div className="account-detail">
          <div className="account-detail-side">
            <div className="card account-detail-skin">
              <SkinViewer3D
                skinUrl={skinTextureOf(detailAccount)}
                nameTag={detailAccount.username}
                height={320}
              />
              <div className="account-detail-skin-actions">
                <button
                  type="button"
                  className="btn outline"
                  onClick={() => openDetail(detailAccount.id)}
                  title="3D 预览只读取公开皮肤纹理，离线账户会回落到默认皮肤"
                >
                  <RotateCw size={14} />
                  重新加载皮肤
                </button>
              </div>
            </div>
          </div>

          <div className="account-detail-main">
            <div className="card account-detail-info">
              <div className="account-detail-info-title">账户信息</div>
              <dl className="account-detail-list">
                <div>
                  <dt>游戏名</dt>
                  <dd>{detailAccount.username}</dd>
                </div>
                <div>
                  <dt>UUID</dt>
                  <dd className="is-mono">{detailAccount.uuid}</dd>
                </div>
                <div>
                  <dt>类型</dt>
                  <dd>{TYPE_LABEL[typeKeyOf(detailAccount)]}</dd>
                </div>
                <div>
                  <dt>状态</dt>
                  <dd>{expiryLabel(detailAccount, now)}</dd>
                </div>
              </dl>
            </div>

            <div className="account-detail-actions">
              {detailAccount.id !== activeId ? (
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => void select(detailAccount)}
                >
                  <Star size={14} />
                  设为当前账户
                </button>
              ) : (
                <button type="button" className="btn outline" disabled>
                  <Check size={14} />
                  当前账户
                </button>
              )}
              <button
                type="button"
                className="btn outline"
                onClick={() => openEdit(detailAccount)}
              >
                <Pencil size={14} />
                重命名
              </button>
              <button
                type="button"
                className="btn outline"
                onClick={() => void copy(detailAccount.uuid)}
              >
                {copied === detailAccount.uuid ? <Check size={14} /> : <Copy size={14} />}
                复制 UUID
              </button>
              <button
                type="button"
                className="btn outline account-detail-danger"
                onClick={() => void remove(detailAccount)}
              >
                <Trash2 size={14} />
                删除账户
              </button>
            </div>

            <div className="account-note">
              <MoreHorizontal size={14} />
              皮肤与披风目前只读取公开纹理：微软账户显示正版皮肤，离线账户回落到默认皮肤。
              上传 / 重置皮肤与披风装备需要微软账户的 profile 令牌，尚未接入。
            </div>
          </div>
        </div>
      )}

      {!detailAccount && (
        <div className="account-tools">
          <Select
            value={typeFilter}
            options={[
              { value: "all", label: `全部 ${accounts.length}` },
              { value: "Microsoft", label: "微软" },
              { value: "离线账户", label: "离线" },
              { value: "第三方账户", label: "第三方" },
            ]}
            onChange={(next) => setTypeFilter(next as TypeFilter)}
            ariaLabel="按类型筛选"
          />
          <div className="search account-search">
            <Search size={15} />
            <input
              className="input"
              placeholder="搜索游戏名或 UUID"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        </div>
      )}

      <div className="account-list">
        {!detailAccount && visibleAccounts.map((account) => {
          const active = account.id === activeId;
          return (
            <div
              key={account.id}
              className={`row account-row${active ? " on" : ""}`}
              role="button"
              tabIndex={0}
              onClick={() => openDetail(account.id)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  openDetail(account.id);
                }
              }}
            >
              <span className="account-avatar">
                <PixelAvatar tone={toneOf(account.uuid)} size={40} />
              </span>
              <div className="row-main">
                <div className="row-title">
                  {account.username}
                  {active && <span className="badge accent">当前</span>}
                  <span className="badge">{account.accountType}</span>
                </div>
                <div className="row-sub">UUID {account.uuid}</div>
              </div>
              <span className="row-date">{expiryLabel(account, now)}</span>
              <div className="row-actions always">
                <button
                  type="button"
                  className={`icon-btn account-star${active ? " is-on" : ""}`}
                  title={active ? "当前账户" : "设为当前账户"}
                  aria-pressed={active}
                  disabled={active}
                  onClick={(event) => {
                    event.stopPropagation();
                    void select(account);
                  }}
                >
                  <Star size={15} fill={active ? "currentColor" : "none"} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  title="编辑账户"
                  onClick={(event) => {
                    event.stopPropagation();
                    openEdit(account);
                  }}
                >
                  <Pencil size={15} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  title="复制 UUID"
                  onClick={(event) => {
                    event.stopPropagation();
                    void copy(account.uuid);
                  }}
                >
                  {copied === account.uuid ? <Check size={15} /> : <Copy size={15} />}
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  title="删除账户"
                  onClick={(event) => {
                    event.stopPropagation();
                    void remove(account);
                  }}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </div>
          );
        })}
        {!isDesktop() && <EmptyState label="账户管理需在桌面窗口中运行" />}
        {isDesktop() && accounts.length === 0 && (
          <EmptyState label="正在读取本地账户" hint="首次启动需要几秒" />
        )}
        {isDesktop() && accounts.length > 0 && visibleAccounts.length === 0 && (
          <EmptyState label="没有匹配的账户" hint="换个关键词或切回「全部」" />
        )}
      </div>

      {!detailAccount && (
        <div className="account-note">
          <MoreHorizontal size={14} />
          离线用户名对应稳定 UUID；微软令牌只保存在本机账户配置中，不会写入游戏日志。
        </div>
      )}

      <Modal open={addOpen} title="添加账户" onClose={() => setAddOpen(false)} width={620}>
        <div className="account-add-tabs" data-modal-item>
          <Segmented
            value={addTab}
            options={[
              { value: "microsoft", label: "微软账户" },
              { value: "offline", label: "离线账户" },
              { value: "third", label: "第三方账户" },
            ]}
            onChange={setAddTab}
          />
        </div>

        {addTab === "microsoft" && (
          <div className="account-add-pane" data-modal-item>
            <div className="account-add-option">
              <strong>微软账户</strong>
              <p>通过设备码授权，获取正版档案与访问令牌</p>
              <button
                type="button"
                className="btn primary"
                disabled={busy || !isDesktop()}
                onClick={() => void startMicrosoft()}
              >
                {busy ? <LoaderCircle size={15} className="spin" /> : <ExternalLink size={15} />}
                获取登录验证码
              </button>
            </div>

            {device && (
              <div className="account-device">
                <div>
                  <div className="account-add-title">完成微软授权</div>
                  <p>
                    打开 {device.verificationUri}，输入下面的验证码。窗口会在授权完成后自动更新。
                  </p>
                </div>
                <button
                  type="button"
                  className="account-code"
                  onClick={() => void copy(device.userCode)}
                >
                  {device.userCode}
                  {copied === device.userCode ? <Check size={18} /> : <Copy size={18} />}
                </button>
                <span className="account-device-wait">
                  <LoaderCircle size={15} className="spin" />
                  正在等待授权，约 {Math.ceil(device.expiresIn / 60)} 分钟内有效
                </span>
              </div>
            )}
          </div>
        )}

        {addTab === "offline" && (
          <div className="account-add-pane" data-modal-item>
            <div className="account-add-option">
              <strong>离线账户</strong>
              <p>仅用于本地游戏与离线服务器，不需要网络</p>
              <div className="account-offline-form">
                <input
                  className="input"
                  placeholder="用户名，例如 Player"
                  value={offlineName}
                  onChange={(event) => setOfflineName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void addOffline();
                  }}
                />
                <button
                  type="button"
                  className="btn outline"
                  disabled={busy || !isDesktop()}
                  onClick={() => void addOffline()}
                >
                  <UserRound size={15} />
                  添加
                </button>
              </div>
              {offlinePreview && (
                <p className="account-uuid-preview">
                  离线 UUID <span className="is-mono">{offlinePreview}</span>
                </p>
              )}
            </div>
          </div>
        )}

        {addTab === "third" && (
          <div className="account-add-pane" data-modal-item>
            <div className="account-add-option">
              <strong>第三方账户</strong>
              <p>Yggdrasil 服务（LittleSkin、统一通行证等），启动还需自备 authlib-injector.jar</p>
              <div className="account-third-form">
                <input
                  className="input"
                  placeholder="服务地址，例如 https://littleskin.cn/api/yggdrasil"
                  value={serverUrl}
                  onChange={(event) => setServerUrl(event.target.value)}
                />
                <input
                  className="input"
                  placeholder="邮箱或用户名"
                  value={authUser}
                  onChange={(event) => setAuthUser(event.target.value)}
                />
                <input
                  className="input"
                  type="password"
                  placeholder="密码"
                  value={authPass}
                  onChange={(event) => setAuthPass(event.target.value)}
                />
                <button
                  type="button"
                  className="btn outline"
                  disabled={busy || !isDesktop() || !authUser.trim() || !authPass}
                  onClick={() => void addAuthlib()}
                >
                  <UserRound size={15} />
                  登录
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={editTarget !== null}
        title="账户信息"
        onClose={() => setEditTarget(null)}
        width={620}
      >
        {editTarget && (
          <>
            <div className="account-skin" data-modal-item>
              <div className="account-skin-stage">
                {skinBroken ? (
                  <PixelAvatar tone={toneOf(editUuid || editTarget.uuid)} size={96} />
                ) : (
                  <img
                    src={skinUrl(editUuid || editTarget.uuid, "body", 320)}
                    alt={`${editTarget.username} 的皮肤`}
                    onError={() => setSkinBroken(true)}
                  />
                )}
              </div>
              <div className="account-skin-meta">
                <span className="account-skin-name">{editName || editTarget.username}</span>
                <span className="badge">{editTarget.accountType}</span>
                <span className="account-skin-hint">
                  {editTarget.accountType === "离线账户"
                    ? "离线账户使用默认皮肤；UUID 决定游戏内皮肤来源。"
                    : "正版皮肤由 Mojang 档案决定，此处只做预览。"}
                </span>
              </div>
            </div>

            <label className="account-field" data-modal-item>
              <span>用户名</span>
              <input
                className="input"
                value={editName}
                onChange={(event) => setEditName(event.target.value)}
                placeholder="3-16 个字符"
              />
            </label>

            <label className="account-field" data-modal-item>
              <span>UUID</span>
              <input
                className="input"
                value={editUuid}
                onChange={(event) => setEditUuid(event.target.value)}
                disabled={!offlineEdit}
                placeholder="32 位十六进制或标准 36 位格式"
              />
              <em className="account-field-note">
                {offlineEdit
                  ? "改用户名会按 OfflinePlayer 算法重算 UUID；直接填写则覆盖。"
                  : "正版账户的 UUID 由 Mojang 决定，无法修改。"}
              </em>
            </label>

            <div className="account-edit-actions" data-modal-item>
              <button
                type="button"
                className="btn outline"
                onClick={() => void copy(editUuid || editTarget.uuid)}
              >
                {copied === (editUuid || editTarget.uuid) ? <Check size={15} /> : <Copy size={15} />}
                复制 UUID
              </button>
              <button type="button" className="btn outline" onClick={() => setEditTarget(null)}>
                取消
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={busy || !editName.trim()}
                onClick={() => void saveEdit()}
              >
                {busy ? <LoaderCircle size={15} className="spin" /> : <Check size={15} />}
                保存
              </button>
            </div>
          </>
        )}
      </Modal>

      {confirmDialog}
    </div>
  );
}
