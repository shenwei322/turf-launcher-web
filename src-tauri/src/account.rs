use std::{
    fs,
    path::PathBuf,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::Value;
use sha1::{Digest, Sha1};

const CLIENT_ID: &str = "00000000402b5328";
const LOGIN_BASE: &str = "https://login.microsoftonline.com/consumers/oauth2/v2.0";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountInfo {
    pub id: String,
    pub username: String,
    pub uuid: String,
    pub account_type: String,
    pub expires_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AccountRecord {
    #[serde(flatten)]
    pub info: AccountInfo,
    pub access_token: String,
    pub refresh_token: String,
    /// 第三方认证服务地址，仅“第三方账户”使用。
    pub server: String,
}

impl Default for AccountRecord {
    fn default() -> Self {
        Self {
            info: AccountInfo {
                id: String::new(),
                username: String::new(),
                uuid: String::new(),
                account_type: "离线账户".to_owned(),
                expires_at: 0,
            },
            access_token: String::new(),
            refresh_token: String::new(),
            server: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AccountStore {
    pub accounts: Vec<AccountRecord>,
    pub active_id: String,
}

impl Default for AccountStore {
    fn default() -> Self {
        let account = offline("Player");
        Self {
            active_id: account.info.id.clone(),
            accounts: vec![account],
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountList {
    pub accounts: Vec<AccountInfo>,
    pub active_id: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCode {
    pub user_code: String,
    pub verification_uri: String,
    pub device_code: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchAccount {
    pub username: String,
    pub uuid: String,
    pub access_token: String,
    pub account_type: String,
    /// 第三方 Yggdrasil 服务根地址；非空时启动注入 authlib-injector。
    pub server: String,
}

#[derive(Clone, Deserialize)]
struct TokenResponse {
    access_token: String,
    expires_in: u64,
    refresh_token: Option<String>,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_secs())
        .unwrap_or(0)
}

fn file() -> PathBuf {
    crate::settings::config_dir().join("accounts.json")
}

pub fn load() -> AccountStore {
    let mut store = fs::read_to_string(file())
        .ok()
        .and_then(|text| serde_json::from_str::<AccountStore>(&text).ok())
        .unwrap_or_default();
    store.accounts.retain(|account| !account.info.id.is_empty());
    if store.accounts.is_empty() {
        return AccountStore::default();
    }
    if !store
        .accounts
        .iter()
        .any(|account| account.info.id == store.active_id)
    {
        store.active_id = store.accounts[0].info.id.clone();
    }
    store
}

pub fn save(store: &AccountStore) -> Result<(), String> {
    fs::create_dir_all(crate::settings::config_dir())
        .map_err(|error| format!("无法创建账户目录：{error}"))?;
    let text =
        serde_json::to_string_pretty(store).map_err(|error| format!("账户序列化失败：{error}"))?;
    fs::write(file(), text).map_err(|error| format!("账户写入失败：{error}"))
}

pub fn offline_uuid(username: &str) -> String {
    let mut hasher = Sha1::new();
    hasher.update(format!("OfflinePlayer:{username}").as_bytes());
    let mut bytes = hasher.finalize().to_vec();
    bytes.truncate(16);
    bytes[6] = (bytes[6] & 0x0f) | 0x30;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex = bytes
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    format!(
        "{}-{}-{}-{}-{}",
        &hex[0..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..32]
    )
}

fn normalize_uuid(value: &str) -> Result<String, String> {
    let hex: String = value
        .chars()
        .filter(|char| *char != '-')
        .collect::<String>()
        .to_lowercase();
    if hex.len() != 32 || !hex.chars().all(|char| char.is_ascii_hexdigit()) {
        return Err("UUID 需为 32 位十六进制或标准 36 位格式".to_owned());
    }
    Ok(format!(
        "{}-{}-{}-{}-{}",
        &hex[0..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..32]
    ))
}

pub fn offline(username: &str) -> AccountRecord {
    let username = username.trim();
    let username = if username.is_empty() {
        "Player"
    } else {
        username
    };
    AccountRecord {
        info: AccountInfo {
            id: format!("offline:{}", offline_uuid(username)),
            username: username.to_owned(),
            uuid: offline_uuid(username),
            account_type: "离线账户".to_owned(),
            expires_at: 0,
        },
        ..AccountRecord::default()
    }
}

pub fn infos(store: &AccountStore) -> Vec<AccountInfo> {
    store
        .accounts
        .iter()
        .map(|account| account.info.clone())
        .collect()
}

pub fn add_offline(store: &mut AccountStore, username: &str) -> Result<AccountInfo, String> {
    let account = offline(username);
    if store
        .accounts
        .iter()
        .any(|entry| entry.info.id == account.info.id)
    {
        return Err("同名离线账户已存在".to_owned());
    }
    let info = account.info.clone();
    store.accounts.push(account);
    store.active_id = info.id.clone();
    save(store)?;
    Ok(info)
}

/// 离线账户改用户名时 UUID 会跟着重算（沿用 OfflinePlayer 算法），
/// 显式传入 UUID 则覆盖；正版账户的 UUID 由 Mojang 决定，只允许改本地显示名。
pub fn update(
    store: &mut AccountStore,
    id: &str,
    username: Option<&str>,
    uuid: Option<&str>,
) -> Result<AccountInfo, String> {
    let index = store
        .accounts
        .iter()
        .position(|account| account.info.id == id)
        .ok_or_else(|| "账户不存在".to_owned())?;

    let current = store.accounts[index].info.clone();
    let offline = current.account_type == "离线账户";

    let name = username
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    if let Some(value) = name.as_deref() {
        let length = value.chars().count();
        if !(3..=16).contains(&length) {
            return Err("用户名需为 3-16 个字符".to_owned());
        }
    }

    let custom = uuid
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(normalize_uuid)
        .transpose()?;
    if custom.is_some() && !offline {
        return Err("正版账户的 UUID 由 Mojang 决定，无法修改".to_owned());
    }

    let next_name = name.clone().unwrap_or_else(|| current.username.clone());
    let next_uuid = match (&custom, offline) {
        (Some(value), _) => value.clone(),
        (None, true) if name.is_some() => offline_uuid(&next_name),
        _ => current.uuid.clone(),
    };
    let next_id = if offline {
        format!("offline:{next_uuid}")
    } else {
        current.id.clone()
    };

    if store
        .accounts
        .iter()
        .any(|account| account.info.id == next_id && account.info.id != current.id)
    {
        return Err("该 UUID 已被其他账户占用".to_owned());
    }

    store.accounts[index].info.username = next_name;
    store.accounts[index].info.uuid = next_uuid;
    store.accounts[index].info.id = next_id.clone();
    if store.active_id == current.id {
        store.active_id = next_id;
    }
    save(store)?;
    Ok(store.accounts[index].info.clone())
}

pub fn select(store: &mut AccountStore, id: &str) -> Result<(), String> {
    if !store.accounts.iter().any(|account| account.info.id == id) {
        return Err("账户不存在".to_owned());
    }
    store.active_id = id.to_owned();
    save(store)
}

pub fn remove(store: &mut AccountStore, id: &str) -> Result<(), String> {
    store.accounts.retain(|account| account.info.id != id);
    if store.accounts.is_empty() {
        store.accounts.push(offline("Player"));
    }
    if store.active_id == id
        || !store
            .accounts
            .iter()
            .any(|account| account.info.id == store.active_id)
    {
        store.active_id = store.accounts[0].info.id.clone();
    }
    save(store)
}

pub fn active(store: &AccountStore) -> LaunchAccount {
    let account = store
        .accounts
        .iter()
        .find(|account| account.info.id == store.active_id)
        .or_else(|| store.accounts.first());
    match account {
        Some(account) => LaunchAccount {
            username: account.info.username.clone(),
            uuid: account.info.uuid.clone(),
            access_token: account.access_token.clone(),
            account_type: account.info.account_type.clone(),
            server: account.server.clone(),
        },
        None => LaunchAccount {
            username: "Player".to_owned(),
            uuid: offline_uuid("Player"),
            access_token: String::new(),
            account_type: "离线账户".to_owned(),
            server: String::new(),
        },
    }
}

/// 第三方 Yggdrasil：地址拼接与响应解析抽成纯函数，登录流程只做编排。
fn authlib_endpoint(server: &str, path: &str) -> String {
    format!("{}/authserver/{path}", server.trim().trim_end_matches('/'))
}

#[derive(Clone, Deserialize)]
struct AuthlibProfile {
    id: String,
    name: String,
}

#[derive(Clone, Deserialize)]
struct AuthlibToken {
    #[serde(rename = "accessToken")]
    access_token: String,
    #[serde(rename = "selectedProfile", default)]
    selected_profile: Option<AuthlibProfile>,
    #[serde(rename = "availableProfiles", default)]
    available_profiles: Vec<AuthlibProfile>,
}

fn parse_authlib(text: &str) -> Result<(String, AuthlibProfile), String> {
    let token: AuthlibToken =
        serde_json::from_str(text).map_err(|error| format!("解析认证响应失败：{error}"))?;
    let profile = token
        .selected_profile
        .clone()
        .or_else(|| token.available_profiles.first().cloned())
        .ok_or("该账户没有可用的角色")?;
    Ok((token.access_token, profile))
}

fn authlib_error(text: &str, status: reqwest::StatusCode) -> String {
    serde_json::from_str::<Value>(text)
        .ok()
        .and_then(|json| {
            json.get("errorMessage")
                .or_else(|| json.get("error"))
                .and_then(Value::as_str)
                .map(str::to_owned)
        })
        .unwrap_or_else(|| format!("认证失败：HTTP {status}"))
}

/// 以 Yggdrasil 协议登录第三方服务并写入账户；同 UUID 的旧记录会被替换。
pub async fn add_authlib(
    store: &mut AccountStore,
    http: &reqwest::Client,
    server: &str,
    username: &str,
    password: &str,
) -> Result<AccountInfo, String> {
    let endpoint = authlib_endpoint(server, "authenticate");
    let body = serde_json::json!({
        "agent": { "name": "Minecraft", "version": 1 },
        "username": username,
        "password": password,
        "requestUser": false,
    });
    let response = http
        .post(&endpoint)
        .json(&body)
        .send()
        .await
        .map_err(|error| format!("连接认证服务器失败：{error}"))?;
    let status = response.status();
    let text = response
        .text()
        .await
        .map_err(|error| format!("读取认证响应失败：{error}"))?;
    if !status.is_success() {
        return Err(authlib_error(&text, status));
    }
    let (access_token, profile) = parse_authlib(&text)?;
    let uuid = normalize_uuid(&profile.id).unwrap_or(profile.id);
    let id = format!("authlib:{uuid}");

    let info = AccountInfo {
        id: id.clone(),
        username: profile.name,
        uuid,
        account_type: "第三方账户".to_owned(),
        expires_at: 0,
    };
    store.accounts.retain(|account| account.info.id != id);
    store.active_id = id.clone();
    store.accounts.push(AccountRecord {
        info: info.clone(),
        access_token,
        refresh_token: String::new(),
        server: server.trim().to_owned(),
    });
    save(store)?;
    Ok(info)
}

async fn json_request<T: DeserializeOwned>(
    response: reqwest::Response,
    label: &str,
) -> Result<T, String> {
    let status = response.status();
    let text = response
        .text()
        .await
        .map_err(|error| format!("{label}读取失败：{error}"))?;
    if !status.is_success() {
        let detail = serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|value| {
                value["error_description"]
                    .as_str()
                    .or_else(|| value["error"].as_str())
                    .or_else(|| value["errorMessage"].as_str())
                    .map(str::to_owned)
            })
            .unwrap_or_else(|| text.chars().take(240).collect());
        return Err(format!("{label}失败（HTTP {status}）：{detail}"));
    }
    serde_json::from_str(&text).map_err(|error| format!("{label}响应格式错误：{error}"))
}

pub async fn start_device(http: &reqwest::Client) -> Result<DeviceCode, String> {
    #[derive(Deserialize)]
    struct Response {
        user_code: String,
        verification_uri: String,
        device_code: String,
        expires_in: u64,
        interval: u64,
    }
    let response: Response = json_request(
        http.post(format!("{LOGIN_BASE}/devicecode"))
            .form(&[
                ("client_id", CLIENT_ID),
                ("scope", "XboxLive.signin offline_access"),
            ])
            .send()
            .await
            .map_err(|error| format!("请求微软登录失败：{error}"))?,
        "请求微软登录",
    )
    .await?;
    Ok(DeviceCode {
        user_code: response.user_code,
        verification_uri: response.verification_uri,
        device_code: response.device_code,
        expires_in: response.expires_in,
        interval: response.interval.max(1),
    })
}

async fn token(http: &reqwest::Client, form: &[(&str, &str)]) -> Result<TokenResponse, String> {
    json_request(
        http.post(format!("{LOGIN_BASE}/token"))
            .form(form)
            .send()
            .await
            .map_err(|error| format!("微软令牌请求失败：{error}"))?,
        "微软令牌",
    )
    .await
}

async fn finish_device(
    http: &reqwest::Client,
    device_code: &str,
    interval: u64,
    expires_in: u64,
) -> Result<MicrosoftAccount, String> {
    let started = now();
    let mut delay = interval.max(1);
    loop {
        if now().saturating_sub(started) >= expires_in {
            return Err("登录已超时，请重新获取验证码".to_owned());
        }
        tokio::time::sleep(Duration::from_secs(delay)).await;
        let response = http
            .post(format!("{LOGIN_BASE}/token"))
            .form(&[
                ("client_id", CLIENT_ID),
                ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
                ("device_code", device_code),
            ])
            .send()
            .await
            .map_err(|error| format!("等待微软授权失败：{error}"))?;
        let text = response
            .text()
            .await
            .map_err(|error| format!("读取授权结果失败：{error}"))?;
        if let Ok(token) = serde_json::from_str::<TokenResponse>(&text) {
            return microsoft_account(http, token).await;
        }
        let error = serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|value| value["error"].as_str().map(str::to_owned))
            .unwrap_or_default();
        match error.as_str() {
            "authorization_pending" => {}
            "slow_down" => delay += 5,
            "authorization_declined" => return Err("已取消微软授权".to_owned()),
            "expired_token" => return Err("登录验证码已过期".to_owned()),
            _ => return Err(format!("微软授权失败：{error}")),
        }
    }
}

struct MicrosoftAccount {
    info: AccountInfo,
    access_token: String,
    refresh_token: String,
}

async fn microsoft_account(
    http: &reqwest::Client,
    token: TokenResponse,
) -> Result<MicrosoftAccount, String> {
    let xbox: Value = json_request(
        http.post("https://user.auth.xboxlive.com/user/authenticate")
            .json(&serde_json::json!({
                "Properties": {
                    "AuthMethod": "RPS",
                    "SiteName": "user.auth.xboxlive.com",
                    "RpsTicket": format!("d={}", token.access_token)
                },
                "RelyingParty": "http://auth.xboxlive.com",
                "TokenType": "JWT"
            }))
            .send()
            .await
            .map_err(|error| format!("Xbox Live 登录失败：{error}"))?,
        "Xbox Live 登录",
    )
    .await?;
    let xbox_token = xbox["Token"].as_str().ok_or("Xbox Live 未返回令牌")?;
    let xsts: Value = json_request(
        http.post("https://xsts.auth.xboxlive.com/xsts/authorize")
            .json(&serde_json::json!({
                "Properties": { "SandboxId": "RETAIL", "UserTokens": [xbox_token] },
                "RelyingParty": "rp://api.minecraftservices.com/",
                "TokenType": "JWT"
            }))
            .send()
            .await
            .map_err(|error| format!("Xbox XSTS 验证失败：{error}"))?,
        "Xbox XSTS 验证",
    )
    .await?;
    let xsts_token = xsts["Token"].as_str().ok_or("XSTS 未返回令牌")?;
    let uhs = xsts["DisplayClaims"]["xui"][0]["uhs"]
        .as_str()
        .ok_or("XSTS 未返回用户标识")?;
    let minecraft: Value = json_request(
        http.post("https://api.minecraftservices.com/authentication/login_with_xbox")
            .json(&serde_json::json!({ "identityToken": format!("XBL3.0 x={uhs};{xsts_token}") }))
            .send()
            .await
            .map_err(|error| format!("Minecraft 登录失败：{error}"))?,
        "Minecraft 登录",
    )
    .await?;
    let access_token = minecraft["access_token"]
        .as_str()
        .ok_or("Minecraft 未返回访问令牌")?
        .to_owned();
    let profile: Value = json_request(
        http.get("https://api.minecraftservices.com/minecraft/profile")
            .bearer_auth(&access_token)
            .send()
            .await
            .map_err(|error| format!("读取正版档案失败：{error}"))?,
        "读取正版档案",
    )
    .await?;
    let username = profile["name"]
        .as_str()
        .ok_or("该账户没有 Minecraft 档案")?;
    let uuid = profile["id"].as_str().ok_or("正版档案缺少 UUID")?;
    let uuid = if uuid.len() == 32 {
        format!(
            "{}-{}-{}-{}-{}",
            &uuid[0..8],
            &uuid[8..12],
            &uuid[12..16],
            &uuid[16..20],
            &uuid[20..32]
        )
    } else {
        uuid.to_owned()
    };
    Ok(MicrosoftAccount {
        info: AccountInfo {
            id: format!("microsoft:{uuid}"),
            username: username.to_owned(),
            uuid,
            account_type: "微软账户".to_owned(),
            expires_at: now() + token.expires_in,
        },
        access_token,
        refresh_token: token.refresh_token.unwrap_or_default(),
    })
}

pub async fn ensure_active(
    http: &reqwest::Client,
    store: &mut AccountStore,
) -> Result<LaunchAccount, String> {
    let index = store
        .accounts
        .iter()
        .position(|account| account.info.id == store.active_id)
        .unwrap_or(0);
    if store.accounts[index].info.account_type == "离线账户" {
        return Ok(active(store));
    }
    let record = store.accounts[index].clone();
    if record.info.expires_at > now() + 300 && !record.access_token.is_empty() {
        return Ok(active(store));
    }
    if record.refresh_token.is_empty() {
        return Err("微软登录已过期，请在账户管理中重新登录".to_owned());
    }
    let token = token(
        http,
        &[
            ("client_id", CLIENT_ID),
            ("grant_type", "refresh_token"),
            ("refresh_token", &record.refresh_token),
            ("scope", "XboxLive.signin offline_access"),
        ],
    )
    .await?;
    let info = microsoft_account(http, token.clone()).await?;
    let refresh_token = token.refresh_token.unwrap_or(record.refresh_token);
    store.accounts[index] = AccountRecord {
        info: info.info,
        access_token: info.access_token,
        refresh_token,
        ..AccountRecord::default()
    };
    save(store)?;
    Ok(active(store))
}

pub async fn add_device_account(
    store: &mut AccountStore,
    http: &reqwest::Client,
    device: &DeviceCode,
) -> Result<AccountInfo, String> {
    let pending = finish_device(
        http,
        &device.device_code,
        device.interval,
        device.expires_in,
    )
    .await?;
    store
        .accounts
        .retain(|account| account.info.id != pending.info.id);
    store.active_id = pending.info.id.clone();
    let info = pending.info.clone();
    store.accounts.push(AccountRecord {
        info: pending.info,
        access_token: pending.access_token,
        refresh_token: pending.refresh_token,
        ..AccountRecord::default()
    });
    save(store)?;
    Ok(info)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn authlib_endpoint_trims_trailing_slash() {
        assert_eq!(
            authlib_endpoint("https://littleskin.cn/api/yggdrasil/", "authenticate"),
            "https://littleskin.cn/api/yggdrasil/authserver/authenticate"
        );
        assert_eq!(
            authlib_endpoint("  https://example.com  ", "refresh"),
            "https://example.com/authserver/refresh"
        );
    }

    #[test]
    fn parse_authlib_prefers_selected_profile() {
        let text = r#"{
            "accessToken": "token",
            "selectedProfile": { "id": "abc", "name": "Steve" },
            "availableProfiles": [{ "id": "def", "name": "Alex" }]
        }"#;
        let (token, profile) = parse_authlib(text).expect("parse");
        assert_eq!(token, "token");
        assert_eq!(profile.name, "Steve");

        let fallback = r#"{"accessToken":"t","availableProfiles":[{"id":"def","name":"Alex"}]}"#;
        let (_, profile) = parse_authlib(fallback).expect("fallback");
        assert_eq!(profile.name, "Alex");

        assert!(
            parse_authlib(r#"{"accessToken":"t"}"#).is_err(),
            "没有角色应报错"
        );
    }

    #[test]
    fn authlib_error_prefers_message_field() {
        let status = reqwest::StatusCode::FORBIDDEN;
        let message = authlib_error(
            r#"{"error":"ForbiddenOperationException","errorMessage":"密码错误"}"#,
            status,
        );
        assert_eq!(message, "密码错误");
        assert_eq!(
            authlib_error("not json", status),
            "认证失败：HTTP 403 Forbidden"
        );
    }
}
