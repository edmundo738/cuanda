//! Simulação de necessidades vitais e tensão psicológica (inspirado em life-sim + horror psicológico).

use crate::CuandaNeeds;

pub fn initial_needs() -> CuandaNeeds {
    CuandaNeeds {
        energy: 100.0,
        hunger: 88.0,
        hydration: 92.0,
        health: 100.0,
        mental_calm: 100.0,
    }
}

pub fn tick_needs(needs: &mut CuandaNeeds, dt_seconds: f32, is_sprinting: bool) {
    let dt = dt_seconds.clamp(0.0, 1.0);
    if is_sprinting {
        needs.energy = (needs.energy - 1.8 * dt).clamp(0.0, 100.0);
    } else {
        needs.energy = (needs.energy + 0.65 * dt).clamp(0.0, 100.0);
    }
    needs.hunger = (needs.hunger - 0.03 * dt).clamp(0.0, 100.0);
    needs.hydration = (needs.hydration - 0.05 * dt).clamp(0.0, 100.0);

    // Desidratação ou fome extrema reduzem saúde lentamente
    if needs.hunger <= 5.0 || needs.hydration <= 5.0 {
        needs.health = (needs.health - 0.25 * dt).clamp(0.0, 100.0);
    }
}
