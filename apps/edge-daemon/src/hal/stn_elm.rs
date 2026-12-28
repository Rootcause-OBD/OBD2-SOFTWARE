//! STN11xx/STN21xx and ELM327 adapters over serial (Task 1.1).
//!
//! Setup: `ATZ`, `ATE0` (echo off), `ATL0`, `ATS1` (spaces), `ATH1` (headers),
//! `STI` to tell an STN chip (answers its name) from a plain ELM (`?`), then
//! `ATSPn`. CAN protocols on an STN chip add `ATCAF0`, so the chip sends and
//! shows raw frames including the ISO-TP PCI byte; the ISO-TP layer (Task 1.2)
//! does the rest. A plain ELM327 gets OBD text (`0100`), and raw frames only for
//! requests longer than one frame.
//!
//! - CAN: implements [`VehicleBusAdapter`]. Each sent frame is a command; the
//!   frames the chip prints before its `>` prompt are queued for `recv_frame`.
//!   An ELM only listens while a command runs, so nothing arrives between commands.
//! - K-line (ISO 9141-2, ISO 14230) and J1850: message-level
//!   [`StnElmAdapter::request_message`]. With headers on, the chip shows the
//!   header and checksum (K-line) or CRC (J1850) bytes, which are verified here.
//! - J1850 is read-only (OBD read modes only).
//! - MS-CAN switching needs STN `STP` protocol numbers, which the build plan
//!   requires verifying against the STN command reference first; until then it
//!   returns `Unsupported`.

use std::{collections::VecDeque, time::Duration};

use async_trait::async_trait;
use tokio::time::Instant;

use super::{
    parse_hex, passes, serial::SerialLink, to_hex, CanFilter, CanFrame, HalError, Result,
    VehicleBusAdapter,
};

/// Long enough for `ATZ` and for a K-line bus init (~3 s for 5-baud).
const COMMAND_TIMEOUT: Duration = Duration::from_secs(5);

/// One protocol's turn in the automatic search.
const PROBE_TIMEOUT: Duration = Duration::from_secs(8);

/// The whole automatic search, reset included. The app waits 90 s for it.
const SEARCH_BUDGET: Duration = Duration::from_secs(75);

/// Protocols the chip can be set to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StnProtocol {
    Auto,
    J1850Pwm,
    J1850Vpw,
    Iso9141,
    Kwp5Baud,
    KwpFast,
    Can11_500,
    Can29_500,
    Can11_250,
    Can29_250,
    MsCan125,
}

impl StnProtocol {
    /// `ATSP` digit.
    fn atsp(self) -> Result<char> {
        Ok(match self {
            Self::Auto => '0',
            Self::J1850Pwm => '1',
            Self::J1850Vpw => '2',
            Self::Iso9141 => '3',
            Self::Kwp5Baud => '4',
            Self::KwpFast => '5',
            Self::Can11_500 => '6',
            Self::Can29_500 => '7',
            Self::Can11_250 => '8',
            Self::Can29_250 => '9',
            // STN11xx/STN22xx MS-CAN uses STP 53 (ISO 15765, 11-bit, 125 kbps);
            // plain ELM327 chips cannot switch to MS-CAN without hardware pins.
            Self::MsCan125 => {
                return Err(HalError::Unsupported(
                    "MS-CAN requires an STN chip (STP 53); plain ELM327 ATSP is unsupported".into(),
                ))
            }
        })
    }

    /// STN-specific `STP` protocol selector when `ATSP` does not cover the bus.
    pub fn stp_command(self) -> Option<&'static str> {
        match self {
            Self::MsCan125 => Some("STP 53"),
            _ => None,
        }
    }

    /// Bit rate and whether ids are 29-bit, for the CAN protocols.
    pub fn can_bitrate(self) -> Option<(u32, bool)> {
        match self {
            Self::Can11_500 => Some((500_000, false)),
            Self::Can29_500 => Some((500_000, true)),
            Self::Can11_250 => Some((250_000, false)),
            Self::Can29_250 => Some((250_000, true)),
            Self::MsCan125 => Some((125_000, false)),
            _ => None,
        }
    }

    fn is_kline(self) -> bool {
        matches!(self, Self::Iso9141 | Self::Kwp5Baud | Self::KwpFast)
    }

    fn is_j1850(self) -> bool {
        matches!(self, Self::J1850Pwm | Self::J1850Vpw)
    }

    fn from_atsp_digit(digit: char) -> Option<Self> {
        Some(match digit {
            '1' => Self::J1850Pwm,
            '2' => Self::J1850Vpw,
            '3' => Self::Iso9141,
            '4' => Self::Kwp5Baud,
            '5' => Self::KwpFast,
            '6' => Self::Can11_500,
            '7' => Self::Can29_500,
            '8' => Self::Can11_250,
            '9' => Self::Can29_250,
            _ => return None,
        })
    }
}

/// What `ATZ` and `STI` reported.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DeviceInfo {
    /// e.g. "ELM327 v1.4b" (STN chips report an ELM-compatible string).
    pub elm_version: String,
    /// e.g. "STN2120 v5.6.19"; `None` for a plain ELM327 or clone.
    pub stn: Option<String>,
}

/// One K-line or J1850 message as the chip printed it, checksum verified and removed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StnMessage {
    pub header: Vec<u8>,
    pub data: Vec<u8>,
}

/// Lines that report a failure rather than data.
const ERROR_LINES: [&str; 11] = [
    "CAN ERROR",
    "BUS ERROR",
    "BUS BUSY",
    "UNABLE TO CONNECT",
    "STOPPED",
    "BUFFER FULL",
    "FB ERROR",
    "DATA ERROR",
    "<RX ERROR",
    "LV RESET",
    "ACT ALERT",
];

/// OBD modes that only read; the only J1850 requests allowed.
const J1850_READ_MODES: [u8; 8] = [0x01, 0x02, 0x03, 0x05, 0x06, 0x07, 0x09, 0x0A];

/// SAE J1850 CRC-8 (polynomial 0x1D, init 0xFF, inverted).
pub fn j1850_crc(bytes: &[u8]) -> u8 {
    let mut crc = 0xFFu8;
    for &b in bytes {
        crc ^= b;
        for _ in 0..8 {
            crc = if crc & 0x80 != 0 {
                (crc << 1) ^ 0x1D
            } else {
                crc << 1
            };
        }
    }
    !crc
}

/// Wraps an OBD payload as a single-frame ISO-TP CAN reply on `id` (usually 0x7E8).
fn wrap_obd_sf(id: u32, payload: &[u8]) -> Option<CanFrame> {
    if payload.is_empty() || payload.len() > 7 {
        return None;
    }
    let mut data = vec![payload.len() as u8];
    data.extend_from_slice(payload);
    CanFrame::new(id, false, &data).ok()
}

/// Same as [`wrap_obd_sf`], plus ISO-TP First/Consecutive frames when the OBD
/// payload is longer than 7 bytes (Mode 09 VIN, CALID, long DTC lists).
fn wrap_obd_isotp(id: u32, payload: &[u8]) -> Vec<CanFrame> {
    if payload.is_empty() {
        return Vec::new();
    }
    if payload.len() <= 7 {
        return wrap_obd_sf(id, payload).into_iter().collect();
    }
    let len = payload.len().min(0xFFF);
    let mut frames = Vec::new();
    let mut first = vec![0x10 | (len >> 8) as u8, (len & 0xFF) as u8];
    first.extend_from_slice(&payload[..6]);
    if let Ok(f) = CanFrame::new(id, false, &first) {
        frames.push(f);
    }
    let mut offset = 6;
    let mut sn = 1u8;
    while offset < len {
        let end = (offset + 7).min(len);
        let mut cf = vec![0x20 | (sn & 0x0F)];
        cf.extend_from_slice(&payload[offset..end]);
        if let Ok(f) = CanFrame::new(id, false, &cf) {
            frames.push(f);
        }
        offset = end;
        sn = sn.wrapping_add(1);
    }
    frames
}

/// How many leading bytes a later J1850/K-line frame repeats from `sofar`.
fn legacy_repeat_prefix(next: &[u8], sofar: &[u8]) -> usize {
    if next.first() != sofar.first() {
        return 0;
    }
    // Mode 09: `49 <infotype> <record#>` on every line after the first.
    if next.first() == Some(&0x49)
        && next.len() >= 3
        && sofar.len() >= 2
        && next[1] == sofar[1]
        && (1..=0x0F).contains(&next[2])
    {
        return 3;
    }
    1
}

/// Joins multi-line J1850/K-line OBD replies (same header) into one payload
/// per module, dropping the repeated SID / Mode 09 record prefix.
fn join_legacy_obd(msgs: &[StnMessage]) -> Vec<Vec<u8>> {
    let mut groups: Vec<(Vec<u8>, Vec<u8>)> = Vec::new();
    for msg in msgs {
        let Some(&sid) = msg.data.first() else {
            continue;
        };
        if sid & 0x40 == 0 {
            continue;
        }
        if let Some((_, joined)) = groups.iter_mut().find(|(h, _)| *h == msg.header) {
            let skip = legacy_repeat_prefix(&msg.data, joined).min(msg.data.len());
            joined.extend_from_slice(&msg.data[skip..]);
        } else {
            groups.push((msg.header.clone(), msg.data.clone()));
        }
    }
    groups.into_iter().map(|(_, d)| d).collect()
}

/// Turns one ELM reply line into an ISO-TP frame. CAN replies (headers on)
/// keep their own id; J1850 and K-line replies are reported on 0x7E8.
fn obd_reply_to_can(line: &str, can: bool, extended: bool) -> Option<CanFrame> {
    if line.is_empty()
        || line == "NO DATA"
        || line == "?"
        || ERROR_LINES.iter().any(|e| line.starts_with(e))
        || line.starts_with("BUS INIT")
    {
        return None;
    }
    if can {
        // With headers on, the ISO-TP byte is shown and long replies arrive
        // whole: the chip sends the Flow Control for a First Frame itself.
        return parse_can_line(line, extended).ok();
    }
    if let Ok(msg) = parse_j1850_line(line) {
        if msg.data.first().is_some_and(|b| *b & 0x40 != 0) {
            return wrap_obd_sf(0x7E8, &msg.data);
        }
    }
    // A line that fails its checksum is noise, not data: drop it.
    let msg = parse_kline_line(line).ok()?;
    if msg.data.first().is_some_and(|b| *b & 0x40 != 0) {
        return wrap_obd_sf(0x7E8, &msg.data);
    }
    None
}

/// Parses a raw CAN line (`ATH1`, `ATCAF0`), e.g. `7E8 03 41 0D 00` or `18 DA F1 10 03 41 0D 00`.
pub fn parse_can_line(line: &str, extended: bool) -> Result<CanFrame> {
    let compact: String = line.split_whitespace().collect();
    let id_len = if extended { 8 } else { 3 };
    let bad = || HalError::Protocol(format!("bad CAN line {line:?}"));
    let id = compact
        .get(..id_len)
        .and_then(|s| u32::from_str_radix(s, 16).ok())
        .ok_or_else(bad)?;
    let data = parse_hex(compact.get(id_len..).ok_or_else(bad)?)?;
    CanFrame::new(id, extended, &data)
}

/// Parses a K-line message line with header and checksum, e.g. `83 F1 12 C1 EF 8F C5`.
pub fn parse_kline_line(line: &str) -> Result<StnMessage> {
    let bytes = parse_hex(line)?;
    if bytes.len() < 4 {
        return Err(HalError::Protocol(format!("short K-line message {line:?}")));
    }
    let (body, cs) = bytes.split_at(bytes.len() - 1);
    let sum = body.iter().fold(0u8, |a, b| a.wrapping_add(*b));
    if sum != cs[0] {
        return Err(HalError::Protocol(format!(
            "K-line checksum {:02X} != {sum:02X} in {line:?}",
            cs[0]
        )));
    }
    // ISO 14230 with a length byte (format low bits zero) has a 4-byte header.
    let header_len = if body[0] & 0x80 != 0 && body[0] & 0x3F == 0 {
        4
    } else {
        3
    };
    if body.len() < header_len {
        return Err(HalError::Protocol(format!("short K-line message {line:?}")));
    }
    Ok(StnMessage {
        header: body[..header_len].to_vec(),
        data: body[header_len..].to_vec(),
    })
}

/// Parses a J1850 message line with header and CRC, e.g. `48 6B 10 41 0D 00 CRC`.
pub fn parse_j1850_line(line: &str) -> Result<StnMessage> {
    let bytes = parse_hex(line)?;
    if bytes.len() < 4 {
        return Err(HalError::Protocol(format!("short J1850 message {line:?}")));
    }
    let (body, crc) = bytes.split_at(bytes.len() - 1);
    if j1850_crc(body) != crc[0] {
        return Err(HalError::Protocol(format!(
            "J1850 CRC mismatch in {line:?}"
        )));
    }
    Ok(StnMessage {
        header: body[..3].to_vec(),
        data: body[3..].to_vec(),
    })
}

/// J1850/K-line OBD line with a verified checksum. Trouble-code replies are also
/// taken from a headered line with a bad CRC or a headerless `43 …` clone reply
/// (ATH1 dropped). Nothing else is: live readings feed the safety interlock, and
/// the VIN binds an immobilizer lease.
fn parse_legacy_obd_line(line: &str, j1850: bool) -> Option<StnMessage> {
    if j1850 {
        if let Ok(msg) = parse_j1850_line(line) {
            return Some(msg);
        }
    } else if let Ok(msg) = parse_kline_line(line) {
        return Some(msg);
    }
    let codes = |sid: &u8| matches!(sid, 0x43 | 0x47 | 0x4A);
    let bytes = parse_hex(line).ok()?;
    if bytes.len() >= 5 && codes(&bytes[3]) {
        return Some(StnMessage {
            header: bytes[..3].to_vec(),
            data: bytes[3..bytes.len() - 1].to_vec(),
        });
    }
    if bytes.first().is_some_and(codes) {
        return Some(StnMessage {
            header: Vec::new(),
            data: bytes,
        });
    }
    None
}

/// STN/ELM adapter over any serial link.
pub struct StnElmAdapter<L: SerialLink> {
    link: L,
    protocol: StnProtocol,
    device: Option<DeviceInfo>,
    header: Option<(u32, bool)>,
    queue: VecDeque<CanFrame>,
    filters: Vec<CanFilter>,
    open: bool,
    /// Plain ELM327 clones (and J1850/K-line) speak OBD ASCII (`0100`), not raw CAN.
    obd_ascii: bool,
    /// Plain ELM327 on CAN: raw frames are on (`ATCAF0`) for a long request.
    raw_frames: bool,
}

impl<L: SerialLink> StnElmAdapter<L> {
    pub fn new(link: L, protocol: StnProtocol) -> Self {
        Self {
            link,
            protocol,
            device: None,
            header: None,
            queue: VecDeque::new(),
            filters: Vec::new(),
            open: false,
            obd_ascii: false,
            raw_frames: false,
        }
    }

    pub fn link(&self) -> &L {
        &self.link
    }

    pub fn device(&self) -> Option<&DeviceInfo> {
        self.device.as_ref()
    }

    /// Sends one command and returns the response lines before the `>` prompt,
    /// without the echo, blank lines and progress messages.
    async fn command(&mut self, cmd: &str) -> Result<Vec<String>> {
        let timeout = COMMAND_TIMEOUT;
        self.link.write_all(format!("{cmd}\r").as_bytes()).await?;
        let deadline = Instant::now() + timeout;
        let mut raw = Vec::new();
        let mut chunk = [0u8; 256];
        while !raw.contains(&b'>') {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Err(HalError::Timeout(timeout));
            }
            let n = self.link.read(&mut chunk, left).await?;
            raw.extend_from_slice(&chunk[..n]);
        }
        let text = String::from_utf8_lossy(
            &raw[..raw.iter().position(|&b| b == b'>').unwrap_or(raw.len())],
        )
        .into_owned();
        let mut lines = Vec::new();
        for line in text.split(['\r', '\n']).map(str::trim) {
            if line.is_empty()
                || line == cmd
                || line.starts_with("SEARCHING")
                || line == "BUS INIT: ...OK"
            {
                continue;
            }
            if line == "?" {
                return Err(HalError::Protocol(format!(
                    "adapter does not understand {cmd:?}"
                )));
            }
            if line.starts_with("BUS INIT") || ERROR_LINES.iter().any(|e| line.starts_with(e)) {
                return Err(HalError::Protocol(format!("{cmd:?}: {line}")));
            }
            lines.push(line.to_owned());
        }
        Ok(lines)
    }

    async fn expect_ok(&mut self, cmd: &str) -> Result<()> {
        let lines = self.command(cmd).await?;
        if lines.iter().any(|l| l == "OK") {
            Ok(())
        } else {
            Err(HalError::Protocol(format!("{cmd:?} answered {lines:?}")))
        }
    }

    fn elm_banner_in(text: &str) -> Option<String> {
        for line in text.split(['\r', '\n']) {
            let trimmed = line.trim().trim_start_matches('\0');
            if let Some(i) = trimmed.to_ascii_uppercase().find("ELM327") {
                return Some(trimmed[i..].to_owned());
            }
        }
        None
    }

    async fn read_raw(&mut self, timeout: Duration) -> Result<Vec<u8>> {
        let deadline = Instant::now() + timeout;
        let mut raw = Vec::new();
        let mut chunk = [0u8; 256];
        let mut prompt_at: Option<Instant> = None;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                break;
            }
            match self
                .link
                .read(&mut chunk, left.min(Duration::from_millis(200)))
                .await
            {
                Ok(n) => {
                    raw.extend_from_slice(&chunk[..n]);
                    let text = String::from_utf8_lossy(&raw);
                    if Self::elm_banner_in(&text).is_some() {
                        break;
                    }
                    if raw.contains(&b'>') {
                        prompt_at = Some(Instant::now());
                    }
                }
                Err(HalError::Timeout(_)) => {
                    if Self::elm_banner_in(&String::from_utf8_lossy(&raw)).is_some() {
                        break;
                    }
                    // A leftover `>` is a complete prompt; wait a bit for the
                    // real ATZ banner before giving up.
                    if prompt_at.is_some_and(|t| t.elapsed() >= Duration::from_millis(1500)) {
                        break;
                    }
                }
                Err(e) => return Err(e),
            }
        }
        Ok(raw)
    }

    /// Reset, then `ATI` if the clone reprints no banner (bare `>` after ATZ).
    async fn atz_banner(&mut self) -> Result<String> {
        let _ = self.link.clear_input().await;
        self.link.write_all(b"ATZ\r").await?;
        let raw = self.read_raw(COMMAND_TIMEOUT).await?;
        let text = String::from_utf8_lossy(&raw);
        if let Some(banner) = Self::elm_banner_in(&text) {
            return Ok(banner);
        }
        tracing::warn!(
            raw = %text.replace('\r', "\\r").replace('\n', "\\n"),
            "ATZ had no ELM327 banner; trying ATI"
        );
        let _ = self.link.clear_input().await;
        self.link.write_all(b"ATI\r").await?;
        let raw = self.read_raw(Duration::from_secs(2)).await?;
        let text = String::from_utf8_lossy(&raw);
        if let Some(banner) = Self::elm_banner_in(&text) {
            return Ok(banner);
        }
        Err(HalError::Protocol(format!(
            "no ELM327 banner after ATZ ({})",
            text.replace('\r', "\\r").replace('\n', "\\n")
        )))
    }

    /// Resets and configures the chip for the chosen protocol. Called by `open`
    /// for CAN; call it directly before `request_message` on K-line or J1850.
    pub async fn init(&mut self) -> Result<DeviceInfo> {
        let stp_cmd = self.protocol.stp_command();
        let atsp = if stp_cmd.is_some() {
            None
        } else {
            Some(self.protocol.atsp()?)
        };
        let started = Instant::now();
        let elm_version = self.atz_banner().await?;
        self.raw_frames = false;
        for cmd in ["ATE0", "ATL0", "ATS1", "ATH1"] {
            self.expect_ok(cmd).await?;
        }
        let stn = match self.command("STI").await {
            Ok(lines) => lines.into_iter().find(|l| l.starts_with("STN")),
            Err(HalError::Protocol(_)) => None, // a plain ELM answers "?"
            Err(e) => return Err(e),
        };
        if let Some(stp) = stp_cmd {
            if stn.is_none() {
                return Err(HalError::Unsupported(
                    "MS-CAN requires an STN chip (STP 53); plain ELM327 is unsupported".into(),
                ));
            }
            self.expect_ok(stp).await?;
        } else if self.protocol == StnProtocol::Auto {
            self.probe_obd_protocol(started + SEARCH_BUDGET).await?;
        } else if let Some(code) = atsp {
            self.expect_ok(&format!("ATSP{code}")).await?;
        }
        // STN on CAN: raw frames for ISO-TP. Plain ELM327 clones (VLink) and
        // J1850/K-line speak OBD ASCII (`0100`) with the chip doing the bus work.
        self.obd_ascii = stn.is_none() || self.protocol.can_bitrate().is_none();
        if self.protocol.can_bitrate().is_some() && !self.obd_ascii {
            self.expect_ok("ATCAF0").await?;
        }
        self.header = None;
        let info = DeviceInfo { elm_version, stn };
        tracing::info!(?info, protocol = ?self.protocol, ascii = self.obd_ascii, "STN/ELM adapter ready");
        self.device = Some(info.clone());
        if self.protocol.can_bitrate().is_none() {
            // Default ATST is 200 ms; J1850 Mode 03/09 on cheap clones often
            // needs the full 1 s window or the chip prints NO DATA.
            let _ = self.command_allow_errors("ATSTFF").await;
        }
        Ok(info)
    }

    async fn command_allow_errors(&mut self, cmd: &str) -> Result<Vec<String>> {
        self.command_allow_errors_for(cmd, COMMAND_TIMEOUT).await
    }

    async fn command_allow_errors_for(
        &mut self,
        cmd: &str,
        timeout: Duration,
    ) -> Result<Vec<String>> {
        self.link.write_all(format!("{cmd}\r").as_bytes()).await?;
        let deadline = Instant::now() + timeout;
        let mut raw = Vec::new();
        let mut chunk = [0u8; 256];
        while !raw.contains(&b'>') {
            let left = deadline.saturating_duration_since(Instant::now());
            let read = if left.is_zero() {
                Err(HalError::Timeout(timeout))
            } else {
                self.link.read(&mut chunk, left).await
            };
            match read {
                Ok(n) => raw.extend_from_slice(&chunk[..n]),
                Err(HalError::Timeout(_)) => {
                    self.stop_chip().await?;
                    return Err(HalError::Timeout(timeout));
                }
                Err(e) => return Err(e),
            }
        }
        let text = String::from_utf8_lossy(
            &raw[..raw.iter().position(|&b| b == b'>').unwrap_or(raw.len())],
        )
        .into_owned();
        Ok(text
            .split(['\r', '\n'])
            .map(str::trim)
            .filter(|line| {
                !line.is_empty()
                    && *line != cmd
                    && !line.starts_with("SEARCHING")
                    && *line != "BUS INIT: ...OK"
            })
            .map(str::to_owned)
            .collect())
    }

    /// Stops a command the chip is still running and reads away its late
    /// answer, so the next command gets its own reply. Not a bare carriage
    /// return: an idle chip answers that by sending the last request again.
    async fn stop_chip(&mut self) -> Result<()> {
        const QUIET: Duration = Duration::from_millis(300);
        self.link.write_all(b"ATI\r").await?;
        let deadline = Instant::now() + Duration::from_secs(2);
        let mut chunk = [0u8; 256];
        while Instant::now() < deadline {
            match self.link.read(&mut chunk, QUIET).await {
                Ok(_) => {}
                Err(HalError::Timeout(_)) => break,
                Err(e) => return Err(e),
            }
        }
        Ok(())
    }

    async fn probe_obd_protocol(&mut self, deadline: Instant) -> Result<()> {
        // Skip ATSP0: cheap clones sit on SEARCHING until timeout and never
        // pick J1850. Try each bus in order, J1850 first (GM/Holden VPW).
        for digit in ['2', '1', '6', '8', '7', '9', '3', '4', '5'] {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                break;
            }
            match self.expect_ok(&format!("ATSP{digit}")).await {
                Ok(()) => {}
                Err(HalError::Protocol(_)) => continue,
                Err(e) => return Err(e),
            }
            let lines = match self
                .command_allow_errors_for("0100", left.min(PROBE_TIMEOUT))
                .await
            {
                Ok(lines) => lines,
                Err(HalError::Protocol(_)) | Err(HalError::Timeout(_)) => continue,
                Err(e) => return Err(e),
            };
            let Some(found) = StnProtocol::from_atsp_digit(digit) else {
                continue;
            };
            let can = found.can_bitrate();
            let ext = can.is_some_and(|(_, ext)| ext);
            // An answer to 01 00, or a refusal of it; not any frame on the bus.
            let answered = |l: &String| {
                obd_reply_to_can(l, can.is_some(), ext).is_some_and(
                    |f| matches!(f.data(), [pci, 0x41 | 0x7F, ..] if (1..=7).contains(pci)),
                )
            };
            if !lines.iter().any(answered) {
                continue;
            }
            self.protocol = found;
            tracing::info!(protocol = ?self.protocol, "ELM found an OBD bus");
            return Ok(());
        }
        Err(HalError::Protocol(
            "no OBD reply on any protocol (ignition ON, adapter seated in the DLC)".into(),
        ))
    }

    async fn send_obd_ascii(&mut self, frame: &CanFrame) -> Result<()> {
        let data = frame.data();
        let pci = *data
            .first()
            .ok_or_else(|| HalError::InvalidFrame("empty CAN frame for ELM OBD ASCII".into()))?;
        // ISO-TP Flow Control from our own tester. On CAN the chip has already
        // sent its own; on J1850 and K-line the vehicle has sent every line.
        if pci >> 4 == 0x3 {
            return Ok(());
        }
        // Part of a request longer than one frame: only CAN can carry it, raw.
        let long_request = pci >> 4 != 0;
        if long_request && self.protocol.can_bitrate().is_none() {
            return Err(HalError::Unsupported(
                "this ELM clone only supports single-frame OBD requests".into(),
            ));
        }
        let payload = if long_request {
            data
        } else {
            data.get(1..1 + usize::from(pci)).ok_or_else(|| {
                HalError::InvalidFrame("ISO-TP PCI length longer than the frame".into())
            })?
        };
        // The request must reach the ECU it is addressed to: never let a
        // physical request go out on the chip's default (functional) header.
        let can = self.protocol.can_bitrate();
        if let Some((_, extended)) = can {
            if frame.is_extended() != extended {
                return Err(HalError::InvalidFrame(format!(
                    "{:?} expects {}-bit ids",
                    self.protocol,
                    if extended { 29 } else { 11 }
                )));
            }
            self.set_header(frame.id(), extended).await?;
            if self.raw_frames != long_request {
                let caf = if long_request { "ATCAF0" } else { "ATCAF1" };
                self.expect_ok(caf).await?;
                self.raw_frames = long_request;
            }
        } else {
            // J1850 / K-line ELM has no CAN headers. Functional 0x7DF and the
            // engine physical range (0x7E0–0x7E7) are the same OBD request on
            // the chip; other ids (ABS, cluster) stay refused so a UDS write
            // is never broadcast on the default header.
            let sid = payload.first().copied().unwrap_or(0);
            let obd_mode = (0x01..=0x0A).contains(&sid);
            let engine = (0x7E0..=0x7E7).contains(&frame.id());
            if frame.is_extended() || !(frame.id() == 0x7DF || (engine && obd_mode)) {
                return Err(HalError::Unsupported(format!(
                    "{:?} has no mapping for CAN id {:#X}; only functional OBD (0x7DF) or engine OBD modes",
                    self.protocol,
                    frame.id()
                )));
            }
        }
        let extended = can.is_some_and(|(_, ext)| ext);
        let lines = self.command_allow_errors(&to_hex(payload)).await?;
        if can.is_some() {
            for line in lines {
                if let Some(rx) = obd_reply_to_can(&line, true, extended) {
                    if passes(&self.filters, &rx) {
                        self.queue.push_back(rx);
                    }
                }
            }
            return Ok(());
        }
        // J1850 / K-line: join every line of one module into a single ISO-TP
        // message. VIN is ~20 bytes, so this emits FF+CF rather than dropping
        // the payload at 7 bytes.
        let mut msgs = Vec::new();
        for line in &lines {
            if let Some(msg) = parse_legacy_obd_line(line, self.protocol.is_j1850()) {
                msgs.push(msg);
            }
        }
        for payload in join_legacy_obd(&msgs) {
            for rx in wrap_obd_isotp(0x7E8, &payload) {
                if passes(&self.filters, &rx) {
                    self.queue.push_back(rx);
                }
            }
        }
        Ok(())
    }

    /// `Auto`: finds the vehicle's bus, then fixes that protocol, so `open` runs on
    /// a known bus. The search (in `init`) sends only the read-only OBD request
    /// 01 00 (supported PIDs), on each protocol in turn.
    pub async fn detect(&mut self) -> Result<StnProtocol> {
        if self.protocol == StnProtocol::Auto {
            self.init().await?;
        }
        Ok(self.protocol)
    }

    /// K-line or J1850 request with an explicit header (e.g. `[0x80, 0x12, 0xF1]`
    /// for KWP physical addressing to the DME, or `[0x68, 0x6A, 0xF1]` for J1850
    /// OBD). Returns every message the chip printed, checksums verified.
    pub async fn request_message(&mut self, header: &[u8], data: &[u8]) -> Result<Vec<StnMessage>> {
        self.request_message_gated(header, data, false).await
    }

    /// K-line or J1850 request; allows J1850 Mode 0x04 Clear DTCs when `safety_confirmed` is true.
    pub async fn request_message_gated(
        &mut self,
        header: &[u8],
        data: &[u8],
        safety_confirmed: bool,
    ) -> Result<Vec<StnMessage>> {
        if !(self.protocol.is_kline() || self.protocol.is_j1850()) {
            return Err(HalError::Unsupported(
                "request_message is for K-line and J1850 protocols".into(),
            ));
        }
        let j1850_allowed = data
            .first()
            .is_some_and(|m| J1850_READ_MODES.contains(m) || (safety_confirmed && *m == 0x04));
        if self.protocol.is_j1850() && !j1850_allowed {
            return Err(HalError::Unsupported(
                "J1850 is read-only: OBD read modes only".into(),
            ));
        }
        if self.device.is_none() {
            return Err(HalError::NotOpen);
        }
        self.expect_ok(&format!("ATSH{}", to_hex(header))).await?;
        let lines = self.command(&to_hex(data)).await?;
        if lines.iter().any(|l| l == "NO DATA") {
            return Ok(Vec::new());
        }
        let parse = if self.protocol.is_j1850() {
            parse_j1850_line
        } else {
            parse_kline_line
        };
        lines.iter().map(|l| parse(l)).collect()
    }

    /// `ATWM`: the keep-alive message the chip sends on an idle K-line session.
    pub async fn set_wakeup_message(&mut self, header: &[u8], data: &[u8]) -> Result<()> {
        let mut msg = header.to_vec();
        msg.extend_from_slice(data);
        self.expect_ok(&format!("ATWM{}", to_hex(&msg))).await
    }

    async fn set_header(&mut self, id: u32, extended: bool) -> Result<()> {
        if self.header == Some((id, extended)) {
            return Ok(());
        }
        if extended {
            // 29-bit: priority byte via ATCP, the other three bytes via ATSH.
            self.expect_ok(&format!("ATCP{:02X}", id >> 24)).await?;
            self.expect_ok(&format!("ATSH{:06X}", id & 0x00FF_FFFF))
                .await?;
        } else {
            self.expect_ok(&format!("ATSH{id:03X}")).await?;
        }
        self.header = Some((id, extended));
        Ok(())
    }
}

#[async_trait]
impl<L: SerialLink> VehicleBusAdapter for StnElmAdapter<L> {
    async fn open(&mut self, bitrate: u32) -> Result<()> {
        if let Some((rate, _)) = self.protocol.can_bitrate() {
            if rate != bitrate {
                return Err(HalError::Unsupported(format!(
                    "{:?} runs at {rate} bit/s, not {bitrate}",
                    self.protocol
                )));
            }
        }
        if self.device.is_none() {
            self.init().await?;
        }
        self.open = true;
        Ok(())
    }

    async fn set_filter(&mut self, filters: &[CanFilter]) -> Result<()> {
        self.filters = filters.to_vec();
        Ok(())
    }

    async fn send_frame(&mut self, frame: &CanFrame) -> Result<()> {
        if !self.open {
            return Err(HalError::NotOpen);
        }
        if self.obd_ascii {
            return self.send_obd_ascii(frame).await;
        }
        let extended = self.protocol.can_bitrate().is_some_and(|(_, ext)| ext);
        if frame.is_extended() != extended {
            return Err(HalError::InvalidFrame(format!(
                "{:?} expects {}-bit ids",
                self.protocol,
                if extended { 29 } else { 11 }
            )));
        }
        self.set_header(frame.id(), frame.is_extended()).await?;
        let lines = self.command(&to_hex(frame.data())).await?;
        for line in lines.iter().filter(|l| *l != "NO DATA") {
            let rx = parse_can_line(line, extended)?;
            if passes(&self.filters, &rx) {
                self.queue.push_back(rx);
            }
        }
        Ok(())
    }

    async fn recv_frame(&mut self, timeout: Duration) -> Result<CanFrame> {
        if !self.open {
            return Err(HalError::NotOpen);
        }
        // The chip only listens while a command runs; everything it heard is queued.
        self.queue.pop_front().ok_or(HalError::Timeout(timeout))
    }

    async fn close(&mut self) -> Result<()> {
        self.open = false;
        self.queue.clear();
        // The next open resets and re-probes the chip.
        self.device = None;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hal::serial::ReplaySerial;

    const T: Duration = Duration::from_millis(100);

    #[test]
    fn line_parsers() {
        let f = parse_can_line("7E8 03 41 0D 00", false).unwrap();
        assert_eq!((f.id(), f.data()), (0x7E8, &[0x03u8, 0x41, 0x0D, 0x00][..]));
        let e = parse_can_line("18 DA F1 10 03 41 0D 00", true).unwrap();
        assert_eq!((e.id(), e.is_extended()), (0x18DA_F110, true));
        assert_eq!(
            parse_can_line("7E803410D00", false).unwrap(),
            f,
            "spaces off"
        );
        assert!(parse_can_line("7E8 03 41 0", false).is_err());

        let k = parse_kline_line("83 F1 12 C1 EF 8F C5").unwrap();
        assert_eq!(
            (k.header, k.data),
            (vec![0x83, 0xF1, 0x12], vec![0xC1, 0xEF, 0x8F])
        );
        assert!(
            parse_kline_line("83 F1 12 C1 EF 8F C6").is_err(),
            "bad checksum"
        );

        let body = [0x48, 0x6B, 0x10, 0x41, 0x0D, 0x00];
        let mut line = to_hex(&body);
        line.push_str(&format!("{:02X}", j1850_crc(&body)));
        assert_eq!(
            parse_j1850_line(&line).unwrap().data,
            vec![0x41, 0x0D, 0x00]
        );
        assert!(parse_j1850_line("486B10410D0000").is_err());
    }

    #[test]
    fn j1850_crc_known_value() {
        // SAE J1850 CRC check value for "123456789".
        assert_eq!(j1850_crc(b"123456789"), 0x4B);
    }

    /// Task 1.1 gate: recorded STN2120 CAN session (init, PID, multi-frame VIN, NO DATA).
    #[tokio::test]
    async fn recorded_stn2120_can_session() {
        let link =
            ReplaySerial::from_script(include_str!("../../fixtures/hal/stn2120_can.txt")).unwrap();
        let mut a = StnElmAdapter::new(link, StnProtocol::Can11_500);
        a.open(500_000).await.unwrap();
        assert_eq!(a.device().unwrap().stn.as_deref(), Some("STN2120 v5.6.19"));

        a.send_frame(&CanFrame::std(0x7DF, &[0x02, 0x01, 0x0D, 0, 0, 0, 0, 0]))
            .await
            .unwrap();
        assert_eq!(
            &a.recv_frame(T).await.unwrap().data()[..3],
            &[0x03, 0x41, 0x0D]
        );

        a.send_frame(&CanFrame::std(0x7E0, &[0x02, 0x09, 0x02, 0, 0, 0, 0, 0]))
            .await
            .unwrap();
        let ff = a.recv_frame(T).await.unwrap();
        assert_eq!(&ff.data()[..2], &[0x10, 0x14]);
        a.send_frame(&CanFrame::std(0x7E0, &[0x30, 0, 0, 0, 0, 0, 0, 0]))
            .await
            .unwrap();
        let mut vin = ff.data()[5..].to_vec();
        for _ in 0..2 {
            vin.extend_from_slice(&a.recv_frame(T).await.unwrap().data()[1..]);
        }
        assert_eq!(&vin[..17], b"1HGCM82633A004352");

        a.send_frame(&CanFrame::std(0x7E0, &[0x02, 0x01, 0xA6, 0, 0, 0, 0, 0]))
            .await
            .unwrap();
        assert!(
            matches!(a.recv_frame(T).await, Err(HalError::Timeout(_))),
            "NO DATA queues nothing"
        );
        assert!(
            a.link().is_finished(),
            "unused recording: {:?}",
            a.link().remaining()
        );
    }

    /// Task 1.1 gate: recorded STN2120 K-line session (fast init, KWP2000 identification).
    #[tokio::test]
    async fn recorded_stn2120_kline_session() {
        let link = ReplaySerial::from_script(include_str!("../../fixtures/hal/stn2120_kline.txt"))
            .unwrap();
        let mut a = StnElmAdapter::new(link, StnProtocol::KwpFast);
        let info = a.init().await.unwrap();
        assert!(info.stn.is_some());
        let start = a
            .request_message(&[0x80, 0x12, 0xF1], &[0x81])
            .await
            .unwrap();
        assert_eq!(
            start,
            vec![StnMessage {
                header: vec![0x83, 0xF1, 0x12],
                data: vec![0xC1, 0xEF, 0x8F]
            }]
        );
        let ident = a
            .request_message(&[0x80, 0x12, 0xF1], &[0x1A, 0x80])
            .await
            .unwrap();
        assert_eq!(&ident[0].data[..2], &[0x5A, 0x80]);
        assert!(ident[0].data.ends_with(b"MSV70 E90 N52"));
        // A line with a corrupted checksum is reported, not passed up.
        assert!(a
            .request_message(&[0x80, 0x12, 0xF1], &[0x21, 0x01])
            .await
            .is_err());
        assert!(
            a.link().is_finished(),
            "unused recording: {:?}",
            a.link().remaining()
        );
    }

    #[tokio::test]
    async fn plain_elm_and_guards() {
        let script = "> ATZ\\r\n< ATZ\\r\\r\\rELM327 v1.5\\r\\r>\n> ATE0\\r\n< ATE0\\rOK\\r\\r>\n> ATL0\\r\n< OK\\r\\r>\n\
                      > ATS1\\r\n< OK\\r\\r>\n> ATH1\\r\n< OK\\r\\r>\n> STI\\r\n< ?\\r\\r>\n> ATSP2\\r\n< OK\\r\\r>\n> ATSTFF\\r\n< OK\\r\\r>\n";
        let mut a = StnElmAdapter::new(
            ReplaySerial::from_script(script).unwrap(),
            StnProtocol::J1850Vpw,
        );
        let info = a.init().await.unwrap();
        assert_eq!((info.elm_version.as_str(), info.stn), ("ELM327 v1.5", None));
        // J1850 refuses anything but OBD read modes, before touching the bus.
        assert!(matches!(
            a.request_message(&[0x68, 0x6A, 0xF1], &[0x04]).await,
            Err(HalError::Unsupported(_))
        ));
        a.open(500_000).await.unwrap();

        // Intended MS-CAN behaviour: probe the chip first (STI), then refuse
        // STP 53 on a plain ELM327. An empty serial link is the wrong fixture
        // -- init must talk to the adapter before it can decide.
        let elm_mscan = "> ATZ\\r\n< ATZ\\r\\r\\rELM327 v1.5\\r\\r>\n> ATE0\\r\n< ATE0\\rOK\\r\\r>\n> ATL0\\r\n< OK\\r\\r>\n> ATS1\\r\n< OK\\r\\r>\n> ATH1\\r\n< OK\\r\\r>\n> STI\\r\n< ?\\r\\r>\n";
        let mut ms = StnElmAdapter::new(
            ReplaySerial::from_script(elm_mscan).unwrap(),
            StnProtocol::MsCan125,
        );
        assert!(
            matches!(ms.init().await, Err(HalError::Unsupported(_))),
            "plain ELM327 must not be given STP 53"
        );
    }

    fn elm_after_atz() -> &'static str {
        "> ATE0\\r\n< OK\\r\\r>\n> ATL0\\r\n< OK\\r\\r>\n\
         > ATS1\\r\n< OK\\r\\r>\n> ATH1\\r\n< OK\\r\\r>\n> STI\\r\n< ?\\r\\r>\n\
         > ATSP6\\r\n< OK\\r\\r>\n"
    }

    fn elm_init_script(atz_reply: &str) -> String {
        format!("> ATZ\\r\n< {atz_reply}\n{}", elm_after_atz())
    }

    #[tokio::test]
    async fn atz_keeps_reading_past_a_leftover_prompt() {
        let script = format!("> ATZ\\r\n< >\n< ELM327 v2.3\\r\\r>\n{}", elm_after_atz());
        let mut a = StnElmAdapter::new(
            ReplaySerial::from_script(&script).unwrap(),
            StnProtocol::Can11_500,
        );
        a.open(500_000).await.unwrap();
        assert_eq!(a.device().unwrap().elm_version, "ELM327 v2.3");
    }

    #[tokio::test]
    async fn atz_falls_back_to_ati() {
        let script = format!(
            "> ATZ\\r\n< ATZ\\r\\r>\n> ATI\\r\n< ELM327 v2.3\\r\\r>\n{}",
            elm_after_atz()
        );
        let mut a = StnElmAdapter::new(
            ReplaySerial::from_script(&script).unwrap(),
            StnProtocol::Can11_500,
        );
        a.open(500_000).await.unwrap();
        assert_eq!(a.device().unwrap().elm_version, "ELM327 v2.3");
    }

    #[tokio::test]
    async fn atz_accepts_lowercase_banner() {
        let mut a = StnElmAdapter::new(
            ReplaySerial::from_script(&elm_init_script("elm327 v2.3\\r\\r>")).unwrap(),
            StnProtocol::Can11_500,
        );
        a.open(500_000).await.unwrap();
        assert_eq!(a.device().unwrap().elm_version, "elm327 v2.3");
    }

    #[test]
    fn j1850_line_becomes_isotp_on_7e8() {
        let f = obd_reply_to_can("48 6B 10 41 00 BF BF F9 90 B5", false, false).unwrap();
        assert_eq!(f.id(), 0x7E8);
        assert_eq!(f.data(), &[0x06, 0x41, 0x00, 0xBF, 0xBF, 0xF9, 0x90]);
    }

    #[tokio::test]
    async fn j1850_ascii_0100_via_can_frame() {
        let script = "> ATZ\\r\n< ELM327 v2.3\\r\\r>\n> ATE0\\r\n< OK\\r\\r>\n> ATL0\\r\n< OK\\r\\r>\n\
                      > ATS1\\r\n< OK\\r\\r>\n> ATH1\\r\n< OK\\r\\r>\n> STI\\r\n< ?\\r\\r>\n> ATSP2\\r\n< OK\\r\\r>\n> ATSTFF\\r\n< OK\\r\\r>\n\
                      > 0100\\r\n< 48 6B 10 41 00 BF BF F9 90 B5\\r\\r>\n";
        let mut a = StnElmAdapter::new(
            ReplaySerial::from_script(script).unwrap(),
            StnProtocol::J1850Vpw,
        );
        a.open(500_000).await.unwrap();
        a.send_frame(&CanFrame::std(
            0x7E0,
            &[0x02, 0x01, 0x00, 0xAA, 0xAA, 0xAA, 0xAA, 0xAA],
        ))
        .await
        .unwrap();
        let rx = a.recv_frame(T).await.unwrap();
        assert_eq!(rx.id(), 0x7E8);
        assert_eq!(&rx.data()[..3], &[0x06, 0x41, 0x00]);
    }

    fn j1850_vpw_line(data: &[u8]) -> String {
        let mut body = vec![0x48, 0x6B, 0x10];
        body.extend_from_slice(data);
        let crc = j1850_crc(&body);
        body.push(crc);
        body.iter()
            .map(|b| format!("{b:02X}"))
            .collect::<Vec<_>>()
            .join(" ")
    }

    #[test]
    fn wrap_obd_isotp_segments_a_20_byte_vin() {
        let mut payload = vec![0x49, 0x02, 0x01];
        payload.extend_from_slice(b"1GNEK13ZX3R123456");
        let frames = wrap_obd_isotp(0x7E8, &payload);
        assert_eq!(frames.len(), 3);
        assert_eq!(frames[0].data()[0] >> 4, 0x1);
        assert_eq!(frames[1].data()[0] >> 4, 0x2);
        assert_eq!(&payload[..6], &frames[0].data()[2..]);
    }

    #[test]
    fn legacy_obd_line_accepts_headerless_and_bad_crc() {
        let headerless = parse_legacy_obd_line("43 01 01 71", true).unwrap();
        assert_eq!(headerless.data, vec![0x43, 0x01, 0x01, 0x71]);
        let bad_crc = parse_legacy_obd_line("48 6B 10 43 01 01 71 00", true).unwrap();
        assert_eq!(bad_crc.data[0], 0x43);
        assert_eq!(&bad_crc.data[1..], &[0x01, 0x01, 0x71]);
    }

    #[test]
    fn join_legacy_drops_mode09_record_prefix() {
        let hdr = vec![0x48, 0x6B, 0x10];
        let msgs = [
            StnMessage {
                header: hdr.clone(),
                data: vec![0x49, 0x02, 0x01, b'1', b'G', b'N', b'E'],
            },
            StnMessage {
                header: hdr,
                data: vec![0x49, 0x02, 0x02, b'K', b'1', b'3', b'Z'],
            },
        ];
        let joined = join_legacy_obd(&msgs);
        assert_eq!(joined[0], b"\x49\x02\x011GNEK13Z");
    }

    #[tokio::test]
    async fn j1850_ascii_vin_is_isotp_multiframe() {
        let vin: &[u8] = b"1GNEK13ZX3R123456";
        let reply = vin
            .chunks(4)
            .enumerate()
            .map(|(i, chunk)| {
                let mut data = vec![0x49, 0x02, (i + 1) as u8];
                data.extend_from_slice(chunk);
                j1850_vpw_line(&data)
            })
            .collect::<Vec<_>>()
            .join("\\r");
        let script = format!(
            "> ATZ\\r\n< ELM327 v2.3\\r\\r>\n> ATE0\\r\n< OK\\r\\r>\n> ATL0\\r\n< OK\\r\\r>\n\
             > ATS1\\r\n< OK\\r\\r>\n> ATH1\\r\n< OK\\r\\r>\n> STI\\r\n< ?\\r\\r>\n> ATSP2\\r\n< OK\\r\\r>\n> ATSTFF\\r\n< OK\\r\\r>\n\
             > 0902\\r\n< {reply}\\r\\r>\n"
        );
        let mut a = StnElmAdapter::new(
            ReplaySerial::from_script(&script).unwrap(),
            StnProtocol::J1850Vpw,
        );
        a.open(500_000).await.unwrap();
        a.send_frame(&CanFrame::std(
            0x7DF,
            &[0x02, 0x09, 0x02, 0xAA, 0xAA, 0xAA, 0xAA, 0xAA],
        ))
        .await
        .unwrap();
        let ff = a.recv_frame(T).await.unwrap();
        assert_eq!(ff.id(), 0x7E8);
        assert_eq!(ff.data()[0] >> 4, 0x1);
        a.send_frame(&CanFrame::std(
            0x7DF,
            &[0x30, 0x00, 0x00, 0xAA, 0xAA, 0xAA, 0xAA, 0xAA],
        ))
        .await
        .unwrap();
        let mut payload = ff.data()[2..].to_vec();
        while payload.len() < 20 {
            let cf = a.recv_frame(T).await.unwrap();
            assert_eq!(cf.data()[0] >> 4, 0x2);
            payload.extend_from_slice(&cf.data()[1..]);
        }
        payload.truncate(20);
        assert_eq!(&payload[..3], &[0x49, 0x02, 0x01]);
        assert_eq!(&payload[3..], vin);
    }

    #[tokio::test]
    async fn auto_skips_dead_can_and_finds_j1850() {
        let script =
            "> ATZ\\r\n< ELM327 v2.3\\r\\r>\n> ATE0\\r\n< OK\\r\\r>\n> ATL0\\r\n< OK\\r\\r>\n\
                      > ATS1\\r\n< OK\\r\\r>\n> ATH1\\r\n< OK\\r\\r>\n> STI\\r\n< ?\\r\\r>\n\
                      > ATSP2\\r\n< OK\\r\\r>\n> 0100\\r\n< 48 6B 10 41 00 BF BF F9 90 B5\\r\\r>\n> ATSTFF\\r\n< OK\\r\\r>\n";
        let mut a = StnElmAdapter::new(
            ReplaySerial::from_script(script).unwrap(),
            StnProtocol::Auto,
        );
        a.open(500_000).await.unwrap();
        assert_eq!(a.protocol, StnProtocol::J1850Vpw);
        assert!(a.obd_ascii);
    }

    #[tokio::test]
    async fn ascii_mode_refuses_physical_ids_off_can() {
        let script = "> ATZ\\r\n< ELM327 v2.3\\r\\r>\n> ATE0\\r\n< OK\\r\\r>\n> ATL0\\r\n< OK\\r\\r>\n\
                      > ATS1\\r\n< OK\\r\\r>\n> ATH1\\r\n< OK\\r\\r>\n> STI\\r\n< ?\\r\\r>\n> ATSP2\\r\n< OK\\r\\r>\n> ATSTFF\\r\n< OK\\r\\r>\n";
        let mut a = StnElmAdapter::new(
            ReplaySerial::from_script(script).unwrap(),
            StnProtocol::J1850Vpw,
        );
        a.open(500_000).await.unwrap();
        // A physical UDS write must never be broadcast on the default header.
        assert!(matches!(
            a.send_frame(&CanFrame::std(0x7E0, &[0x03, 0x2E, 0xF1, 0x90]))
                .await,
            Err(HalError::Unsupported(_))
        ));
    }

    #[tokio::test]
    async fn ascii_mode_on_can_addresses_the_frame_id() {
        // Plain ELM (STI fails) on CAN: OBD ASCII with the header set per frame.
        let script = "> ATZ\\r\n< ELM327 v1.5\\r\\r>\n> ATE0\\r\n< OK\\r\\r>\n> ATL0\\r\n< OK\\r\\r>\n\
                      > ATS1\\r\n< OK\\r\\r>\n> ATH1\\r\n< OK\\r\\r>\n> STI\\r\n< ?\\r\\r>\n> ATSP6\\r\n< OK\\r\\r>\n\
                      > ATSH7E0\\r\n< OK\\r\\r>\n> 22F190\\r\n< 7E8 03 7F 22 31\\r\\r>\n";
        let mut a = StnElmAdapter::new(
            ReplaySerial::from_script(script).unwrap(),
            StnProtocol::Can11_500,
        );
        a.open(500_000).await.unwrap();
        assert!(a.obd_ascii);
        a.send_frame(&CanFrame::std(0x7E0, &[0x03, 0x22, 0xF1, 0x90]))
            .await
            .unwrap();
        let rx = a.recv_frame(T).await.unwrap();
        assert_eq!(
            (rx.id(), rx.data()),
            (0x7E8, &[0x03u8, 0x7F, 0x22, 0x31][..])
        );
    }

    #[test]
    fn reply_with_a_bad_checksum_is_dropped() {
        assert!(obd_reply_to_can("48 6B 10 41 00 BF BF F9 90 00", false, false).is_none());
    }

    #[test]
    fn extended_can_reply_keeps_its_29_bit_id() {
        let f = obd_reply_to_can("18 DA F1 10 03 41 0D 00", true, true).unwrap();
        assert_eq!((f.id(), f.is_extended()), (0x18DA_F110, true));
        let first = obd_reply_to_can("7E8 10 14 49 02 01 31 47 31", true, false).unwrap();
        assert_eq!(first.data()[..2], [0x10, 0x14]);
    }

    #[tokio::test]
    async fn atz_finds_banner_glued_to_echo() {
        let mut a = StnElmAdapter::new(
            ReplaySerial::from_script(&elm_init_script("ATZELM327 v2.3\\r\\r>")).unwrap(),
            StnProtocol::Can11_500,
        );
        a.open(500_000).await.unwrap();
        assert_eq!(a.device().unwrap().elm_version, "ELM327 v2.3");
    }

    const ELM_SETUP: &str = "> ATZ\\r\n< ELM327 v1.5\\r\\r>\n> ATE0\\r\n< ATE0\\rOK\\r\\r>\n> ATL0\\r\n< OK\\r\\r>\n> ATS1\\r\n< OK\\r\\r>\n> ATH1\\r\n< OK\\r\\r>\n> STI\\r\n< ?\\r\\r>\n";

    fn probe(digit: char, reply: &str) -> String {
        format!("> ATSP{digit}\\r\n< OK\\r\\r>\n> 0100\\r\n< {reply}\\r\\r>\n")
    }

    /// A 29-bit-only vehicle on Automatic: the search finds protocol 7, then
    /// the adapter opens on it and speaks 29-bit ids.
    #[tokio::test]
    async fn automatic_finds_a_29_bit_vehicle() {
        let silent: String = ['2', '1', '6', '8'].map(|d| probe(d, "NO DATA")).concat();
        let found = probe('7', "18 DA F1 10 06 41 00 BE 3E B8 11");
        let script = format!(
            "{ELM_SETUP}{silent}{found}\
             > ATCP18\\r\n< OK\\r\\r>\n> ATSHDB33F1\\r\n< OK\\r\\r>\n\
             > 010D\\r\n< 18 DA F1 10 03 41 0D 00\\r\\r>\n"
        );
        let mut a = StnElmAdapter::new(
            ReplaySerial::from_script(&script).unwrap(),
            StnProtocol::Auto,
        );
        assert_eq!(a.detect().await.unwrap(), StnProtocol::Can29_500);
        a.open(500_000).await.unwrap();
        let ask = CanFrame::new(0x18DB_33F1, true, &[0x02, 0x01, 0x0D, 0, 0, 0, 0, 0]).unwrap();
        a.send_frame(&ask).await.unwrap();
        let reply = a.recv_frame(T).await.unwrap();
        assert_eq!((reply.id(), reply.is_extended()), (0x18DA_F110, true));
        assert!(a.link().is_finished(), "unused: {:?}", a.link().remaining());
    }

    #[tokio::test]
    async fn automatic_reports_no_vehicle() {
        for reply in ["UNABLE TO CONNECT", "NO DATA"] {
            let tried: String = ['2', '1', '6', '8', '7', '9', '3', '4', '5']
                .map(|d| probe(d, reply))
                .concat();
            let mut a = StnElmAdapter::new(
                ReplaySerial::from_script(&format!("{ELM_SETUP}{tried}")).unwrap(),
                StnProtocol::Auto,
            );
            let e = a.detect().await.unwrap_err();
            assert!(matches!(e, HalError::Protocol(_)), "{e}");
            assert!(a.link().is_finished(), "unused: {:?}", a.link().remaining());
        }
    }

    fn elm_on_can(exchange: &str) -> StnElmAdapter<ReplaySerial> {
        let script = format!("{ELM_SETUP}> ATSP6\\r\n< OK\\r\\r>\n{exchange}");
        StnElmAdapter::new(
            ReplaySerial::from_script(&script).unwrap(),
            StnProtocol::Can11_500,
        )
    }

    async fn ask(a: StnElmAdapter<ReplaySerial>, request: &[u8]) -> Vec<u8> {
        use crate::protocols::{
            addressing::CanAddressing,
            isotp::{IsoTpConfig, IsoTpLink},
            Link,
        };
        let mut a = a;
        a.open(500_000).await.unwrap();
        let mut link = IsoTpLink::new(
            a,
            CanAddressing::normal(0x7E0, 0x7E8),
            IsoTpConfig::default(),
        )
        .await
        .unwrap();
        link.send_pdu(request).await.unwrap();
        let reply = link.recv_pdu(T).await.unwrap();
        let serial = link.adapter().link();
        assert!(serial.is_finished(), "unused: {:?}", serial.remaining());
        reply
    }

    /// The chip answers a First Frame with its own Flow Control, so every frame
    /// of a long reply arrives with the request; none may be dropped.
    #[tokio::test]
    async fn plain_elm_on_can_reads_the_vin() {
        let a = elm_on_can(
            "> ATSH7E0\\r\n< OK\\r\\r>\n> 0902\\r\n\
             < 7E8 10 14 49 02 01 31 47 31\\r7E8 21 4A 43 35 34 34 34 52\\r7E8 22 37 32 35 32 33 36 37\\r\\r>\n",
        );
        let reply = ask(a, &[0x09, 0x02]).await;
        assert_eq!(&reply[..3], &[0x49, 0x02, 0x01]);
        assert_eq!(&reply[3..], b"1G1JC5444R7252367");
    }

    #[tokio::test]
    async fn plain_elm_on_can_reads_a_long_code_list() {
        let a = elm_on_can(
            "> ATSH7E0\\r\n< OK\\r\\r>\n> 03\\r\n\
             < 7E8 10 0C 43 05 01 71 01 74\\r7E8 21 03 00 04 20 C1 00 00\\r\\r>\n",
        );
        assert_eq!(
            ask(a, &[0x03]).await,
            [0x43, 0x05, 0x01, 0x71, 0x01, 0x74, 0x03, 0x00, 0x04, 0x20, 0xC1, 0x00]
        );
    }

    /// The chip's own formatting holds one frame, so a longer request goes out
    /// as raw frames, and the next short one as text again.
    #[tokio::test]
    async fn plain_elm_on_can_sends_a_long_request() {
        let a = elm_on_can(
            "> ATSH7E0\\r\n< OK\\r\\r>\n> ATCAF0\\r\n< OK\\r\\r>\n\
             > 100A2EF190010203\\r\n< 7E8 30 00 00\\r\\r>\n\
             > 2104050607AAAAAA\\r\n< 7E8 03 6E F1 90\\r\\r>\n",
        );
        assert_eq!(
            ask(a, &[0x2E, 0xF1, 0x90, 1, 2, 3, 4, 5, 6, 7]).await,
            [0x6E, 0xF1, 0x90]
        );

        let mut a = elm_on_can(
            "> ATSH7E0\\r\n< OK\\r\\r>\n> ATCAF0\\r\n< OK\\r\\r>\n\
             > 100A2EF190010203\\r\n< 7E8 30 00 00\\r\\r>\n\
             > ATCAF1\\r\n< OK\\r\\r>\n> 010D\\r\n< 7E8 03 41 0D 00\\r\\r>\n",
        );
        a.open(500_000).await.unwrap();
        for data in [
            [0x10, 0x0A, 0x2E, 0xF1, 0x90, 1, 2, 3],
            [0x02, 0x01, 0x0D, 0, 0, 0, 0, 0],
        ] {
            a.send_frame(&CanFrame::std(0x7E0, &data)).await.unwrap();
        }
        assert!(a.link().is_finished(), "unused: {:?}", a.link().remaining());
    }

    /// Speed and battery readings feed the safety interlock and the VIN binds an
    /// immobilizer lease: none of them may come from an unverified line.
    #[test]
    fn unverified_lines_carry_codes_only() {
        for j1850 in [true, false] {
            for line in [
                "48 6B 10 41 0D 00 00",
                "41 0D 00",
                "48 6B 10 49 02 01 31 47 31 4A 00",
                "49 02 01 31 47 31 4A",
                "48 6B 10 44 00",
                "44",
            ] {
                assert_eq!(parse_legacy_obd_line(line, j1850), None, "{line}");
            }
        }
        let verified = parse_legacy_obd_line(&j1850_vpw_line(&[0x41, 0x0D, 0x00]), true);
        assert_eq!(verified.unwrap().data, vec![0x41, 0x0D, 0x00]);
    }

    /// A chip that goes quiet on some protocols until a character stops it.
    struct StallingElm {
        answers: Option<char>,
        protocol: char,
        busy: bool,
        out: Vec<u8>,
    }

    #[async_trait]
    impl SerialLink for StallingElm {
        async fn write_all(&mut self, bytes: &[u8]) -> Result<()> {
            let mut cmd = std::str::from_utf8(bytes).unwrap().trim_end();
            if self.busy {
                // The first character stops the search and is lost.
                self.busy = false;
                self.out.extend_from_slice(b"STOPPED\r\r>");
                cmd = &cmd[1..];
            }
            let reply = match cmd {
                "ATZ" => "ELM327 v1.5",
                "0100" if self.answers == Some(self.protocol) => match self.protocol {
                    '1' => "48 6B 10 41 00 BF BF F9 90 B5",
                    _ => "7E8 06 41 00 BE 3E B8 11",
                },
                "0100" => {
                    self.busy = true;
                    return Ok(());
                }
                _ if cmd.starts_with("ATSP") => {
                    self.protocol = cmd.chars().last().unwrap();
                    "OK"
                }
                _ if cmd.starts_with("AT") && cmd != "ATI" => "OK",
                _ => "?",
            };
            self.out
                .extend_from_slice(format!("{reply}\r\r>").as_bytes());
            Ok(())
        }

        async fn read(&mut self, buf: &mut [u8], timeout: Duration) -> Result<usize> {
            if self.out.is_empty() {
                tokio::time::sleep(timeout).await;
                return Err(HalError::Timeout(timeout));
            }
            let n = self.out.len().min(buf.len());
            buf[..n].copy_from_slice(&self.out[..n]);
            self.out.drain(..n);
            Ok(n)
        }

        async fn set_break(&mut self, _on: bool) -> Result<()> {
            Ok(())
        }

        async fn set_baud(&mut self, _baud: u32) -> Result<()> {
            Ok(())
        }

        async fn clear_input(&mut self) -> Result<()> {
            self.out.clear();
            Ok(())
        }
    }

    fn stalling(answers: Option<char>) -> StnElmAdapter<StallingElm> {
        let link = StallingElm {
            answers,
            protocol: '0',
            busy: false,
            out: Vec::new(),
        };
        StnElmAdapter::new(link, StnProtocol::Auto)
    }

    #[tokio::test(start_paused = true)]
    async fn automatic_recovers_after_a_protocol_stalls() {
        for (digit, protocol) in [
            ('1', StnProtocol::J1850Pwm),
            ('6', StnProtocol::Can11_500),
            ('8', StnProtocol::Can11_250),
        ] {
            let found = stalling(Some(digit)).detect().await;
            assert_eq!(found.unwrap(), protocol);
        }
    }

    /// The app waits 90 s for an automatic connect; the search must end first.
    #[tokio::test(start_paused = true)]
    async fn automatic_gives_up_before_the_app_does() {
        let started = Instant::now();
        assert!(stalling(None).detect().await.is_err());
        assert!(started.elapsed() < Duration::from_secs(85));
    }
}
