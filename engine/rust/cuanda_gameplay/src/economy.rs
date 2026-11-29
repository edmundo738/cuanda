//! Economia local de Cúanda em Kwanzas (Kz), protegida contra overflow aritmético.

pub const INITIAL_BALANCE_KZ: i64 = 25_000;

/// Aplica uma transação (positiva = salário/receita, negativa = compra/renda/multa).
/// Retorna `Ok(novo_saldo)` ou `Err(código)`:
/// - `-2`: saldo insuficiente
/// - `-3`: overflow aritmético
pub fn apply_transaction(current_balance: i64, delta_kwanza: i64) -> Result<i64, i32> {
    let next = current_balance.checked_add(delta_kwanza).ok_or(-3)?;
    if next < 0 {
        return Err(-2);
    }
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_overdraft_and_overflow() {
        assert_eq!(apply_transaction(10_000, -3_000), Ok(7_000));
        assert_eq!(apply_transaction(10_000, -10_001), Err(-2));
        assert_eq!(apply_transaction(i64::MAX, 1), Err(-3));
    }
}
