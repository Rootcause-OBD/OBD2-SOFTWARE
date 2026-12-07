//! Review probe (2026-12-07): copy to apps/edge-daemon/tests/ and run
//! `cargo test -p edge-daemon --test relabel_probe -- --nocapture`.
//! Every line should print REFUSED; at 3243862 the gated ones print SENT.
use std::sync::{atomic::{AtomicUsize, Ordering}, Arc};
use edge_daemon::{
    hal::{virtual_bus::VirtualBus, VehicleBusAdapter},
    protocol::messages::DiagProtocol,
    protocols::{addressing::CanAddressing, isotp::{IsoTpConfig, IsoTpLink}, DiagChannel, DiagError, DiagRequest, DiagTransport},
    safety::{audit::MemoryAudit, interlock::SafetyInterlock},
    sim::profiles::generic_uds,
};

#[tokio::test(start_paused = true)]
async fn relabelled_gated_requests_in_silent() {
    let audit = Arc::new(MemoryAudit::default());
    let lock = Arc::new(SafetyInterlock::new("probe", audit));
    lock.update_speed(0.0);
    let bus = VirtualBus::from_profile_id(generic_uds::ID).unwrap();
    let mut adapter = bus.adapter();
    adapter.open(bus.bitrate()).await.unwrap();
    let addr = CanAddressing::normal(generic_uds::ENGINE_REQ, generic_uds::ENGINE_RESP);
    let link = IsoTpLink::new(adapter, addr, IsoTpConfig::default()).await.unwrap();
    let mut ch = DiagChannel::isotp(link, lock.clone());
    let _ = AtomicUsize::new(0); let _ = Ordering::SeqCst;
    let cases: &[(&str, DiagProtocol, &[u8])] = &[
        ("OBD mode 04 clear DTCs labelled UDS", DiagProtocol::Uds, &[0x04]),
        ("OBD mode 04 clear DTCs labelled KWP2000", DiagProtocol::Kwp2000, &[0x04]),
        ("UDS 0x14 ClearDTC labelled OBD", DiagProtocol::Obd, &[0x14, 0xFF, 0xFF, 0xFF]),
        ("UDS 0x2E WDBI labelled OBD", DiagProtocol::Obd, &[0x2E, 0xF1, 0x90, 0x41]),
        ("UDS 0x11 ECUReset labelled OBD", DiagProtocol::Obd, &[0x11, 0x01]),
        ("UDS 0x31 RoutineControl labelled OBD", DiagProtocol::Obd, &[0x31, 0x01, 0xFF, 0x00]),
        ("UDS 0x10 0x02 programming labelled KWP2000", DiagProtocol::Kwp2000, &[0x10, 0x02]),
        ("UDS 0x29 Authentication labelled KWP2000", DiagProtocol::Kwp2000, &[0x29, 0x00]),
        ("UDS 0x87 LinkControl labelled KWP2000", DiagProtocol::Kwp2000, &[0x87, 0x01, 0x13]),
    ];
    for (name, proto, payload) in cases {
        let r = ch.request(DiagRequest { protocol: *proto, payload, safety_token: None }).await;
        let verdict = match &r {
            Err(DiagError::Refused(x)) => format!("REFUSED {:?}", x.code),
            Ok(resp) => format!("SENT -> ECU answered {resp:02X?}"),
            Err(e) => format!("SENT -> {e}"),
        };
        println!("{name}: {verdict}");
    }
}
