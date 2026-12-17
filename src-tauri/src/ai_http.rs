//! AI HTTP 由桌面后端发出（计划书 §8.2 / §16.3），避免 WebView 跨域，并支持系统/自定义代理。
//! 每个请求带前端分配的 id，可通过 `ai_http_cancel` 真正中止（§16.3 第 3 条「可停止」）。

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use reqwest::{Client, Method, Proxy};
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::State;
use tokio_util::sync::CancellationToken;

const PROXY_HINT: &str = "可开启代理软件的 TUN 模式，或在设置中填写可选的自定义代理地址。";

/// 前端据此前缀识别「用户主动取消」，与网络错误区分。
pub const CANCELLED_ERROR_PREFIX: &str = "AI_REQUEST_CANCELLED";

/// 取消命令可能先于请求注册到达（invoke 仍在路上），用墓碑记住；超时后清理。
const CANCEL_TOMBSTONE_TTL: Duration = Duration::from_secs(60);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiHttpResponse {
    pub status: u16,
    pub headers: HashMap<String, String>,
    pub body: String,
    /// 本次实际使用的代理模式：custom / system / env / none
    pub proxy_mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", content = "data", rename_all = "camelCase")]
pub enum AiStreamEvent {
    Chunk(String),
    Done,
    Error(String),
}

enum RegistryEntry {
    Active(CancellationToken),
    CancelledBeforeStart(Instant),
}

/// 正在进行的 AI 请求的取消句柄表。
#[derive(Default)]
pub struct AiRequestRegistry {
    entries: Mutex<HashMap<String, RegistryEntry>>,
}

impl AiRequestRegistry {
    /// 注册请求并返回取消令牌；若该 id 已被提前取消，返回已取消的令牌。
    pub fn register(&self, request_id: &str) -> Result<CancellationToken, String> {
        let mut entries = self
            .entries
            .lock()
            .map_err(|_| "请求表锁已损坏".to_string())?;
        entries.retain(|_, entry| match entry {
            RegistryEntry::CancelledBeforeStart(at) => at.elapsed() < CANCEL_TOMBSTONE_TTL,
            RegistryEntry::Active(_) => true,
        });
        let token = CancellationToken::new();
        match entries.remove(request_id) {
            Some(RegistryEntry::Active(existing)) => {
                entries.insert(request_id.to_string(), RegistryEntry::Active(existing));
                return Err(format!("请求 id 重复：{request_id}"));
            }
            Some(RegistryEntry::CancelledBeforeStart(_)) => token.cancel(),
            None => {}
        }
        entries.insert(request_id.to_string(), RegistryEntry::Active(token.clone()));
        Ok(token)
    }

    /// 取消请求。返回 true 表示命中了进行中的请求。
    pub fn cancel(&self, request_id: &str) -> bool {
        let Ok(mut entries) = self.entries.lock() else {
            return false;
        };
        match entries.get(request_id) {
            Some(RegistryEntry::Active(token)) => {
                token.cancel();
                true
            }
            Some(RegistryEntry::CancelledBeforeStart(_)) => false,
            None => {
                entries.insert(
                    request_id.to_string(),
                    RegistryEntry::CancelledBeforeStart(Instant::now()),
                );
                false
            }
        }
    }

    pub fn finish(&self, request_id: &str) {
        if let Ok(mut entries) = self.entries.lock() {
            if matches!(entries.get(request_id), Some(RegistryEntry::Active(_))) {
                entries.remove(request_id);
            }
        }
    }

    #[cfg(test)]
    fn active_count(&self) -> usize {
        self.entries
            .lock()
            .map(|e| {
                e.values()
                    .filter(|v| matches!(v, RegistryEntry::Active(_)))
                    .count()
            })
            .unwrap_or(0)
    }
}

/// 请求结束（成功、失败或取消）时从表中移除。
struct RegistrationGuard<'a> {
    registry: &'a AiRequestRegistry,
    request_id: String,
}

impl Drop for RegistrationGuard<'_> {
    fn drop(&mut self) {
        self.registry.finish(&self.request_id);
    }
}

#[derive(Debug)]
enum ProxyMode {
    Custom,
    System,
    Env,
    None,
}

impl ProxyMode {
    fn as_str(&self) -> &'static str {
        match self {
            ProxyMode::Custom => "custom",
            ProxyMode::System => "system",
            ProxyMode::Env => "env",
            ProxyMode::None => "none",
        }
    }
}

fn env_proxy_present() -> bool {
    [
        "HTTP_PROXY",
        "HTTPS_PROXY",
        "ALL_PROXY",
        "http_proxy",
        "https_proxy",
        "all_proxy",
    ]
    .iter()
    .any(|k| {
        std::env::var(k)
            .map(|v| !v.trim().is_empty())
            .unwrap_or(false)
    })
}

fn system_proxy_url() -> Option<String> {
    let proxy = sysproxy::Sysproxy::get_system_proxy().ok()?;
    if !proxy.enable || proxy.host.trim().is_empty() || proxy.port == 0 {
        return None;
    }
    Some(format!("http://{}:{}", proxy.host.trim(), proxy.port))
}

fn client_builder() -> reqwest::ClientBuilder {
    // 不设总超时：长流式输出不能按总时长中断（§16.3 第 3 条），空闲超时由前端负责。
    Client::builder()
        .connect_timeout(Duration::from_secs(30))
        .pool_idle_timeout(Duration::from_secs(30))
}

fn build_client(custom_proxy: Option<&str>) -> Result<(Client, ProxyMode), String> {
    let build = |builder: reqwest::ClientBuilder| {
        builder
            .build()
            .map_err(|e| format!("创建 HTTP 客户端失败：{e}"))
    };

    if let Some(url) = custom_proxy.map(str::trim).filter(|s| !s.is_empty()) {
        let proxy = Proxy::all(url).map_err(|e| format!("自定义代理无效：{e}"))?;
        return Ok((build(client_builder().proxy(proxy))?, ProxyMode::Custom));
    }

    if let Some(url) = system_proxy_url() {
        match Proxy::all(&url) {
            Ok(proxy) => return Ok((build(client_builder().proxy(proxy))?, ProxyMode::System)),
            Err(e) => eprintln!("[ai_http] system proxy parse failed: {e}"),
        }
    }

    let mode = if env_proxy_present() {
        ProxyMode::Env
    } else {
        ProxyMode::None
    };
    Ok((build(client_builder())?, mode))
}

fn enrich_network_error(message: String, proxy_mode: &ProxyMode) -> String {
    let lower = message.to_lowercase();
    let looks_network = [
        "proxy",
        "tunnel",
        "connect",
        "timed out",
        "timeout",
        "connection",
        "dns",
        "resolve",
    ]
    .iter()
    .any(|needle| lower.contains(needle));

    if matches!(proxy_mode, ProxyMode::None) || looks_network {
        format!("{message}。若访问海外接口失败：{PROXY_HINT}")
    } else {
        message
    }
}

fn cancelled_error() -> String {
    format!("{CANCELLED_ERROR_PREFIX}: 请求已取消")
}

fn parse_method(method: &str) -> Result<Method, String> {
    method
        .parse::<Method>()
        .map_err(|_| format!("不支持的 HTTP 方法：{method}"))
}

fn collect_headers(response: &reqwest::Response) -> HashMap<String, String> {
    response
        .headers()
        .iter()
        .filter_map(|(k, v)| v.to_str().ok().map(|val| (k.to_string(), val.to_string())))
        .collect()
}

pub struct HttpCall<'a> {
    pub client: &'a Client,
    pub method: Method,
    pub url: &'a str,
    pub headers: &'a HashMap<String, String>,
    pub body: Option<&'a str>,
}

/// 发送请求；取消时立即丢弃 future，底层连接随之关闭。
async fn send_cancellable(
    call: &HttpCall<'_>,
    token: &CancellationToken,
) -> Result<reqwest::Response, String> {
    let mut req = call.client.request(call.method.clone(), call.url);
    for (k, v) in call.headers {
        req = req.header(k.as_str(), v.as_str());
    }
    if let Some(b) = call.body {
        req = req.body(b.to_string());
    }
    tokio::select! {
        biased;
        _ = token.cancelled() => Err(cancelled_error()),
        result = req.send() => result.map_err(|e| e.to_string()),
    }
}

/// 流式字节解码：网络分块可能把一个多字节 UTF-8 字符切在两块之间。
/// 末尾不完整的字节先缓存，等下一块到达后拼成完整字符再输出；真正非法的字节才替换为 U+FFFD。
#[derive(Default)]
pub struct Utf8StreamDecoder {
    pending: Vec<u8>,
}

impl Utf8StreamDecoder {
    pub fn push(&mut self, bytes: &[u8]) -> String {
        self.pending.extend_from_slice(bytes);
        let mut out = String::new();
        let mut start = 0;
        loop {
            match std::str::from_utf8(&self.pending[start..]) {
                Ok(valid) => {
                    out.push_str(valid);
                    start = self.pending.len();
                    break;
                }
                Err(e) => {
                    let valid_end = start + e.valid_up_to();
                    // valid_up_to 之前的字节已校验为合法 UTF-8
                    out.push_str(
                        std::str::from_utf8(&self.pending[start..valid_end]).unwrap_or_default(),
                    );
                    match e.error_len() {
                        Some(bad) => {
                            out.push('\u{FFFD}');
                            start = valid_end + bad;
                        }
                        None => {
                            start = valid_end;
                            break;
                        }
                    }
                }
            }
        }
        self.pending.drain(..start);
        out
    }

    /// 流结束：剩下的残缺字节无法再补全，按替换字符输出。
    pub fn finish(&mut self) -> String {
        let rest = String::from_utf8_lossy(&self.pending).into_owned();
        self.pending.clear();
        rest
    }
}

pub struct RawResponse {
    pub status: u16,
    pub headers: HashMap<String, String>,
    pub body: String,
}

/// 非流式请求核心逻辑（与 Tauri 解耦，便于测试）。
pub async fn execute_request(
    call: &HttpCall<'_>,
    token: &CancellationToken,
) -> Result<RawResponse, String> {
    let response = send_cancellable(call, token).await?;
    let status = response.status().as_u16();
    let headers = collect_headers(&response);
    let body = tokio::select! {
        biased;
        _ = token.cancelled() => return Err(cancelled_error()),
        text = response.text() => text.map_err(|e| e.to_string())?,
    };
    Ok(RawResponse {
        status,
        headers,
        body,
    })
}

/// 流式请求核心逻辑：每收到一块调用 `on_chunk`；返回 false 表示接收方已关闭。
/// 取消时退出循环并丢弃字节流，连接随即断开，之后不再回传任何数据。
pub async fn execute_stream<F>(
    call: &HttpCall<'_>,
    token: &CancellationToken,
    mut on_chunk: F,
) -> Result<RawResponse, String>
where
    F: FnMut(String) -> bool,
{
    let response = send_cancellable(call, token).await?;
    let status = response.status().as_u16();
    let headers = collect_headers(&response);

    if !response.status().is_success() {
        let body = tokio::select! {
            biased;
            _ = token.cancelled() => return Err(cancelled_error()),
            text = response.text() => text.unwrap_or_default(),
        };
        return Ok(RawResponse {
            status,
            headers,
            body,
        });
    }

    let mut stream = response.bytes_stream();
    let mut decoder = Utf8StreamDecoder::default();
    let mut full = String::new();
    loop {
        let next = tokio::select! {
            biased;
            _ = token.cancelled() => return Err(cancelled_error()),
            item = stream.next() => item,
        };
        match next {
            None => {
                let tail = decoder.finish();
                if !tail.is_empty() {
                    full.push_str(&tail);
                    on_chunk(tail);
                }
                break;
            }
            Some(Ok(bytes)) => {
                let text = decoder.push(&bytes);
                if text.is_empty() {
                    continue;
                }
                full.push_str(&text);
                if !on_chunk(text) {
                    break;
                }
            }
            Some(Err(e)) => return Err(e.to_string()),
        }
    }
    Ok(RawResponse {
        status,
        headers,
        body: full,
    })
}

fn to_response(raw: RawResponse, proxy_mode: &ProxyMode) -> AiHttpResponse {
    AiHttpResponse {
        status: raw.status,
        headers: raw.headers,
        body: raw.body,
        proxy_mode: proxy_mode.as_str().to_string(),
    }
}

fn map_error(error: String, proxy_mode: &ProxyMode) -> String {
    if error.starts_with(CANCELLED_ERROR_PREFIX) {
        error
    } else {
        enrich_network_error(error, proxy_mode)
    }
}

/// 非流式 AI HTTP 请求。
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn ai_http_request(
    registry: State<'_, AiRequestRegistry>,
    request_id: String,
    url: String,
    method: String,
    headers: HashMap<String, String>,
    body: Option<String>,
    proxy_url: Option<String>,
) -> Result<AiHttpResponse, String> {
    let token = registry.register(&request_id)?;
    let _guard = RegistrationGuard {
        registry: &registry,
        request_id,
    };
    let (client, proxy_mode) = build_client(proxy_url.as_deref())?;
    let call = HttpCall {
        client: &client,
        method: parse_method(&method)?,
        url: &url,
        headers: &headers,
        body: body.as_deref(),
    };
    execute_request(&call, &token)
        .await
        .map(|raw| to_response(raw, &proxy_mode))
        .map_err(|e| map_error(e, &proxy_mode))
}

/// 流式 AI HTTP 请求：通过 Channel 推送文本块。
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn ai_http_stream(
    registry: State<'_, AiRequestRegistry>,
    request_id: String,
    url: String,
    method: String,
    headers: HashMap<String, String>,
    body: Option<String>,
    proxy_url: Option<String>,
    on_event: Channel<AiStreamEvent>,
) -> Result<AiHttpResponse, String> {
    let token = registry.register(&request_id)?;
    let _guard = RegistrationGuard {
        registry: &registry,
        request_id,
    };
    let (client, proxy_mode) = build_client(proxy_url.as_deref())?;
    let call = HttpCall {
        client: &client,
        method: parse_method(&method)?,
        url: &url,
        headers: &headers,
        body: body.as_deref(),
    };
    let result = execute_stream(&call, &token, |text| {
        on_event.send(AiStreamEvent::Chunk(text)).is_ok()
    })
    .await;

    match result {
        Ok(raw) => {
            let _ = on_event.send(AiStreamEvent::Done);
            Ok(to_response(raw, &proxy_mode))
        }
        Err(e) => {
            let msg = map_error(e, &proxy_mode);
            if !msg.starts_with(CANCELLED_ERROR_PREFIX) {
                let _ = on_event.send(AiStreamEvent::Error(msg.clone()));
            }
            Err(msg)
        }
    }
}

/// 中止进行中的 AI 请求。返回 true 表示命中了进行中的请求。
#[tauri::command]
pub fn ai_http_cancel(registry: State<'_, AiRequestRegistry>, request_id: String) -> bool {
    registry.cancel(&request_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::Arc;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    fn test_client() -> Client {
        Client::builder().no_proxy().build().unwrap()
    }

    async fn read_request_head(sock: &mut tokio::net::TcpStream) {
        let mut buf = Vec::new();
        let mut chunk = [0u8; 1024];
        while !buf.windows(4).any(|w| w == b"\r\n\r\n") {
            let n = sock.read(&mut chunk).await.unwrap_or(0);
            if n == 0 {
                break;
            }
            buf.extend_from_slice(&chunk[..n]);
        }
    }

    /// 无限流式服务端：持续发送 SSE 块，写失败即视为客户端已断开。
    async fn spawn_endless_stream_server() -> (String, Arc<AtomicBool>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let disconnected = Arc::new(AtomicBool::new(false));
        let flag = disconnected.clone();
        tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            read_request_head(&mut sock).await;
            let head = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n";
            if sock.write_all(head.as_bytes()).await.is_err() {
                flag.store(true, Ordering::SeqCst);
                return;
            }
            let payload = "data: {\"x\":1}\n\n";
            let frame = format!("{:x}\r\n{payload}\r\n", payload.len());
            loop {
                if sock.write_all(frame.as_bytes()).await.is_err() || sock.flush().await.is_err() {
                    flag.store(true, Ordering::SeqCst);
                    return;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        });
        (format!("http://{addr}/stream"), disconnected)
    }

    /// 迟迟不响应的服务端：用于验证非流式请求的取消。
    async fn spawn_hanging_server() -> (String, Arc<AtomicBool>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let closed = Arc::new(AtomicBool::new(false));
        let flag = closed.clone();
        tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            read_request_head(&mut sock).await;
            let mut buf = [0u8; 64];
            // 客户端断开时 read 返回 0 或错误
            loop {
                match sock.read(&mut buf).await {
                    Ok(0) | Err(_) => {
                        flag.store(true, Ordering::SeqCst);
                        return;
                    }
                    Ok(_) => continue,
                }
            }
        });
        (format!("http://{addr}/slow"), closed)
    }

    async fn wait_for(flag: &AtomicBool, timeout: Duration) -> bool {
        let start = Instant::now();
        while start.elapsed() < timeout {
            if flag.load(Ordering::SeqCst) {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        flag.load(Ordering::SeqCst)
    }

    #[test]
    fn enrich_mentions_proxy_hint_when_none() {
        let msg = enrich_network_error("connection refused".into(), &ProxyMode::None);
        assert!(msg.contains("TUN"));
    }

    #[test]
    fn cancelled_errors_are_not_enriched() {
        let msg = map_error(cancelled_error(), &ProxyMode::None);
        assert!(msg.starts_with(CANCELLED_ERROR_PREFIX));
        assert!(!msg.contains("TUN"));
    }

    #[test]
    fn registry_cancels_active_request() {
        let registry = AiRequestRegistry::default();
        let token = registry.register("a").unwrap();
        assert!(!token.is_cancelled());
        assert!(registry.cancel("a"));
        assert!(token.is_cancelled());
    }

    #[test]
    fn registry_honors_cancel_before_register() {
        let registry = AiRequestRegistry::default();
        assert!(!registry.cancel("early"));
        let token = registry.register("early").unwrap();
        assert!(token.is_cancelled());
    }

    #[test]
    fn registry_rejects_duplicate_active_id_and_cleans_up_on_finish() {
        let registry = AiRequestRegistry::default();
        let _token = registry.register("dup").unwrap();
        assert!(registry.register("dup").is_err());
        assert_eq!(registry.active_count(), 1);
        {
            let _guard = RegistrationGuard {
                registry: &registry,
                request_id: "dup".into(),
            };
        }
        assert_eq!(registry.active_count(), 0);
        assert!(registry.register("dup").is_ok());
    }

    #[tokio::test]
    async fn cancelling_stream_stops_chunks_and_closes_connection() {
        let (url, disconnected) = spawn_endless_stream_server().await;
        let client = test_client();
        let headers = HashMap::new();
        let token = CancellationToken::new();
        let chunks = Arc::new(AtomicUsize::new(0));

        let task = {
            let token = token.clone();
            let chunks = chunks.clone();
            let url = url.clone();
            tokio::spawn(async move {
                let call = HttpCall {
                    client: &client,
                    method: Method::POST,
                    url: &url,
                    headers: &headers,
                    body: Some("{}"),
                };
                execute_stream(&call, &token, |_| {
                    chunks.fetch_add(1, Ordering::SeqCst);
                    true
                })
                .await
            })
        };

        let start = Instant::now();
        while chunks.load(Ordering::SeqCst) < 2 && start.elapsed() < Duration::from_secs(5) {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert!(
            chunks.load(Ordering::SeqCst) >= 2,
            "stream should deliver chunks before cancel"
        );

        token.cancel();
        let result = tokio::time::timeout(Duration::from_secs(2), task)
            .await
            .expect("cancel must end the request promptly")
            .unwrap();
        let err = result.err().expect("cancelled stream returns an error");
        assert!(err.starts_with(CANCELLED_ERROR_PREFIX));

        let after_cancel = chunks.load(Ordering::SeqCst);
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert_eq!(
            chunks.load(Ordering::SeqCst),
            after_cancel,
            "no chunks after cancel"
        );

        assert!(
            wait_for(&disconnected, Duration::from_secs(3)).await,
            "server should observe the connection closing"
        );
    }

    #[tokio::test]
    async fn cancelling_plain_request_aborts_pending_response() {
        let (url, closed) = spawn_hanging_server().await;
        let client = test_client();
        let headers = HashMap::new();
        let token = CancellationToken::new();

        let task = {
            let token = token.clone();
            tokio::spawn(async move {
                let call = HttpCall {
                    client: &client,
                    method: Method::POST,
                    url: &url,
                    headers: &headers,
                    body: Some("{}"),
                };
                execute_request(&call, &token).await
            })
        };

        tokio::time::sleep(Duration::from_millis(150)).await;
        token.cancel();
        let result = tokio::time::timeout(Duration::from_secs(2), task)
            .await
            .expect("cancel must end the request promptly")
            .unwrap();
        assert!(result.err().unwrap().starts_with(CANCELLED_ERROR_PREFIX));
        assert!(
            wait_for(&closed, Duration::from_secs(3)).await,
            "server should observe the connection closing"
        );
    }

    /// 2 字节（é）、3 字节（汉字）、4 字节（😀、𠮷）字符混排
    const MIXED: &str = "é你好，世界😀𠮷ab";

    fn decode_in_pieces(bytes: &[u8], cuts: &[usize]) -> Vec<String> {
        let mut decoder = Utf8StreamDecoder::default();
        let mut out = Vec::new();
        let mut prev = 0;
        for &cut in cuts.iter().chain(std::iter::once(&bytes.len())) {
            out.push(decoder.push(&bytes[prev..cut]));
            prev = cut;
        }
        out.push(decoder.finish());
        out
    }

    #[test]
    fn utf8_decoder_rejoins_characters_split_at_every_byte_position() {
        for ch in ["é", "汉", "😀", "𠮷"] {
            let text = format!("前{ch}后");
            let bytes = text.as_bytes();
            let ch_start = "前".len();
            assert!(ch.len() >= 2);
            for cut in ch_start + 1..ch_start + ch.len() {
                let pieces = decode_in_pieces(bytes, &[cut]);
                assert_eq!(pieces.concat(), text, "{ch} cut at byte {cut}");
                assert!(pieces.iter().all(|p| !p.contains('\u{FFFD}')));
                // 被切开的字符完整出现在第二块，不会出现半个字
                assert_eq!(pieces[0], "前");
                assert_eq!(pieces[1], format!("{ch}后"));
            }
        }
    }

    #[test]
    fn utf8_decoder_handles_one_byte_at_a_time() {
        let bytes = MIXED.as_bytes();
        let cuts: Vec<usize> = (1..bytes.len()).collect();
        let pieces = decode_in_pieces(bytes, &cuts);
        assert_eq!(pieces.concat(), MIXED);
        for piece in &pieces {
            assert!(
                piece.chars().count() <= 1,
                "each piece is empty or one whole char"
            );
        }
    }

    #[test]
    fn utf8_decoder_handles_a_four_byte_char_spread_over_three_chunks() {
        let text = "😀";
        let pieces = decode_in_pieces(text.as_bytes(), &[1, 3]);
        assert_eq!(pieces, vec!["", "", "😀", ""]);
    }

    #[test]
    fn utf8_decoder_replaces_only_truly_invalid_bytes() {
        let mut decoder = Utf8StreamDecoder::default();
        let mut bytes = "好".as_bytes().to_vec();
        bytes.push(0xFF);
        bytes.extend_from_slice("的".as_bytes());
        assert_eq!(decoder.push(&bytes), "好\u{FFFD}的");
        // 流在半个字处结束：残缺字节在 finish 时输出为替换字符
        assert_eq!(decoder.push(&"字".as_bytes()[..2]), "");
        assert_eq!(decoder.finish(), "\u{FFFD}");
    }

    /// 按给定字节切点分块发送（每块之间暂停），模拟网络把汉字切开。
    async fn spawn_split_body_server(body: Vec<u8>, cuts: Vec<usize>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            read_request_head(&mut sock).await;
            let head = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n";
            sock.write_all(head.as_bytes()).await.unwrap();
            let mut prev = 0;
            for cut in cuts.into_iter().chain(std::iter::once(body.len())) {
                let piece = &body[prev..cut];
                prev = cut;
                let mut frame = format!("{:x}\r\n", piece.len()).into_bytes();
                frame.extend_from_slice(piece);
                frame.extend_from_slice(b"\r\n");
                sock.write_all(&frame).await.unwrap();
                sock.flush().await.unwrap();
                tokio::time::sleep(Duration::from_millis(40)).await;
            }
            let _ = sock.write_all(b"0\r\n\r\n").await;
            let _ = sock.flush().await;
        });
        format!("http://{addr}/split")
    }

    #[tokio::test]
    async fn stream_never_emits_broken_characters_when_network_splits_them() {
        let body = format!("data: {{\"content\":\"{MIXED}\"}}\n\n");
        let bytes = body.as_bytes().to_vec();
        let start = body.find('é').unwrap();
        // 切在 é 中间、"你" 的第 1/2 字节后、😀 的第 1 和第 3 字节后
        let ni = body.find('你').unwrap();
        let smile = body.find('😀').unwrap();
        let cuts = vec![start + 1, ni + 1, ni + 2, smile + 1, smile + 3];
        let url = spawn_split_body_server(bytes, cuts).await;

        let client = test_client();
        let headers = HashMap::new();
        let token = CancellationToken::new();
        let mut chunks: Vec<String> = Vec::new();
        let call = HttpCall {
            client: &client,
            method: Method::POST,
            url: &url,
            headers: &headers,
            body: Some("{}"),
        };
        let raw = execute_stream(&call, &token, |text| {
            chunks.push(text);
            true
        })
        .await
        .unwrap();

        assert!(
            chunks.len() >= 2,
            "server pauses between pieces, so several chunks arrive"
        );
        assert_eq!(chunks.concat(), body);
        assert_eq!(raw.body, body);
        assert!(chunks.iter().all(|c| !c.contains('\u{FFFD}')));
    }

    #[tokio::test]
    async fn pre_cancelled_token_never_sends() {
        let (url, _closed) = spawn_hanging_server().await;
        let client = test_client();
        let headers = HashMap::new();
        let token = CancellationToken::new();
        token.cancel();
        let call = HttpCall {
            client: &client,
            method: Method::POST,
            url: &url,
            headers: &headers,
            body: None,
        };
        let err = execute_request(&call, &token).await.err().unwrap();
        assert!(err.starts_with(CANCELLED_ERROR_PREFIX));
    }
}
