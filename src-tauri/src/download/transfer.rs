//! 分块并行传输：Range 探测、按主机配额、慢段二分、块位图续传。
//!
//! 顺序下载仍是默认兜底（`super::transfer_single`），本模块只在服务器支持 Range
//! 且文件达到阈值时接管。失败时不做进程内重试——外层 `download_job` 负责换源重试。

use std::{
    collections::HashMap,
    io::SeekFrom,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant},
};

use futures_util::StreamExt;
use reqwest::{header::RANGE, Client, StatusCode};
use tauri::async_runtime::JoinHandle;
use tokio::{
    fs::OpenOptions,
    io::{AsyncSeekExt, AsyncWriteExt},
    sync::Semaphore,
};

use super::{
    file_sha1, part_path,
    segments::{BlockMap, BLOCK},
    transfer_single, Job, JobError, TaskHandle,
};

/// 小于该值直接顺序下载：分段开销与合并成本不划算。
const MIN_SEGMENTED: u64 = 8 * 1024 * 1024;
/// 单段目标长度；上限 `MAX_SPANS` 段，避免把一条连接拆成几十条。
const TARGET_SPAN: u64 = 8 * 1024 * 1024;
const MAX_SPANS: usize = 8;
/// 8 秒内低于 50 KiB/s 判为慢段，剩余 ≥ 2 MiB 时二分。
const SLOW_BYTES_PER_SEC: u64 = 50 * 1024;
const SLOW_TICKS: u8 = 4;
const SAMPLE: Duration = Duration::from_secs(2);
const RANGE_TTL: Duration = Duration::from_secs(600);
const DEAD_TTL: Duration = Duration::from_secs(120);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(25);
const PROBE_TIMEOUT: Duration = Duration::from_secs(10);
const ATTEMPTS: usize = 3;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Outcome {
    Done,
    Fallback,
}

/// 单次下载运行的连接预算：全局上限来自设置，主机层再切一层，避免镜像域名被
/// 自己的并发压成瓶颈（PCL 的 `HostConnectionQuotas` 同理）。
pub struct Limits {
    global: Arc<Semaphore>,
    hosts: Mutex<HashMap<String, Arc<Semaphore>>>,
    per_host: usize,
}

impl Limits {
    pub fn new(connections: u32) -> Arc<Self> {
        let connections = connections.clamp(1, 128) as usize;
        let per_host = (connections / 8).clamp(2, 8);
        Arc::new(Self {
            global: Arc::new(Semaphore::new(connections)),
            hosts: Mutex::new(HashMap::new()),
            per_host,
        })
    }

    fn host(&self, key: &str) -> Arc<Semaphore> {
        let mut hosts = self.hosts.lock().unwrap_or_else(|e| e.into_inner());
        hosts
            .entry(key.to_owned())
            .or_insert_with(|| Arc::new(Semaphore::new(self.per_host)))
            .clone()
    }
}

struct RangeState {
    supported: bool,
    checked: Instant,
    dead_until: Option<Instant>,
    false_claims: u8,
}

fn range_cache() -> &'static Mutex<HashMap<String, RangeState>> {
    static CACHE: OnceLock<Mutex<HashMap<String, RangeState>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Range 能力按 (scheme, host, port) 缓存：源站可能整域不支持，逐文件探测太贵。
fn host_key(url: &str) -> String {
    match reqwest::Url::parse(url) {
        Ok(url) => format!(
            "{}://{}:{}",
            url.scheme(),
            url.host_str().unwrap_or_default(),
            url.port_or_known_default().unwrap_or(0)
        ),
        Err(_) => url.to_owned(),
    }
}

fn cached_support(key: &str) -> Option<bool> {
    let cache = range_cache().lock().unwrap_or_else(|e| e.into_inner());
    cache
        .get(key)
        .filter(|state| state.checked.elapsed() < RANGE_TTL)
        .map(|state| state.supported)
}

fn record_support(key: &str, supported: bool) {
    let mut cache = range_cache().lock().unwrap_or_else(|e| e.into_inner());
    cache.insert(
        key.to_owned(),
        RangeState {
            supported,
            checked: Instant::now(),
            dead_until: None,
            false_claims: 0,
        },
    );
}

fn record_false_claim(key: &str) {
    let mut cache = range_cache().lock().unwrap_or_else(|e| e.into_inner());
    let state = cache.entry(key.to_owned()).or_insert(RangeState {
        supported: false,
        checked: Instant::now(),
        dead_until: None,
        false_claims: 0,
    });
    state.false_claims = state.false_claims.saturating_add(1);
    if state.false_claims >= 2 {
        state.supported = false;
        state.checked = Instant::now();
        state.dead_until = Some(Instant::now() + DEAD_TTL);
    }
}

fn is_dead(key: &str) -> bool {
    let now = Instant::now();
    let mut cache = range_cache().lock().unwrap_or_else(|e| e.into_inner());
    let expired = match cache.get(key) {
        Some(state) => match state.dead_until {
            Some(until) if until > now => return true,
            Some(_) => true,
            None => false,
        },
        None => false,
    };
    // 观察期结束后整条记录作废，下次重新探测，而不是一直沿用"不支持"的结论。
    if expired {
        cache.remove(key);
    }
    false
}

async fn probe(http: &Client, url: &str) -> bool {
    let request = http.get(url).header(RANGE, "bytes=0-1");
    match tokio::time::timeout(PROBE_TIMEOUT, request.send()).await {
        Ok(Ok(response)) => {
            response.status() == StatusCode::PARTIAL_CONTENT
                && response
                    .headers()
                    .contains_key(reqwest::header::CONTENT_RANGE)
        }
        _ => false,
    }
}

pub(crate) async fn fetch(
    http: &Client,
    url: &str,
    job: &Job,
    task: &Arc<TaskHandle>,
    limits: &Arc<Limits>,
) -> Result<(), JobError> {
    if job.size < MIN_SEGMENTED {
        return transfer_single(http, url, task, job).await;
    }
    let key = host_key(url);
    if is_dead(&key) {
        return transfer_single(http, url, task, job).await;
    }
    let supported = match cached_support(&key) {
        Some(value) => value,
        None => {
            let value = probe(http, url).await;
            record_support(&key, value);
            value
        }
    };
    if !supported {
        return transfer_single(http, url, task, job).await;
    }
    match segmented(http, url, job, task, limits, &key).await? {
        Outcome::Done => Ok(()),
        Outcome::Fallback => transfer_single(http, url, task, job).await,
    }
}

async fn segmented(
    http: &Client,
    url: &str,
    job: &Job,
    task: &Arc<TaskHandle>,
    limits: &Arc<Limits>,
    key: &str,
) -> Result<Outcome, JobError> {
    let part = part_path(&job.dest);
    if let Some(parent) = part.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|error| JobError::Failed(format!("创建目录失败：{error}")))?;
    }
    let existing = tokio::fs::metadata(&part)
        .await
        .map(|metadata| metadata.len())
        .unwrap_or(0);
    let map_file = map_path(&part);

    let map = match BlockMap::load(&map_file) {
        Some(map) if map.total() == job.size => map,
        // 旧的顺序续传只可能留下前缀，长度可信；其余情况一律从零开始。
        _ if existing > 0 && existing < job.size => BlockMap::from_prefix(job.size, existing),
        _ => BlockMap::new(job.size),
    };
    if existing != job.size {
        let file = OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(&part)
            .await
            .map_err(|error| JobError::Failed(format!("创建临时文件失败：{error}")))?;
        file.set_len(job.size)
            .await
            .map_err(|error| JobError::Failed(format!("预分配失败：{error}")))?;
    }

    let map = Arc::new(Mutex::new(map));
    for _ in 0..ATTEMPTS {
        let missing = map.lock().unwrap_or_else(|e| e.into_inner()).missing();
        if missing.is_empty() {
            break;
        }
        let spans = plan_spans(&missing, TARGET_SPAN, MAX_SPANS);
        let outcome = run_spans(
            make_shared(http, url, &part, task, limits, &map, key),
            spans,
        )
        .await;
        match outcome {
            Ok(Outcome::Fallback) => {
                let _ = tokio::fs::remove_file(&part).await;
                let _ = tokio::fs::remove_file(&map_file).await;
                return Ok(Outcome::Fallback);
            }
            Ok(Outcome::Done) => {}
            // CDN 的重定向链可能只对分块 Range 返回 404，完整 GET 可用：回退单流。
            Err(JobError::Failed(message)) if message.contains("HTTP 404") => {
                let _ = tokio::fs::remove_file(&part).await;
                let _ = tokio::fs::remove_file(&map_file).await;
                return Ok(Outcome::Fallback);
            }
            Err(error) => return Err(error),
        }
    }

    if !map.lock().unwrap_or_else(|e| e.into_inner()).is_done() {
        save_map(&map, &map_file);
        return Err(JobError::Failed("分段下载未完成，已保留断点".to_owned()));
    }

    let path = part.clone();
    let expected = job.sha1.clone();
    let digest = tokio::task::spawn_blocking(move || file_sha1(&path))
        .await
        .map_err(|error| JobError::Failed(format!("校验任务异常：{error}")))?
        .map_err(|error| JobError::Failed(format!("读取临时文件失败：{error}")))?;
    if !expected.is_empty() && digest != expected {
        let _ = tokio::fs::remove_file(&part).await;
        let _ = tokio::fs::remove_file(&map_file).await;
        return Err(JobError::Failed(format!(
            "SHA1 校验不一致（期望 {expected}，实际 {digest}）"
        )));
    }

    let _ = tokio::fs::remove_file(&job.dest).await;
    tokio::fs::rename(&part, &job.dest)
        .await
        .map_err(|error| JobError::Failed(format!("重命名失败：{error}")))?;
    let _ = tokio::fs::remove_file(&map_file).await;
    Ok(Outcome::Done)
}

struct Span {
    start: u64,
    limit: AtomicU64,
    /// 已落盘的字节位置；块边界对齐，供二分决策使用。
    pos: AtomicU64,
    /// 已收到的字节数，包含尚在缓冲区里的部分，用于测速。
    recv: AtomicU64,
    sample: AtomicU64,
    slow: AtomicU8,
    done: AtomicBool,
}

impl Span {
    fn new(start: u64, end: u64) -> Arc<Self> {
        Arc::new(Self {
            start,
            limit: AtomicU64::new(end),
            pos: AtomicU64::new(start),
            recv: AtomicU64::new(0),
            sample: AtomicU64::new(0),
            slow: AtomicU8::new(0),
            done: AtomicBool::new(false),
        })
    }
}

struct Shared {
    http: Client,
    url: String,
    part: PathBuf,
    task: Arc<TaskHandle>,
    map: Arc<Mutex<BlockMap>>,
    limits: Arc<Limits>,
    host: Arc<Semaphore>,
    key: String,
    failed: Mutex<Option<String>>,
    ignore_range: AtomicBool,
}

fn make_shared(
    http: &Client,
    url: &str,
    part: &Path,
    task: &Arc<TaskHandle>,
    limits: &Arc<Limits>,
    map: &Arc<Mutex<BlockMap>>,
    key: &str,
) -> Arc<Shared> {
    Arc::new(Shared {
        http: http.clone(),
        url: url.to_owned(),
        part: part.to_path_buf(),
        task: task.clone(),
        map: map.clone(),
        limits: limits.clone(),
        host: limits.host(key),
        key: key.to_owned(),
        failed: Mutex::new(None),
        ignore_range: AtomicBool::new(false),
    })
}

async fn run_spans(shared: Arc<Shared>, spans: Vec<(u64, u64)>) -> Result<Outcome, JobError> {
    let task = &shared.task;
    let map = &shared.map;
    let part = &shared.part;

    let mut live: Vec<Arc<Span>> = spans
        .into_iter()
        .map(|(start, end)| Span::new(start, end))
        .collect();
    let mut handles: Vec<JoinHandle<()>> = live
        .iter()
        .map(|span| {
            let shared = shared.clone();
            let span = span.clone();
            tauri::async_runtime::spawn(run_span(shared, span))
        })
        .collect();

    let mut tick: u32 = 0;
    loop {
        if task.flag() != super::RUN {
            stop_all(&live);
            finish(handles).await;
            save_map(map, &map_path(part));
            return Err(JobError::Aborted);
        }
        let failure = shared
            .failed
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        if let Some(message) = failure {
            stop_all(&live);
            finish(handles).await;
            save_map(map, &map_path(part));
            if shared.ignore_range.load(Ordering::SeqCst) {
                return Ok(Outcome::Fallback);
            }
            return Err(JobError::Failed(message));
        }
        if live.iter().all(|span| span.done.load(Ordering::SeqCst)) {
            break;
        }

        tokio::time::sleep(SAMPLE).await;
        tick += 1;
        if tick % 2 == 0 {
            save_map(map, &map_path(part));
        }
        if live.len() >= MAX_SPANS {
            continue;
        }

        let mut spawns: Vec<Arc<Span>> = Vec::new();
        for span in live.iter() {
            if span.done.load(Ordering::SeqCst) {
                continue;
            }
            let received = span.recv.load(Ordering::Relaxed);
            let last = span.sample.swap(received, Ordering::Relaxed);
            let speed = received.saturating_sub(last) / SAMPLE.as_secs().max(1);
            let pos = span.pos.load(Ordering::Relaxed);
            let limit = span.limit.load(Ordering::Relaxed);
            let remaining = limit.saturating_sub(pos);
            if speed < SLOW_BYTES_PER_SEC && remaining >= 2 * BLOCK {
                span.slow.fetch_add(1, Ordering::Relaxed);
            } else {
                span.slow.store(0, Ordering::Relaxed);
            }
            if span.slow.load(Ordering::Relaxed) < SLOW_TICKS {
                continue;
            }
            // 慢段二分：只切后半段，前半段继续跑，快段不受影响。
            let mid = (pos + remaining / 2) / BLOCK * BLOCK;
            if mid <= pos || mid >= limit {
                continue;
            }
            span.limit.store(mid, Ordering::Relaxed);
            span.slow.store(0, Ordering::Relaxed);
            spawns.push(Span::new(mid, limit));
        }
        live.extend(spawns.iter().cloned());
        for span in spawns {
            let shared = shared.clone();
            handles.push(tauri::async_runtime::spawn(run_span(shared, span)));
        }
    }

    finish(handles).await;
    Ok(Outcome::Done)
}

async fn finish(handles: Vec<JoinHandle<()>>) {
    for handle in handles {
        let _ = handle.await;
    }
}

fn stop_all(spans: &[Arc<Span>]) {
    for span in spans {
        let pos = span.pos.load(Ordering::Relaxed);
        span.limit.store(pos.max(span.start), Ordering::Relaxed);
    }
}

async fn run_span(shared: Arc<Shared>, span: Arc<Span>) {
    if let Err(JobError::Failed(message)) = span_once(shared.clone(), span.clone()).await {
        let mut failed = shared.failed.lock().unwrap_or_else(|e| e.into_inner());
        if failed.is_none() {
            *failed = Some(message);
        }
    }
    span.done.store(true, Ordering::SeqCst);
}

async fn span_once(shared: Arc<Shared>, span: Arc<Span>) -> Result<(), JobError> {
    let _host = shared
        .host
        .acquire()
        .await
        .map_err(|_| JobError::Failed("主机配额已关闭".to_owned()))?;
    let _global = shared
        .limits
        .global
        .acquire()
        .await
        .map_err(|_| JobError::Failed("全局配额已关闭".to_owned()))?;

    let mut file = OpenOptions::new()
        .write(true)
        .open(&shared.part)
        .await
        .map_err(|error| JobError::Failed(format!("打开临时文件失败：{error}")))?;
    file.seek(SeekFrom::Start(span.start))
        .await
        .map_err(|error| JobError::Failed(format!("定位写入位置失败：{error}")))?;

    let total = shared.map.lock().unwrap_or_else(|e| e.into_inner()).total();
    let mut buffer: Vec<u8> = Vec::with_capacity(BLOCK as usize);

    while span.pos.load(Ordering::Relaxed) < span.limit.load(Ordering::Relaxed) {
        if shared.task.flag() != super::RUN {
            return Err(JobError::Aborted);
        }
        // 未落盘的半块在下一次请求里重新下载：保证请求起点永远等于已落盘位置。
        buffer.clear();
        let start = span.pos.load(Ordering::Relaxed);
        let limit = span.limit.load(Ordering::Relaxed);
        if start >= limit {
            break;
        }
        let request = shared
            .http
            .get(&shared.url)
            .header(RANGE, format!("bytes={start}-{}", limit - 1));
        let response = tokio::time::timeout(REQUEST_TIMEOUT, request.send())
            .await
            .map_err(|_| JobError::Failed("连接超时".to_owned()))?
            .map_err(|error| JobError::Failed(format!("请求失败：{error}")))?;

        match response.status() {
            StatusCode::PARTIAL_CONTENT => {}
            StatusCode::OK => {
                record_false_claim(&shared.key);
                shared.ignore_range.store(true, Ordering::SeqCst);
                return Err(JobError::Failed("服务器忽略 Range 请求".to_owned()));
            }
            status => return Err(JobError::Failed(format!("HTTP {status}"))),
        }

        let mut stream = response.bytes_stream();
        loop {
            let next = tokio::select! {
                biased;
                _ = shared.task.paused() => {
                    file.flush().await.ok();
                    return Err(JobError::Aborted);
                }
                next = tokio::time::timeout(REQUEST_TIMEOUT, stream.next()) => {
                    match next {
                        Ok(value) => value,
                        Err(_) => {
                            file.flush().await.ok();
                            if shared.task.flag() != super::RUN {
                                return Err(JobError::Aborted);
                            }
                            return Err(JobError::Failed("读取超时".to_owned()));
                        }
                    }
                }
            };
            let Some(chunk) = next else { break };
            let chunk = chunk.map_err(|error| JobError::Failed(format!("传输中断：{error}")))?;
            let mut at = span.pos.load(Ordering::Relaxed);
            let room = span
                .limit
                .load(Ordering::Relaxed)
                .saturating_sub(at + buffer.len() as u64)
                .min(chunk.len() as u64);
            if room == 0 {
                break;
            }
            let take = room as usize;
            buffer.extend_from_slice(&chunk[..take]);
            span.recv.fetch_add(take as u64, Ordering::Relaxed);
            shared
                .task
                .done_bytes
                .fetch_add(take as u64, Ordering::Relaxed);

            while buffer.len() >= BLOCK as usize {
                file.write_all(&buffer[..BLOCK as usize])
                    .await
                    .map_err(|error| JobError::Failed(format!("写入失败：{error}")))?;
                buffer.drain(..BLOCK as usize);
                shared
                    .map
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .mark(at, BLOCK);
                at += BLOCK;
                span.pos.store(at, Ordering::Relaxed);
            }
        }
        file.flush()
            .await
            .map_err(|error| JobError::Failed(format!("刷新失败：{error}")))?;

        // 只写整块：半块留在缓冲区里等下一次请求补齐，保证位图标记与落盘一致。
        let at = span.pos.load(Ordering::Relaxed);
        if !buffer.is_empty() && at + buffer.len() as u64 == total {
            file.write_all(&buffer)
                .await
                .map_err(|error| JobError::Failed(format!("写入失败：{error}")))?;
            let len = buffer.len() as u64;
            buffer.clear();
            span.pos.store(at + len, Ordering::Relaxed);
            shared
                .map
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .mark(at, len);
        }
    }

    file.flush()
        .await
        .map_err(|error| JobError::Failed(format!("刷新失败：{error}")))?;
    Ok(())
}

fn save_map(map: &Arc<Mutex<BlockMap>>, path: &Path) {
    let snapshot = map.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let _ = snapshot.save(path);
}

fn plan_spans(missing: &[(u64, u64)], target: u64, cap: usize) -> Vec<(u64, u64)> {
    let total: u64 = missing.iter().map(|(start, end)| end - start).sum();
    if total == 0 {
        return Vec::new();
    }
    let target = target.max(BLOCK).max(total.div_ceil(cap.max(1) as u64));
    let mut spans = Vec::new();
    for &(start, end) in missing {
        let mut pos = start;
        while pos < end {
            let take = (end - pos).min(target);
            spans.push((pos, pos + take));
            pos += take;
        }
    }
    spans
}

fn map_path(part: &Path) -> PathBuf {
    let mut name = part.file_name().unwrap_or_default().to_os_string();
    name.push(".map");
    part.with_file_name(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_key_normalizes_scheme_and_port() {
        assert_eq!(
            host_key("https://libraries.minecraft.net/com/x.jar"),
            "https://libraries.minecraft.net:443"
        );
        assert_eq!(
            host_key("https://bmclapi2.bangbang93.com:8443/a"),
            "https://bmclapi2.bangbang93.com:8443"
        );
        assert_eq!(host_key("not a url"), "not a url");
    }

    #[test]
    fn plan_splits_by_target_and_respects_cap() {
        let spans = plan_spans(&[(0, 20 * BLOCK)], 4 * BLOCK, 8);
        assert_eq!(spans.len(), 5);
        assert_eq!(spans[0], (0, 4 * BLOCK));
        assert_eq!(spans.last().unwrap().1, 20 * BLOCK);

        let spans = plan_spans(&[(0, 32 * BLOCK)], 8 * BLOCK, 8);
        assert_eq!(spans.len(), 4);
    }

    #[test]
    fn plan_keeps_multiple_missing_ranges_separate() {
        let spans = plan_spans(&[(0, BLOCK), (3 * BLOCK, 4 * BLOCK)], 8 * BLOCK, 8);
        assert_eq!(spans, vec![(0, BLOCK), (3 * BLOCK, 4 * BLOCK)]);
    }

    #[test]
    fn plan_returns_empty_without_missing_blocks() {
        assert!(plan_spans(&[], 4 * BLOCK, 8).is_empty());
    }

    #[test]
    fn limits_cut_per_host_budget() {
        assert_eq!(Limits::new(2).per_host, 2);
        assert_eq!(Limits::new(128).per_host, 8);
        assert_eq!(Limits::new(64).per_host, 8);
    }

    #[test]
    fn hostile_host_is_marked_dead_after_two_false_claims() {
        let key = "https://example.invalid:443";
        record_support(key, true);
        assert_eq!(cached_support(key), Some(true));
        record_false_claim(key);
        assert!(!is_dead(key));
        record_false_claim(key);
        assert!(is_dead(key));
        assert_eq!(cached_support(key), Some(false));
        range_cache()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(key);
    }
}
