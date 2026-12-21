//! `AudioCue` host part (RFC-001 §10.8, D-11). Cues play in Rust, so webview autoplay rules do
//! not apply. Playback is non-blocking and the latest cue pre-empts the previous one.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

/// Cues compiled into Instancer.
pub const BUILT_IN_CUES: [&str; 4] = ["pass", "fail", "warn", "info"];

/// Plays a cue. `sound` is a package override (WAV bytes) or `None` for the built-in tone.
pub trait AudioSink: Send + Sync {
    /// Starts playing, stopping whatever is playing now. Must not block.
    fn play(&self, cue: &str, sound: Option<Arc<[u8]>>);
}

/// Records cues instead of playing them (tests, headless CI, machines without audio).
#[derive(Debug, Default)]
pub struct NullSink {
    played: Mutex<Vec<(String, bool)>>,
}

impl NullSink {
    /// Cues played so far, with `true` when a package override was used.
    #[must_use]
    pub fn played(&self) -> Vec<(String, bool)> {
        self.played
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }
}

impl AudioSink for NullSink {
    fn play(&self, cue: &str, sound: Option<Arc<[u8]>>) {
        self.played
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .push((cue.to_string(), sound.is_some()));
    }
}

/// Unknown cue name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnknownCue(pub String);

impl std::fmt::Display for UnknownCue {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "unknown audio cue `{}`", self.0)
    }
}

impl std::error::Error for UnknownCue {}

/// `audio_play` service: built-in cues plus package overrides.
pub struct AudioService {
    sink: Arc<dyn AudioSink>,
    overrides: BTreeMap<String, Arc<[u8]>>,
}

impl std::fmt::Debug for AudioService {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AudioService")
            .field("overrides", &self.overrides.keys().collect::<Vec<_>>())
            .finish_non_exhaustive()
    }
}

impl AudioService {
    /// Creates the service.
    #[must_use]
    pub fn new(sink: Arc<dyn AudioSink>) -> Self {
        Self {
            sink,
            overrides: BTreeMap::new(),
        }
    }

    /// Takes cue overrides from package payload entries named `assets/audio/<cue>.wav`.
    #[must_use]
    pub fn with_package_assets(mut self, payload: &BTreeMap<String, Vec<u8>>) -> Self {
        for (path, bytes) in payload {
            if let Some(cue) = path
                .strip_prefix("assets/audio/")
                .and_then(|n| n.strip_suffix(".wav"))
                .filter(|n| !n.is_empty() && !n.contains('/'))
            {
                self.overrides
                    .insert(cue.to_string(), Arc::from(bytes.as_slice()));
            }
        }
        self
    }

    /// `audio_play`: built-in cues and package-defined cues are accepted.
    pub fn play(&self, cue: &str) -> Result<(), UnknownCue> {
        let sound = self.overrides.get(cue).cloned();
        if sound.is_none() && !BUILT_IN_CUES.contains(&cue) {
            return Err(UnknownCue(cue.to_string()));
        }
        self.sink.play(cue, sound);
        Ok(())
    }
}

/// Tone sequence for a built-in cue: `(frequency Hz, duration ms)`; frequency 0 is silence.
#[must_use]
pub fn built_in_tones(cue: &str) -> &'static [(f32, u64)] {
    match cue {
        "pass" => &[(880.0, 90), (0.0, 30), (1320.0, 140)],
        "fail" => &[(220.0, 220), (0.0, 60), (220.0, 320)],
        "warn" => &[(660.0, 150), (0.0, 80), (660.0, 150)],
        _ => &[(990.0, 120)],
    }
}

#[cfg(feature = "audio-rodio")]
mod rodio_sink {
    use std::io::Cursor;
    use std::sync::Arc;
    use std::sync::{Mutex, mpsc};
    use std::time::Duration;

    use rodio::Source as _;

    use super::{AudioSink, built_in_tones};

    type Command = (String, Option<Arc<[u8]>>);

    /// Plays through the default output device on a dedicated thread (`rodio`, D-11).
    #[derive(Debug)]
    pub struct RodioSink {
        tx: Mutex<mpsc::Sender<Command>>,
    }

    impl RodioSink {
        /// Opens the default output device. Fails when the machine has no audio device.
        pub fn open() -> Result<Self, String> {
            let (tx, rx) = mpsc::channel::<Command>();
            let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
            std::thread::Builder::new()
                .name("gembarq-audio".into())
                .spawn(move || {
                    let device = match rodio::DeviceSinkBuilder::open_default_sink() {
                        Ok(d) => {
                            let _ = ready_tx.send(Ok(()));
                            d
                        }
                        Err(e) => {
                            let _ = ready_tx.send(Err(e.to_string()));
                            return;
                        }
                    };
                    let mut current: Option<rodio::Player> = None;
                    while let Ok((cue, sound)) = rx.recv() {
                        if let Some(p) = current.take() {
                            p.stop();
                        }
                        let player = rodio::Player::connect_new(device.mixer());
                        let decoded = sound.and_then(|bytes| {
                            rodio::Decoder::new(Cursor::new(bytes.to_vec())).ok()
                        });
                        if let Some(d) = decoded {
                            player.append(d);
                        } else {
                            for &(freq, ms) in built_in_tones(&cue) {
                                let amp = if freq > 0.0 { 0.25 } else { 0.0 };
                                player.append(
                                    rodio::source::SineWave::new(freq.max(1.0))
                                        .take_duration(Duration::from_millis(ms))
                                        .amplify(amp),
                                );
                            }
                        }
                        current = Some(player);
                    }
                })
                .map_err(|e| e.to_string())?;
            ready_rx
                .recv()
                .map_err(|_| "audio thread exited".to_string())??;
            Ok(Self { tx: Mutex::new(tx) })
        }
    }

    impl AudioSink for RodioSink {
        fn play(&self, cue: &str, sound: Option<Arc<[u8]>>) {
            let _ = self
                .tx
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .send((cue.to_string(), sound));
        }
    }
}

#[cfg(feature = "audio-rodio")]
pub use rodio_sink::RodioSink;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn built_ins_and_overrides() {
        let sink = Arc::new(NullSink::default());
        let mut payload = BTreeMap::new();
        payload.insert("assets/audio/pass.wav".to_string(), vec![1, 2, 3]);
        payload.insert("assets/audio/door.wav".to_string(), vec![4]);
        payload.insert("assets/img/pass.wav".to_string(), vec![5]);
        let svc = AudioService::new(sink.clone()).with_package_assets(&payload);
        svc.play("pass").unwrap();
        svc.play("fail").unwrap();
        svc.play("door").unwrap();
        assert_eq!(svc.play("siren"), Err(UnknownCue("siren".into())));
        assert_eq!(
            sink.played(),
            vec![
                ("pass".to_string(), true),
                ("fail".to_string(), false),
                ("door".to_string(), true)
            ]
        );
        for cue in BUILT_IN_CUES {
            assert!(!built_in_tones(cue).is_empty());
        }
    }
}
