use std::time::{Duration, SystemTime, UNIX_EPOCH};

use cyberlab_application::domain::Timestamp;
use cyberlab_application::ports::Clock;

/// Heure de la machine.
#[derive(Debug, Clone, Copy, Default)]
pub struct SystemClock;

impl Clock for SystemClock {
    fn now(&self) -> Timestamp {
        // Une machine réglée avant 1970 est lue comme en 1970.
        let elapsed = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or(Duration::ZERO);
        Timestamp::from_ms(0).plus(elapsed)
    }
}
