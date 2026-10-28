import { useCallback, useEffect, useState } from "react";
import { Check, Copy, ExternalLink, LoaderCircle, MoreHorizontal, Plus, Trash2, UserRound } from "lucide-react";
import { BackLink } from "../components/BackLink";
import { PixelAvatar } from "../components/PixelAvatar";
import { downloadApi, isDesktop, type AccountInfo, type DeviceCode } from "../lib/download";

interface AccountPageProps {
  onToast: (message: string) => void;
  onBack: () => void;
}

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

export function AccountPage({ onToast, onBack }: AccountPageProps) {
  const [accounts, setAccounts] = useState<AccountInfo[]>([]);
  const [activeId, setActiveId] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [offlineName, setOfflineName] = useState("");
  const [device, setDevice] = useState<DeviceCode | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState("");
  const [now] = useState(() => Date.now());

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
      setAddOpen(false);
      onToast("请在浏览器中输入验证码完成授权");
      void downloadApi
        .finishMicrosoftLogin(code)
        .then(async (info) => {
          setDevice(null);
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
    if (!window.confirm(`删除账户 ${account.username}？只会删除本地登录信息。`)) return;
    try {
      await downloadApi.removeAccount(account.id);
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

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <BackLink onBack={onBack} />
          <h1 className="page-title">账户管理</h1>
        </div>
        <button type="button" className="btn primary" onClick={() => setAddOpen((value) => !value)}>
          <Plus size={15} />
          添加账户
        </button>
      </header>

      {addOpen && (
        <section className="card account-add">
          <div className="account-add-title">添加账户</div>
          <div className="account-add-grid">
            <div className="account-add-option">
              <strong>微软账户</strong>
              <p>通过设备码授权，获取正版档案与访问令牌</p>
              <button type="button" className="btn primary" disabled={busy || !isDesktop()} onClick={startMicrosoft}>
                {busy ? <LoaderCircle size={15} className="spin" /> : <ExternalLink size={15} />}
                获取登录验证码
              </button>
            </div>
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
                <button type="button" className="btn outline" disabled={busy || !isDesktop()} onClick={addOffline}>
                  <UserRound size={15} />
                  添加
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {device && (
        <section className="card account-device">
          <div>
            <div className="account-add-title">完成微软授权</div>
            <p>打开 {device.verificationUri}，输入下面的验证码。窗口会在授权完成后自动更新。</p>
          </div>
          <button type="button" className="account-code" onClick={() => copy(device.userCode)}>
            {device.userCode}
            {copied === device.userCode ? <Check size={18} /> : <Copy size={18} />}
          </button>
          <span className="account-device-wait">
            <LoaderCircle size={15} className="spin" />
            正在等待授权，约 {Math.ceil(device.expiresIn / 60)} 分钟内有效
          </span>
        </section>
      )}

      <div className="account-list">
        {accounts.map((account) => {
          const active = account.id === activeId;
          return (
            <div key={account.id} className={`row account-row${active ? " on" : ""}`}>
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
                {!active && (
                  <button type="button" className="btn plain switch-btn" onClick={() => select(account)}>
                    切换
                  </button>
                )}
                <button type="button" className="icon-btn" title="复制 UUID" onClick={() => copy(account.uuid)}>
                  {copied === account.uuid ? <Check size={15} /> : <Copy size={15} />}
                </button>
                <button type="button" className="icon-btn" title="删除账户" onClick={() => remove(account)}>
                  <Trash2 size={15} />
                </button>
              </div>
            </div>
          );
        })}
        {!isDesktop() && <div className="empty">账户管理需在桌面窗口中运行</div>}
        {isDesktop() && accounts.length === 0 && <div className="empty">正在读取本地账户</div>}
      </div>

      <div className="account-note">
        <MoreHorizontal size={14} />
        离线用户名对应稳定 UUID；微软令牌只保存在本机账户配置中，不会写入游戏日志。
      </div>
    </div>
  );
}
