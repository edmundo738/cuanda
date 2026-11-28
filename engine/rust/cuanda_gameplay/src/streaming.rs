//! Planeador determinístico de setores manuais para o mundo de 60 km² (10 km × 6 km).
//! Nota: a divisão em setores serve apenas para organização e streaming de desempenho —
//! NUNCA para geração procedural do mapa.

use crate::CuandaSectorCoord;

pub const GRID_COLS_X: i32 = 10; // 10 km (X: -5000 .. +5000 m)
pub const GRID_ROWS_Z: i32 = 6;  //  6 km (Z: -3000 .. +3000 m)
pub const SECTOR_SIZE_M: f32 = 1000.0;

pub fn world_to_sector(world_x: f32, world_z: f32) -> CuandaSectorCoord {
    let sx = ((world_x + 5000.0) / SECTOR_SIZE_M).floor() as i32;
    let sz = ((world_z + 3000.0) / SECTOR_SIZE_M).floor() as i32;
    let in_bounds = if (0..GRID_COLS_X).contains(&sx) && (0..GRID_ROWS_Z).contains(&sz) {
        1
    } else {
        0
    };
    CuandaSectorCoord {
        sector_x: sx,
        sector_z: sz,
        in_bounds,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_origin_and_out_of_bounds() {
        let origin = world_to_sector(0.0, 0.0);
        assert_eq!(origin.sector_x, 5);
        assert_eq!(origin.sector_z, 3);
        assert_eq!(origin.in_bounds, 1);

        let ocean = world_to_sector(-5100.0, 0.0);
        assert_eq!(ocean.in_bounds, 0);
    }
}
