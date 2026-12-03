//! Sistema de consequências legais e reputação em Cúanda.

pub const MAX_WANTED_LEVEL: u8 = 5;

pub fn record_offense(current_wanted: u8, severity: u8, reputation: i32) -> (u8, i32) {
    let next_wanted = current_wanted.saturating_add(severity).min(MAX_WANTED_LEVEL);
    let next_rep = (reputation - i32::from(severity) * 5).clamp(-100, 100);
    (next_wanted, next_rep)
}

pub fn fine_for_wanted_level(level: u8) -> i64 {
    match level {
        0 => 0,
        1 => 5_000,
        2 => 15_000,
        3 => 40_000,
        4 => 100_000,
        _ => 250_000,
    }
}
