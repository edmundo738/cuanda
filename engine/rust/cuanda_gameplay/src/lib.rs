//! Módulo Rust da Cúanda Engine — ligado ao núcleo C++20 via C ABI (`cuanda_ffi.h`).
//! Responsabilidades:
//! - Economia em Kwanzas (Kz) protegida contra overflow/saldo negativo;
//! - Simulação de necessidades quotidianas e estado psicológico;
//! - Consequências legais e reputação;
//! - Mapeamento determinístico da grade manual de setores de 60 km² (sem geração procedural).

pub mod economy;
pub mod law;
pub mod needs;
pub mod streaming;

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CuandaNeeds {
    pub energy: f32,
    pub hunger: f32,
    pub hydration: f32,
    pub health: f32,
    pub mental_calm: f32,
}

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CuandaGameplayState {
    pub kwanza_balance: i64,
    pub wanted_level: u8,
    pub reputation: i32,
    pub needs: CuandaNeeds,
}

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CuandaSectorCoord {
    pub sector_x: i32,
    pub sector_z: i32,
    pub in_bounds: u8,
}

#[no_mangle]
pub extern "C" fn cuanda_rust_gameplay_init() -> CuandaGameplayState {
    CuandaGameplayState {
        kwanza_balance: economy::INITIAL_BALANCE_KZ,
        wanted_level: 0,
        reputation: 0,
        needs: needs::initial_needs(),
    }
}

#[no_mangle]
pub unsafe extern "C" fn cuanda_rust_gameplay_tick(
    state: *mut CuandaGameplayState,
    dt_seconds: f32,
    is_sprinting: u8,
) {
    if state.is_null() || dt_seconds <= 0.0 || !dt_seconds.is_finite() {
        return;
    }
    let st = &mut *state;
    needs::tick_needs(&mut st.needs, dt_seconds, is_sprinting != 0);
}

#[no_mangle]
pub unsafe extern "C" fn cuanda_rust_apply_transaction(
    state: *mut CuandaGameplayState,
    delta_kwanza: i64,
) -> i32 {
    if state.is_null() {
        return -1;
    }
    let st = &mut *state;
    match economy::apply_transaction(st.kwanza_balance, delta_kwanza) {
        Ok(new_balance) => {
            st.kwanza_balance = new_balance;
            0
        }
        Err(code) => code,
    }
}

#[no_mangle]
pub extern "C" fn cuanda_rust_world_to_sector(world_x: f32, world_z: f32) -> CuandaSectorCoord {
    streaming::world_to_sector(world_x, world_z)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ffi_lifecycle_and_transactions() {
        let mut st = cuanda_rust_gameplay_init();
        assert_eq!(st.kwanza_balance, 25_000);
        unsafe {
            assert_eq!(cuanda_rust_apply_transaction(&mut st, 10_000), 0);
            assert_eq!(st.kwanza_balance, 35_000);
            assert_ne!(cuanda_rust_apply_transaction(&mut st, -50_000), 0);
            assert_eq!(st.kwanza_balance, 35_000);
            cuanda_rust_gameplay_tick(&mut st, 1.0, 1);
            assert!(st.needs.energy < 100.0);
        }
    }
}
