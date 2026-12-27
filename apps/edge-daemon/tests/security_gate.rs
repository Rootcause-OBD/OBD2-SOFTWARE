//! Security-policy gate (`packages/schemas/security_policy.json`), end to end
//! through the real WebSocket server and the virtual vehicles: what a Pro,
//! Workshop and key-programming session may send, the bypass attempts a client
//! could try (protocol labels, raw payloads, other modules, SILENT sessions),
//! and the app-facing error states.

use std::{sync::Arc, time::Duration};

use ed25519_dalek::SigningKey;
use edge_daemon::{
    auth::{cloud_keys::KeyRing, jws, unix_now},
    immo::{SANDBOX_DEVICE_ID, SANDBOX_ECU_RX, SANDBOX_ECU_TX, SANDBOX_KEY, SANDBOX_VIN},
    protocol,
    safety::audit::{MemoryAudit, Outcome},
    server::{
        pairing::PairingStore,
        ws::{Server, ServerConfig},
    },
};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::net::TcpStream;
use tokio_tungstenite::{
    connect_async,
    tungstenite::{client::IntoClientRequest, http::HeaderValue, Message},
    MaybeTlsStream, WebSocketStream,
};

type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;

const APP: &str = "http://localhost:3000";

struct Daemon {
    port: u16,
    cloud: SigningKey,
    audit: Arc<MemoryAudit>,
    _task: tokio::task::JoinHandle<()>,
}

async fn start() -> Daemon {
    let cloud = SigningKey::from_bytes(&[11; 32]);
    let keys =
        KeyRing::from_raw([("cloud-test".to_owned(), cloud.verifying_key().to_bytes())]).unwrap();
    let audit = Arc::new(MemoryAudit::default());
    let mut cfg = ServerConfig::new(keys, Arc::new(PairingStore::in_memory()), audit.clone());
    cfg.port = 0;
    let server = Server::bind(cfg).await.unwrap();
    Daemon {
        port: server.port(),
        cloud,
        audit,
        _task: tokio::spawn(server.run()),
    }
}

impl Daemon {
    /// A browser session for `user` (cloud pairing token, real Origin check).
    async fn browser(&self, user: &str) -> Ws {
        let mut req = format!("ws://127.0.0.1:{}/", self.port)
            .into_client_request()
            .unwrap();
        req.headers_mut().insert(
            "host",
            HeaderValue::from_str(&format!("127.0.0.1:{}", self.port)).unwrap(),
        );
        req.headers_mut()
            .insert("origin", HeaderValue::from_static(APP));
        let (mut ws, _) = connect_async(req).await.unwrap();
        let now = unix_now();
        let pairing = jws::sign(
            &json!({"aud": "edge-ws", "user_id": user, "tenant_id": "t-1", "origin": APP,
                    "iat": now, "exp": now + 240}),
            "cloud-test",
            &self.cloud,
        );
        send(
            &mut ws,
            &json!({"type": "HelloRequest", "request_id": "h1", "client_token": pairing,
                    "client_version": "0.1.0", "protocol_version": protocol::PROTOCOL_VERSION,
                    "policy_version": protocol::policy_version()}),
        )
        .await;
        let resp = next(&mut ws).await.unwrap();
        assert_eq!(resp["type"], "HelloResponse", "{resp}");
        ws
    }

    fn lease(&self, user: &str, tier: &str, features: &[&str]) -> String {
        let now = unix_now();
        jws::sign(
            &json!({"aud": "edge-daemon", "tenant_id": "t-1", "sub": user, "user_id": user,
                    "tier": tier, "features": features, "nbf": now - 60, "exp": now + 3_600}),
            "cloud-test",
            &self.cloud,
        )
    }

    fn immo_claims(&self, user: &str, jti: &str) -> Value {
        let now = unix_now();
        json!({"aud": "edge-daemon", "lease_kind": "immo_lease", "tenant_id": "t-1", "user_id": user,
               "sub": user, "session_id": "immo-1", "jti": jti, "vin": SANDBOX_VIN,
               "device_id": SANDBOX_DEVICE_ID, "device_tier": "dongle", "oem": "SANDBOX",
               "operation": "add_key_onboard", "aasra_verified": true, "features": ["IMMO_PROGRAM"],
               "owner_authorisation_id": "auth-1", "ecu_tx": SANDBOX_ECU_TX, "ecu_rx": SANDBOX_ECU_RX,
               "nbf": now - 10, "exp": now + 600})
    }

    fn sign(&self, claims: &Value) -> String {
        jws::sign(claims, "cloud-test", &self.cloud)
    }
}

async fn send(ws: &mut Ws, v: &Value) {
    ws.send(Message::text(v.to_string())).await.unwrap();
}

async fn next(ws: &mut Ws) -> Option<Value> {
    loop {
        match tokio::time::timeout(Duration::from_secs(5), ws.next())
            .await
            .expect("server answered in time")
        {
            Some(Ok(Message::Text(t))) => {
                protocol::parse_message(t.as_str()).expect("daemon sends schema-valid messages");
                return Some(serde_json::from_str(t.as_str()).unwrap());
            }
            Some(Ok(Message::Close(_))) | None | Some(Err(_)) => return None,
            Some(Ok(_)) => continue,
        }
    }
}

async fn reply(ws: &mut Ws, request_id: &str) -> Value {
    loop {
        let msg = next(ws).await.expect("connection open");
        if msg["request_id"] == request_id {
            return msg;
        }
    }
}

async fn install(ws: &mut Ws, id: &str, kind: &str, token: &str) -> Value {
    send(
        ws,
        &json!({"type": "LeaseInstallRequest", "request_id": id, "kind": kind, "lease_token": token}),
    )
    .await;
    reply(ws, id).await
}

async fn connect(ws: &mut Ws, id: &str, adapter: &str, mode: &str) -> Value {
    send(
        ws,
        &json!({"type": "ConnectRequest", "request_id": id, "adapter_id": adapter, "protocol": "AUTO",
                "baud_rate": null, "safety_mode": mode}),
    )
    .await;
    let r = reply(ws, id).await;
    if r["state"] == "CONNECTED" {
        // Let the PID poll feed the interlock fresh speed, RPM and battery readings.
        tokio::time::sleep(Duration::from_millis(1_300)).await;
    }
    r
}

fn diag(id: &str, tx: u32, rx: u32, protocol: &str, payload: &str, token: Option<&str>) -> Value {
    let service_id = u8::from_str_radix(&payload[..2], 16).unwrap();
    json!({"type": "DiagCommandRequest", "request_id": id, "tx_id": tx, "rx_id": rx,
           "protocol": protocol, "service_id": service_id, "payload_hex": payload,
           "safety_token": token})
}

async fn confirm(ws: &mut Ws, id: &str, tx: u32, rx: u32, protocol: &str, payload: &str) -> Value {
    let service_id = u8::from_str_radix(&payload[..2], 16).unwrap();
    send(
        ws,
        &json!({"type": "SafetyConfirmRequest", "request_id": id, "tx_id": tx, "rx_id": rx,
                "protocol": protocol, "service_id": service_id, "payload_hex": payload,
                "user_ack_text": "Technician held to confirm"}),
    )
    .await;
    reply(ws, id).await
}

/// Ask for a token the way the app does, then send with it.
async fn gated(ws: &mut Ws, id: &str, tx: u32, rx: u32, payload: &str) -> Value {
    let grant = confirm(ws, &format!("{id}-t"), tx, rx, "UDS", payload).await;
    assert_eq!(grant["type"], "SafetyConfirmResponse", "{id}: {grant}");
    send(
        ws,
        &diag(id, tx, rx, "UDS", payload, grant["safety_token"].as_str()),
    )
    .await;
    reply(ws, id).await
}

#[track_caller]
fn blocked(resp: &Value, code: &str, class: &str) {
    assert_eq!(resp["type"], "ErrorResponse", "{resp}");
    assert_eq!(resp["code"], code, "{resp}");
    let d = &resp["detail_json"];
    assert_eq!(d["blocked_by"], "security_policy", "{resp}");
    assert_eq!(d["security_class"], class, "{resp}");
    assert!(
        d["hint"].as_str().is_some_and(|h| !h.is_empty()),
        "a specific hint for the app: {resp}"
    );
}

fn needs(resp: &Value) -> Vec<String> {
    resp["detail_json"]["needs"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default()
}

/// Pro (UDS_ACTIVE, hold-to-confirm) on a real-shaped vehicle: SecurityAccess,
/// flashing, memory access and unknown services never reach it, whatever the
/// protocol label; reads and the standard service path still work.
#[tokio::test]
async fn pro_cannot_send_security_access_flash_or_memory_requests() {
    let d = start().await;
    let mut ws = d.browser("u-pro").await;
    let lease = d.lease("u-pro", "PRO", &["UDS_ACTIVE"]);
    assert_eq!(
        install(&mut ws, "l", "DIAGNOSTIC", &lease).await["lease_tier"],
        "PRO"
    );
    assert_eq!(
        connect(&mut ws, "c", "virtual-generic-uds", "ACTIVE_CONFIRMED").await["state"],
        "CONNECTED"
    );
    let (pcm, resp) = (0x7E0, 0x7E8);

    // The hold-to-confirm step itself is refused, with a clear reason.
    for (i, label) in ["UDS", "OBD", "KWP2000"].iter().enumerate() {
        let r = confirm(&mut ws, &format!("sa{i}"), pcm, resp, label, "2701").await;
        blocked(&r, "LEASE_REQUIRED", "IMMO");
        assert!(
            needs(&r).contains(&"WORKSHOP_OR_FLEET_PLAN".to_owned()),
            "{r}"
        );
        // A forged token on the raw request gets the same answer, before the token is looked at.
        send(
            &mut ws,
            &diag(
                &format!("sd{i}"),
                pcm,
                resp,
                label,
                "2701",
                Some("st_00000000000000000000000000000000"),
            ),
        )
        .await;
        blocked(
            &reply(&mut ws, &format!("sd{i}")).await,
            "LEASE_REQUIRED",
            "IMMO",
        );
    }
    // Functional broadcast and an unlisted module are treated as possible immobilizers.
    for (i, tx) in [0x7DF_u32, 0x7A5].iter().enumerate() {
        let r = confirm(&mut ws, &format!("fb{i}"), *tx, resp, "UDS", "2701").await;
        blocked(&r, "LEASE_REQUIRED", "IMMO");
    }
    // Flashing, memory access and pyrotechnic routines: never, on any plan.
    for (i, (label, payload)) in [
        ("UDS", "3400440000000000"),
        ("OBD", "3601AA"),
        ("UDS", "3D1400000001"),
        ("UDS", "1002"),
        ("UDS", "3101FF00"),
        ("UDS", "3101E200"),
        ("UDS", "8400"),
    ]
    .iter()
    .enumerate()
    {
        let r = confirm(&mut ws, &format!("fl{i}"), pcm, resp, label, payload).await;
        blocked(&r, "SAFETY_BLOCKED", "DENIED");
    }
    // Ungated memory reads and unknown services are refused without any token.
    for (i, (payload, class)) in [
        ("2314000010", "DENIED"),
        ("3500440000", "DENIED"),
        ("2C02F20014", "DENIED"),
        ("BA01", "UNCLASSIFIED"),
        ("3A01", "UNCLASSIFIED"),
    ]
    .iter()
    .enumerate()
    {
        send(
            &mut ws,
            &diag(&format!("m{i}"), pcm, resp, "UDS", payload, None),
        )
        .await;
        blocked(
            &reply(&mut ws, &format!("m{i}")).await,
            "SAFETY_BLOCKED",
            class,
        );
    }
    // A VIN write needs a key-programming session on any module.
    let r = confirm(&mut ws, "vin", 0x760, 0x768, "UDS", "2EF19041").await;
    blocked(&r, "LEASE_REQUIRED", "IMMO");

    // Reads and a standard gated request still work.
    send(&mut ws, &diag("r1", pcm, resp, "OBD", "0902", None)).await;
    assert_eq!(reply(&mut ws, "r1").await["positive"], true);
    send(&mut ws, &diag("e1", pcm, resp, "UDS", "1003", None)).await;
    assert_eq!(reply(&mut ws, "e1").await["positive"], true);
    let routine = gated(&mut ws, "rt", pcm, resp, "31010401").await;
    assert_eq!(routine["positive"], true, "{routine}");

    // Every refusal is on the audit log with its class.
    let entries = d.audit.entries();
    assert!(entries.iter().any(|e| e.outcome == Outcome::TokenRefused
        && e.detail.starts_with("[IMMO]")
        && e.user.as_deref() == Some("u-pro")));
    assert!(entries
        .iter()
        .any(|e| e.outcome == Outcome::Refused && e.detail.starts_with("[DENIED]")));
    assert!(entries
        .iter()
        .any(|e| e.outcome == Outcome::Refused && e.detail.starts_with("[UNCLASSIFIED]")));
}

/// SILENT sessions (Community and up) cannot read memory or send unknown services either.
#[tokio::test]
async fn silent_sessions_cannot_read_memory_or_send_unknown_services() {
    let d = start().await;
    let mut ws = d.browser("u-free").await;
    assert_eq!(
        connect(&mut ws, "c", "virtual-generic-uds", "SILENT").await["state"],
        "CONNECTED"
    );
    send(&mut ws, &diag("m", 0x7E0, 0x7E8, "UDS", "2314000010", None)).await;
    blocked(&reply(&mut ws, "m").await, "SAFETY_BLOCKED", "DENIED");
    send(&mut ws, &diag("u", 0x7E0, 0x7E8, "OBD", "BF00", None)).await;
    blocked(&reply(&mut ws, "u").await, "SAFETY_BLOCKED", "UNCLASSIFIED");
    send(&mut ws, &diag("v", 0x7E0, 0x7E8, "OBD", "0902", None)).await;
    assert_eq!(reply(&mut ws, "v").await["positive"], true);
}

/// Workshop: SecurityAccess on a chassis module is PROGRAMMING and allowed
/// with hold-to-confirm; on the engine ECU it still needs a key-programming session.
#[tokio::test]
async fn workshop_programming_reaches_chassis_modules_only() {
    let d = start().await;
    let mut ws = d.browser("u-shop").await;
    let lease = d.lease("u-shop", "WORKSHOP", &["UDS_ACTIVE", "CAN_RE_PRO", "J2534"]);
    install(&mut ws, "l", "DIAGNOSTIC", &lease).await;
    assert_eq!(
        connect(&mut ws, "c", "virtual-ford-falcon-ba", "ACTIVE_CONFIRMED").await["state"],
        "CONNECTED"
    );
    let abs = confirm(&mut ws, "abs", 0x760, 0x768, "UDS", "2701").await;
    assert_eq!(abs["type"], "SafetyConfirmResponse", "{abs}");
    let pcm = confirm(&mut ws, "pcm", 0x7E0, 0x7E8, "UDS", "2701").await;
    blocked(&pcm, "LEASE_REQUIRED", "IMMO");
    assert_eq!(needs(&pcm), vec!["IMMO_LEASE"]);
    let ic = confirm(&mut ws, "ic", 0x720, 0x728, "UDS", "2701").await;
    blocked(&ic, "LEASE_REQUIRED", "IMMO");
    // The Ford BCM: routines and writes there touch key data.
    let bcm = confirm(&mut ws, "bcm", 0x726, 0x72E, "UDS", "31010201").await;
    blocked(&bcm, "LEASE_REQUIRED", "IMMO");
    // Flashing a chassis module is a Workshop operation (tier B preconditions apply).
    let flash = confirm(&mut ws, "fl", 0x760, 0x768, "UDS", "3400440000").await;
    assert_ne!(
        flash["detail_json"]["blocked_by"], "security_policy",
        "{flash}"
    );
}

/// The sandbox key-learn (SBXTESTVAN0000001): allowed only with a bound immo
/// lease, only on the lease's module, and never again after an abort.
#[tokio::test]
async fn sandbox_key_learn_needs_a_bound_immo_lease() {
    let d = start().await;

    // Workshop without a key-programming session.
    let mut other = d.browser("u-other").await;
    install(
        &mut other,
        "l",
        "DIAGNOSTIC",
        &d.lease("u-other", "WORKSHOP", &["UDS_ACTIVE"]),
    )
    .await;
    assert_eq!(
        connect(&mut other, "c", "virtual-sandbox-immo", "ACTIVE_CONFIRMED").await["state"],
        "CONNECTED"
    );
    let r = confirm(
        &mut other,
        "s",
        SANDBOX_ECU_TX,
        SANDBOX_ECU_RX,
        "UDS",
        "2701",
    )
    .await;
    blocked(&r, "LEASE_REQUIRED", "IMMO");
    assert_eq!(needs(&r), vec!["IMMO_LEASE"]);
    send(
        &mut other,
        &json!({"type": "DisconnectRequest", "request_id": "x", "adapter_id": "virtual-sandbox-immo"}),
    )
    .await;
    reply(&mut other, "x").await;

    // Immobilizer leases without the cloud's checks are refused at install.
    let mut tech = d.browser("u-tech").await;
    install(
        &mut tech,
        "l",
        "DIAGNOSTIC",
        &d.lease("u-tech", "WORKSHOP", &["UDS_ACTIVE"]),
    )
    .await;
    for (claim, value) in [
        ("owner_authorisation_id", json!("")),
        ("features", json!([])),
        ("aasra_verified", json!(false)),
        ("ecu_tx", json!(null)),
    ] {
        let mut c = d.immo_claims("u-tech", "j-bad");
        c[claim] = value;
        let r = install(&mut tech, "bad", "IMMO", &d.sign(&c)).await;
        assert_eq!(r["code"], "TOKEN_INVALID", "{claim}: {r}");
    }
    // Another technician's lease is refused too.
    let r = install(
        &mut tech,
        "theirs",
        "IMMO",
        &d.sign(&d.immo_claims("u-other", "j-o")),
    )
    .await;
    assert_eq!(r["code"], "TOKEN_INVALID", "{r}");

    let st = install(
        &mut tech,
        "i",
        "IMMO",
        &d.sign(&d.immo_claims("u-tech", "j-1")),
    )
    .await;
    assert!(st["immo_expires_at"].as_str().is_some(), "{st}");
    assert_eq!(
        connect(&mut tech, "c", "virtual-sandbox-immo", "ACTIVE_CONFIRMED").await["state"],
        "CONNECTED"
    );
    let (tx, rx) = (SANDBOX_ECU_TX, SANDBOX_ECU_RX);
    send(&mut tech, &diag("e", tx, rx, "UDS", "1003", None)).await;
    assert_eq!(reply(&mut tech, "e").await["positive"], true);
    // The lease covers its own module only, even the same car's engine ECU.
    let engine = confirm(&mut tech, "eng", 0x7E0, 0x7E8, "UDS", "2701").await;
    blocked(&engine, "SAFETY_BLOCKED", "IMMO");
    assert_eq!(needs(&engine), vec!["LEASE_MODULE"]);
    // Flashing is never allowed, even under the lease.
    let flash = confirm(&mut tech, "fl", tx, rx, "UDS", "3400440000").await;
    blocked(&flash, "SAFETY_BLOCKED", "DENIED");

    let seed = gated(&mut tech, "seed", tx, rx, "2701").await;
    assert_eq!(seed["positive"], true, "{seed}");
    let key: String = SANDBOX_KEY.iter().map(|b| format!("{b:02X}")).collect();
    let unlock = gated(&mut tech, "key", tx, rx, &format!("2702{key}")).await;
    assert_eq!(unlock["positive"], true, "{unlock}");

    // Ending the vehicle session aborts the lease: no silent resume.
    send(
        &mut tech,
        &json!({"type": "DisconnectRequest", "request_id": "x", "adapter_id": "virtual-sandbox-immo"}),
    )
    .await;
    reply(&mut tech, "x").await;
    let again = connect(&mut tech, "c2", "virtual-sandbox-immo", "ACTIVE_CONFIRMED").await;
    assert_eq!(again["type"], "ErrorResponse", "{again}");
    assert!(
        again["message"]
            .as_str()
            .unwrap()
            .contains("no silent resume"),
        "{again}"
    );
    let audit = d.audit.entries();
    assert!(audit.iter().any(|e| e.service == "immo begin"
        && e.detail.contains("owner authorisation auth-1")
        && e.user.as_deref() == Some("u-tech")));
    assert!(audit.iter().any(|e| e.service == "immo abort"));
}

/// A Pro technician holding an immobilizer lease (the cloud never issues one,
/// but the daemon does not rely on that) still cannot use it.
#[tokio::test]
async fn an_immo_lease_does_not_lift_a_pro_plan() {
    let d = start().await;
    let mut ws = d.browser("u-pro").await;
    install(
        &mut ws,
        "l",
        "DIAGNOSTIC",
        &d.lease("u-pro", "PRO", &["UDS_ACTIVE"]),
    )
    .await;
    install(
        &mut ws,
        "i",
        "IMMO",
        &d.sign(&d.immo_claims("u-pro", "j-pro")),
    )
    .await;
    assert_eq!(
        connect(&mut ws, "c", "virtual-sandbox-immo", "ACTIVE_CONFIRMED").await["state"],
        "CONNECTED"
    );
    let r = confirm(&mut ws, "s", SANDBOX_ECU_TX, SANDBOX_ECU_RX, "UDS", "2701").await;
    blocked(&r, "LEASE_REQUIRED", "IMMO");
    assert!(
        needs(&r).contains(&"WORKSHOP_OR_FLEET_PLAN".to_owned()),
        "{r}"
    );
}

/// There is no raw CAN transmit message on the socket: the app can only ask
/// for diagnostic requests, and those all go through the interlock.
#[test]
fn the_socket_has_no_raw_transmit_message() {
    let schema: Value = serde_json::from_str(protocol::EDGE_WS_SCHEMA_JSON).unwrap();
    let text = schema.to_string().to_lowercase();
    for word in [
        "transmit",
        "passthru",
        "sendframe",
        "rawframe",
        "can_send",
        "inject",
    ] {
        assert!(!text.contains(word), "edge_ws.schema.json mentions {word}");
    }
}
