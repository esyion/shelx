//! 测试用的 HTTP 假传输:把每一笔请求(方法、地址、头、体)记下来,并按脚本回放应答。
//!
//! 协议探测与正式对话的报文测试用它断言「只打协议规定的路径、只带该带的鉴权头」,
//! 以及在各种应答下(2xx 正常体、2xx 错误体、401、404、传输失败)的判读结论。
//! 非流式通道按脚本回放;流式通道只记录请求,一律回失败。不发任何网络请求。

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

use rig::http_client::{
    Bytes, Error, HttpClientExt, LazyBody, MultipartForm, Request, Response, StreamingResponse,
};

/// 一笔回放。
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Reply {
    /// 传输层给出了应答:状态码、响应体、附加响应头。
    Status(u16, String, Vec<(&'static str, String)>),
    /// 请求没有到达服务商(地址解析不了、连不上)。
    Transport(&'static str),
}

/// 记录下来的一笔请求。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Seen {
    /// 请求方法。
    pub method: String,
    /// 完整地址。
    pub url: String,
    /// 全部请求头(名字小写)。
    pub headers: Vec<(String, String)>,
    /// 请求体(UTF-8 文本)。
    pub body: String,
}

impl Seen {
    /// 取某个请求头的值(名字不分大小写)。
    #[must_use]
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }
}

/// 可编排的假传输:请求到达时弹出一笔回放;脚本空了回 502。
#[derive(Clone, Default)]
pub struct ScriptedTransport {
    /// 待回放的应答。
    replies: Arc<Mutex<VecDeque<Reply>>>,
    /// 已到达的请求。
    seen: Arc<Mutex<Vec<Seen>>>,
}

impl ScriptedTransport {
    /// 追加一笔回放。
    pub fn push(&self, reply: Reply) {
        self.replies.lock().expect("回放锁").push_back(reply);
    }

    /// 已到达请求的快照(取走后清空)。
    #[must_use]
    pub fn take(&self) -> Vec<Seen> {
        std::mem::take(&mut *self.seen.lock().expect("记录锁"))
    }

    /// 记一笔请求并取出下一笔回放。
    fn admit<T: Into<Bytes>>(&self, req: Request<T>) -> Reply {
        let (parts, body) = req.into_parts();
        let bytes: Bytes = body.into();
        let headers = parts
            .headers
            .iter()
            .map(|(name, value)| {
                (
                    name.as_str().to_ascii_lowercase(),
                    String::from_utf8_lossy(value.as_bytes()).into_owned(),
                )
            })
            .collect();
        self.seen.lock().expect("记录锁").push(Seen {
            method: parts.method.as_str().to_owned(),
            url: parts.uri.to_string(),
            headers,
            body: String::from_utf8_lossy(&bytes).into_owned(),
        });
        self.replies
            .lock()
            .expect("回放锁")
            .pop_front()
            .unwrap_or(Reply::Status(502, "script exhausted".into(), Vec::new()))
    }
}

/// 把一笔回放变成应答或传输错误。
#[allow(clippy::result_large_err)]
fn fulfill<U>(reply: Reply) -> rig::http_client::Result<Response<LazyBody<U>>>
where
    U: From<Bytes> + Send + 'static,
{
    match reply {
        Reply::Transport(message) => Err(Error::Instance(Box::new(std::io::Error::other(message)))),
        // 与真实传输(rig-reqwest)一致:非 2xx 不作为应答交回,而是「带详情的失败」。
        Reply::Status(status, body, headers) if !(200..300).contains(&status) => {
            let mut map = rig::http_client::HeaderMap::new();
            for (name, value) in &headers {
                map.append(
                    *name,
                    rig::http_client::HeaderValue::from_str(value).expect("合法的响应头"),
                );
            }
            Err(Error::InvalidStatusCodeWithDetails {
                status: rig::http_client::StatusCode::from_u16(status).unwrap_or_default(),
                body,
                headers: map,
            })
        }
        Reply::Status(status, body, headers) => {
            let bytes = Bytes::from(body);
            let lazy: LazyBody<U> = Box::pin(async move { Ok(U::from(bytes)) });
            let mut builder = Response::builder().status(status);
            for (name, value) in &headers {
                builder = builder.header(*name, value.clone());
            }
            builder.body(lazy).map_err(Error::Protocol)
        }
    }
}

impl HttpClientExt for ScriptedTransport {
    fn send<T, U>(
        &self,
        req: Request<T>,
    ) -> impl std::future::Future<Output = rig::http_client::Result<Response<LazyBody<U>>>>
           + Send
           + 'static
    where
        T: Into<Bytes> + Send,
        U: From<Bytes> + Send + 'static,
    {
        let reply = self.admit(req);
        async move { fulfill::<U>(reply) }
    }

    fn send_multipart<U>(
        &self,
        _req: Request<MultipartForm>,
    ) -> impl std::future::Future<Output = rig::http_client::Result<Response<LazyBody<U>>>>
           + Send
           + 'static
    where
        U: From<Bytes> + Send + 'static,
    {
        let failure = unscripted("multipart");
        async { Err(failure) }
    }

    fn send_streaming<T>(
        &self,
        req: Request<T>,
    ) -> impl std::future::Future<Output = rig::http_client::Result<StreamingResponse>> + Send
    where
        T: Into<Bytes> + Send,
    {
        // 流式通道不回放,只把请求记下来(报文测试据此断言流式请求的鉴权头)。
        let _ = self.admit(req);
        let failure = unscripted("streaming");
        async { Err(failure) }
    }
}

/// 走到没有脚本的通道时的错误。
fn unscripted(lane: &str) -> Error {
    Error::Instance(Box::new(std::io::Error::other(format!("{lane} 未经脚本"))))
}
