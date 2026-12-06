//! russh 传输层回环用例:用 russh 自带的服务端在 127.0.0.1 充当对端,把
//! [`RusshTransport`] 的「握手 → 主机指纹 TOFU → 认证 → 命令执行 → 断开」整条链路跑一遍。
//!
//! 不依赖外部 sshd,常规 `cargo test` 即执行(需要 docker 的真实 sshd 冒烟见
//! `tests/ssh_smoke.rs`)。主机密钥与用户私钥都在运行时随机生成,仓库里不放私钥材料。

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use russh::keys::ssh_key::{Algorithm, LineEnding};
use russh::keys::{HashAlg, PrivateKey};
use russh::server::{Auth, ChannelOpenHandle, PublicKeyOffer, Session, VerifiedPublicKey};
use shelx_lib::application::ports::{
    AuthPlan, AuthPromptRequest, HostKeyConfirmRequest, HostKeyStore, SessionEventSink,
    SessionStatusEvent, SshConnectParams, SshConnection,
};
use shelx_lib::application::prompt::PromptBroker;
use shelx_lib::infrastructure::sqlite::host_key_repo::SqliteHostKeyStore;
use shelx_lib::infrastructure::ssh::error::SshError;
use shelx_lib::infrastructure::ssh::session::RusshSession;
use shelx_lib::infrastructure::ssh::transport::RusshTransport;

/// 回环地址。
const HOST: &str = "127.0.0.1";
/// 回环用例固定的用户名与密码。
const USER: &str = "loopback";
const PASSWORD: &str = "loopback-pass";
/// 加密私钥文件的口令。
const KEY_PASSPHRASE: &str = "loopback-key-pass";
/// 故意用错的密码 / 口令。
const WRONG_SECRET: &str = "incorrect";
/// 单步等待上限:回环握手是毫秒级,超出即视为卡死而不是慢。
const STEP_TIMEOUT: Duration = Duration::from_secs(30);

/// 自动接受首次指纹的 sink:回环对端的指纹每次随机,TOFU 只需走通「询问 → 确认 → 落库」。
///
/// broker 在构造后反向注入(与 `tests/ssh_smoke.rs` 相同的接法)。
struct AutoAccept {
    /// 反向注入的桥。
    broker: std::sync::OnceLock<Arc<PromptBroker>>,
}

impl SessionEventSink for AutoAccept {
    fn auth_prompt(&self, _request: &AuthPromptRequest) {}
    fn hostkey_confirm(&self, request: &HostKeyConfirmRequest) {
        if let Some(broker) = self.broker.get() {
            let _ = broker.respond_hostkey(&request.request_id, true);
        }
    }
    fn status_changed(&self, _event: &SessionStatusEvent) {}
}

/// 回环对端:密码或公钥指纹白名单放行;exec 请求回显为 `echo:<命令>` 并以退出码 0 收尾。
#[derive(Clone)]
struct Peer {
    /// 放行的密码。
    password: String,
    /// 放行的公钥(SHA256 指纹)。
    allowed: Vec<String>,
}

impl Peer {
    /// 密码是否匹配(用户名固定为 [`USER`])。
    fn password_ok(&self, user: &str, password: &str) -> bool {
        user == USER && password == self.password
    }

    /// 公钥是否在白名单(用户名固定为 [`USER`])。
    fn key_ok(&self, user: &str, key: &russh::keys::PublicKey) -> bool {
        let fingerprint = key.fingerprint(HashAlg::Sha256).to_string();
        user == USER && self.allowed.contains(&fingerprint)
    }
}

impl russh::server::Handler for Peer {
    type Error = russh::Error;

    /// 密码认证。
    async fn auth_password(&mut self, user: &str, password: &str) -> Result<Auth, Self::Error> {
        Ok(if self.password_ok(user, password) {
            Auth::Accept
        } else {
            Auth::reject()
        })
    }

    /// 公钥探测:不在白名单当场拒绝,不让客户端继续签名(与真实 sshd 一致)。
    async fn auth_publickey_offered(
        &mut self,
        user: &str,
        offer: PublicKeyOffer<'_>,
    ) -> Result<Auth, Self::Error> {
        Ok(if self.key_ok(user, offer.public_key) {
            Auth::Accept
        } else {
            Auth::reject()
        })
    }

    /// 公钥认证:签名已由 russh 验过,这里只做白名单。
    async fn auth_publickey(
        &mut self,
        user: &str,
        key: VerifiedPublicKey<'_>,
    ) -> Result<Auth, Self::Error> {
        Ok(if self.key_ok(user, key.public_key) {
            Auth::Accept
        } else {
            Auth::reject()
        })
    }

    /// 客户端开 session 通道:一律接受。
    async fn channel_open_session(
        &mut self,
        _channel: russh::Channel<russh::server::Msg>,
        reply: ChannelOpenHandle,
        _session: &mut Session,
    ) -> Result<(), Self::Error> {
        reply.accept().await;
        Ok(())
    }

    /// exec 请求:回显 `echo:<命令>`,报退出码 0 后关闭通道。
    async fn exec_request(
        &mut self,
        channel: russh::ChannelId,
        data: &[u8],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        let mut echo = b"echo:".to_vec();
        echo.extend_from_slice(data);
        session.channel_success(channel)?;
        session.data(channel, echo)?;
        session.exit_status_request(channel, 0)?;
        session.eof(channel)?;
        session.close(channel)?;
        Ok(())
    }
}

/// 回环对端的句柄。
struct Loopback {
    /// 监听端口(127.0.0.1)。
    port: u16,
    /// 当前主机密钥;换一把即模拟「同一地址换了主机 / 被中间人顶替」。
    host_key: tokio::sync::watch::Sender<Arc<PrivateKey>>,
}

impl Loopback {
    /// 在 127.0.0.1 的随机端口起对端;`allowed` 是公钥认证的白名单。
    async fn start(password: &str, allowed: &[PrivateKey], host_key: PrivateKey) -> Self {
        let listener = tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
            .await
            .expect("回环端口监听");
        let port = listener.local_addr().expect("回环地址").port();
        let (host_key, current_key) = tokio::sync::watch::channel(Arc::new(host_key));
        let peer = Peer {
            password: password.to_owned(),
            allowed: allowed.iter().map(fingerprint).collect(),
        };
        tokio::spawn(async move {
            while let Ok((socket, _)) = listener.accept().await {
                let config = Arc::new(server_config(Arc::clone(&current_key.borrow())));
                let peer = peer.clone();
                tokio::spawn(async move {
                    if let Ok(running) = russh::server::run_stream(config, socket, peer).await {
                        let _ = running.await;
                    }
                });
            }
        });
        Self { port, host_key }
    }

    /// 当前主机密钥的 SHA256 指纹(与 shelx 落库的形态一致)。
    fn fingerprint(&self) -> String {
        fingerprint(&self.host_key.borrow())
    }

    /// 换一把主机密钥;此后新建的连接出示新指纹。
    fn rotate_host_key(&self, key: PrivateKey) {
        self.host_key.send(Arc::new(key)).expect("对端仍在运行");
    }
}

/// 对端配置:只带一把主机密钥;认证失败的固定延时归零,用例不必为每次拒绝等默认的 1 秒。
fn server_config(host_key: Arc<PrivateKey>) -> russh::server::Config {
    russh::server::Config {
        keys: vec![(*host_key).clone()],
        auth_rejection_time: Duration::ZERO,
        ..russh::server::Config::default()
    }
}

/// 运行时随机生成一把私钥(用例的一次性材料,用完即弃)。
fn random_key(algorithm: Algorithm) -> PrivateKey {
    PrivateKey::random(&mut rand::rng(), algorithm).expect("生成测试密钥")
}

/// 公钥的 SHA256 指纹,与 shelx 落库的形态一致。
fn fingerprint(key: &PrivateKey) -> String {
    key.public_key().fingerprint(HashAlg::Sha256).to_string()
}

/// 测试私钥的落盘格式。
#[derive(Clone, Copy)]
enum KeyFile {
    /// OpenSSH 格式,带口令(`ssh-keygen` 的默认落盘形态)。
    OpenSshEncrypted,
    /// PKCS#8 PEM,无口令。
    Pkcs8,
}

/// 把 `key` 按 `format` 写进临时目录的 `name` 文件,返回 (路径, 文件口令);非加密格式口令为空。
fn write_key_file(
    key: &PrivateKey,
    format: KeyFile,
    dir: &Path,
    name: &str,
) -> (PathBuf, Option<String>) {
    let (pem, passphrase) = match format {
        KeyFile::OpenSshEncrypted => (
            key.encrypt(&mut rand::rng(), KEY_PASSPHRASE)
                .expect("加密测试私钥")
                .to_openssh(LineEnding::LF)
                .expect("序列化 OpenSSH 私钥")
                .to_string(),
            Some(KEY_PASSPHRASE.to_owned()),
        ),
        KeyFile::Pkcs8 => {
            let mut pem = Vec::new();
            russh::keys::encode_pkcs8_pem(key, &mut pem).expect("序列化 PKCS#8 私钥");
            (String::from_utf8(pem).expect("PKCS#8 PEM 是 ASCII"), None)
        }
    };
    let path = dir.join(name);
    std::fs::write(&path, pem.as_bytes()).expect("写入私钥文件");
    (path, passphrase)
}

/// 组装私钥认证计划。
fn key_plan(path: PathBuf, passphrase: Option<String>) -> AuthPlan {
    AuthPlan::PrivateKey {
        path: Some(path),
        passphrase,
    }
}

/// 内存指纹库(每条用例独立,互不串味)。
fn in_memory_host_keys() -> Arc<SqliteHostKeyStore> {
    Arc::new(SqliteHostKeyStore::open_in_memory().expect("内存库"))
}

/// 组装被测传输器:指纹库 + 自动确认指纹的桥。
fn transport(host_keys: Arc<SqliteHostKeyStore>) -> Arc<RusshTransport> {
    let sink = Arc::new(AutoAccept {
        broker: std::sync::OnceLock::new(),
    });
    let broker = Arc::new(PromptBroker::new(sink.clone()));
    sink.broker
        .set(broker.clone())
        .ok()
        .expect("broker 只注入一次");
    Arc::new(RusshTransport::new(
        Some(Duration::from_secs(5)),
        broker,
        host_keys,
    ))
}

/// 组装指向回环对端的建连参数。
fn params(port: u16, auth: AuthPlan) -> SshConnectParams {
    SshConnectParams {
        host: HOST.to_owned(),
        port,
        username: USER.to_owned(),
        auth,
    }
}

/// 密码认证计划(正确密码)。
fn password_plan() -> AuthPlan {
    AuthPlan::Password {
        password: PASSWORD.to_owned(),
    }
}

/// 用被测传输器建连。
async fn connect(
    host_keys: &Arc<SqliteHostKeyStore>,
    peer: &Loopback,
    auth: AuthPlan,
) -> Result<RusshSession, SshError> {
    transport(Arc::clone(host_keys))
        .connect(&params(peer.port, auth))
        .await
}

/// 断言建连失败并取出错误(`RusshSession` 不实现 Debug,用不了 `expect_err`)。
async fn expect_connect_error(
    host_keys: &Arc<SqliteHostKeyStore>,
    peer: &Loopback,
    auth: AuthPlan,
    why: &str,
) -> SshError {
    match connect(host_keys, peer, auth).await {
        Ok(_) => panic!("{why}"),
        Err(err) => err,
    }
}

/// 给整条用例加总时限:传输层自身没有建连超时,对端无响应时不能让 CI 挂死。
async fn bounded<F: std::future::Future>(scenario: F) -> F::Output {
    tokio::time::timeout(STEP_TIMEOUT, scenario)
        .await
        .expect("用例超时:回环握手是毫秒级,卡住即回归")
}

/// 密码认证全链路:握手 → TOFU 落库 → exec 回显 → 优雅断开。
#[tokio::test]
async fn password_auth_connects_tofu_exec_and_disconnects() {
    bounded(async {
        let peer = Loopback::start(PASSWORD, &[], random_key(Algorithm::Ed25519)).await;
        let host_keys = in_memory_host_keys();
        let session = connect(&host_keys, &peer, password_plan())
            .await
            .expect("密码认证应成功");
        assert!(!session.is_closed(), "刚建好的会话不应标记为已断开");

        let recorded = host_keys
            .host_key(HOST, peer.port)
            .expect("指纹库可读")
            .map(|record| record.fingerprint);
        assert_eq!(
            recorded,
            Some(peer.fingerprint()),
            "首次确认后应落库对端出示的指纹"
        );

        let output = session
            .exec_once("uptime", STEP_TIMEOUT)
            .await
            .expect("命令执行应成功");
        assert_eq!(output, "echo:uptime", "exec 请求应到达对端并原样回显");
        session.disconnect().await.expect("优雅断开应成功");
    })
    .await;
}

/// 密码错误:失败形态必须是 AuthRejected(带服务端仍允许的方式),而不是断线或挂起。
#[tokio::test]
async fn wrong_password_is_rejected_as_auth_rejected() {
    bounded(async {
        let peer = Loopback::start(PASSWORD, &[], random_key(Algorithm::Ed25519)).await;
        let host_keys = in_memory_host_keys();
        let err = expect_connect_error(
            &host_keys,
            &peer,
            AuthPlan::Password {
                password: WRONG_SECRET.to_owned(),
            },
            "错误密码不应认证成功",
        )
        .await;
        let SshError::AuthRejected { remaining } = err else {
            panic!("应为 AuthRejected,实际:{err}");
        };
        // 对端照 RFC 4252 §8 带回「还能继续的方式」,并把刚失败的那一种从列表里去掉。
        assert!(
            !remaining.is_empty() && !remaining.iter().any(|method| method == "password"),
            "应带回不含已失败方式的剩余方式列表:{remaining:?}"
        );
    })
    .await;
}

/// 主机指纹变化必须阻断:同一地址换了主机密钥后重连,握手阶段即失败并带回新旧指纹。
#[tokio::test]
async fn hostkey_change_blocks_reconnect() {
    let original = random_key(Algorithm::Ed25519);
    let replacement = random_key(Algorithm::Ed25519);
    bounded(async {
        let peer = Loopback::start(PASSWORD, &[], original.clone()).await;
        let host_keys = in_memory_host_keys();
        connect(&host_keys, &peer, password_plan())
            .await
            .expect("首次连接应成功");

        peer.rotate_host_key(replacement.clone());
        let err =
            expect_connect_error(&host_keys, &peer, password_plan(), "指纹变化后不应连上").await;
        let SshError::HostkeyMismatch { recorded, current } = err else {
            panic!("应为主机指纹变化,实际:{err}");
        };
        assert_eq!(recorded, fingerprint(&original), "应带回库里记录的旧指纹");
        assert_eq!(current, fingerprint(&replacement), "应带回本次出示的新指纹");
    })
    .await;
}

/// 私钥认证:带口令的 OpenSSH 私钥文件 → 解析 → 签名认证通过;
/// 口令错误与非白名单公钥各有明确的失败形态。
#[tokio::test]
async fn private_key_with_passphrase_authenticates() {
    let user_key = random_key(Algorithm::Ed25519);
    let stranger_key = random_key(Algorithm::Ed25519);
    let dir = tempfile::tempdir().expect("临时目录");
    let (user_path, user_passphrase) =
        write_key_file(&user_key, KeyFile::OpenSshEncrypted, dir.path(), "id_user");
    let (stranger_path, stranger_passphrase) = write_key_file(
        &stranger_key,
        KeyFile::OpenSshEncrypted,
        dir.path(),
        "id_stranger",
    );
    bounded(async {
        let peer = Loopback::start(
            PASSWORD,
            std::slice::from_ref(&user_key),
            random_key(Algorithm::Ed25519),
        )
        .await;
        let host_keys = in_memory_host_keys();

        // 口令错误:握手照常完成,但私钥文件在解析阶段就被拒。
        let err = expect_connect_error(
            &host_keys,
            &peer,
            key_plan(user_path.clone(), Some(WRONG_SECRET.to_owned())),
            "口令错误不应认证成功",
        )
        .await;
        assert!(
            matches!(err, SshError::Key(_)),
            "应为私钥加载错误,实际:{err}"
        );

        let session = connect(&host_keys, &peer, key_plan(user_path, user_passphrase))
            .await
            .expect("私钥认证应成功");
        let output = session
            .exec_once("whoami", STEP_TIMEOUT)
            .await
            .expect("命令执行应成功");
        assert_eq!(output, "echo:whoami");

        // 非白名单公钥:对端在探测阶段就拒绝。
        let err = expect_connect_error(
            &host_keys,
            &peer,
            key_plan(stranger_path, stranger_passphrase),
            "非白名单公钥不应认证成功",
        )
        .await;
        assert!(
            matches!(err, SshError::AuthRejected { .. }),
            "应为 AuthRejected,实际:{err}"
        );
    })
    .await;
}

/// RSA 路径(老服务器的 ssh-rsa 兼容):RSA 主机密钥 + PKCS#8 私钥文件,签名走 rsa-sha2-512。
#[tokio::test]
async fn rsa_private_key_authenticates() {
    // 4096 位 RSA 的生成是秒级,同一把密钥兼作对端主机密钥与用户私钥。
    let key = random_key(Algorithm::Rsa {
        hash: Some(HashAlg::Sha512),
    });
    let dir = tempfile::tempdir().expect("临时目录");
    let (path, passphrase) = write_key_file(&key, KeyFile::Pkcs8, dir.path(), "id_rsa_test");
    bounded(async {
        let peer = Loopback::start(PASSWORD, std::slice::from_ref(&key), key.clone()).await;
        let session = connect(&in_memory_host_keys(), &peer, key_plan(path, passphrase))
            .await
            .expect("RSA 私钥认证应成功");
        let output = session
            .exec_once("uname -m", STEP_TIMEOUT)
            .await
            .expect("命令执行应成功");
        assert_eq!(output, "echo:uname -m");
    })
    .await;
}
