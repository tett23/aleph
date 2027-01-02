//! Tells the Worker of 「分版」 that its computation is not wanted (docs/adr/0379).
//!
//! A Worker that runs shem.wasm gets no message until the call returns, and WKWebView gives a
//! page of this app no `SharedArrayBuffer`. A synchronous request still works, so the screen
//! puts the key of the computation here by a command, and the Worker reads it by this scheme.

use std::collections::VecDeque;
use std::sync::Mutex;
use tauri::http::{header, Response};

pub const SCHEME: &str = "proof-stop";

/// The keys kept: a computation that ended before it read its key leaves it behind.
const KEPT: usize = 64;

#[derive(Default)]
pub struct Stops(Mutex<VecDeque<String>>);

impl Stops {
    pub fn ask(&self, key: String) {
        let mut keys = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if key.len() > 80 || keys.contains(&key) {
            return;
        }
        if keys.len() == KEPT {
            keys.pop_front();
        }
        keys.push_back(key);
    }

    pub fn asked(&self, key: &str) -> bool {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .any(|k| k == key)
    }

    /// The answer to a request of the Worker: `1` when the key of its path was asked for.
    pub fn answer(&self, path: &str) -> Response<Vec<u8>> {
        let asked = self.asked(path.trim_start_matches('/'));
        Response::builder()
            .header(header::CONTENT_TYPE, "text/plain")
            .header(header::CACHE_CONTROL, "no-store")
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .body(if asked { b"1".to_vec() } else { b"0".to_vec() })
            .expect("a response of fixed headers")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adr0379_i6_only_the_key_that_was_asked_for_is_stopped() {
        let stops = Stops::default();
        stops.ask("a/1".into());
        assert_eq!(stops.answer("/a/1").body(), b"1");
        assert_eq!(stops.answer("/a/2").body(), b"0");
        assert_eq!(stops.answer("/a/1").headers()["cache-control"], "no-store");
    }

    #[test]
    fn adr0379_i6_the_keys_left_behind_are_bounded() {
        let stops = Stops::default();
        (0..100).for_each(|i| stops.ask(format!("a/{i}")));
        assert!(!stops.asked("a/0"));
        assert!(stops.asked("a/99"));
        assert_eq!(stops.0.lock().unwrap().len(), KEPT);
    }
}
