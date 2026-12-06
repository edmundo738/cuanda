/**
 * CÚANDA RING RACERS — PHASE B: CHAMPIONSHIP RING ARENA (HAND & FINGER STRENGTH DUEL)
 * ====================================================================================
 * Golden Rule preserved 100%:
 *   "1st place ≠ guaranteed victory! The Top-2 racers face off in the Ring using ONLY
 *    hand & finger strength (no cars, no weapons, no power-ups). Whoever reduces the
 *    opponent from 100 HP to 0 HP is crowned the true overall Champion!"
 *
 * Tactical Depth (NOT mindless button mashing):
 *   • Sustained Pressure  (Hold W / Space / RT / A)  — pushes grip balance & deals crush DPS when dominant, costs stamina
 *   • Timed Power Crush   (Tap E / F / X / □ in gold zone) — massive -16 HP hand-twist surge on timing hit; miss wastes stamina
 *   • Brace / Defend      (Hold Shift / B / LB / L1) — cuts incoming pressure 70% & rapidly regenerates stamina
 *   • Exhaustion Window   — emptying stamina triggers brief guard break, rewarding rhythm & stamina control
 */

export function createArenaDuel(firstPlaceRacer, secondPlaceRacer, arenaCenter = [0, 0, -240]) {
  const mkFighter = (racer, side, racePlace) => ({
    id: racer.id,
    name: racer.driverName,
    vehicleName: racer.vehicleName,
    racePlace, // 1 or 2
    isPlayer: Boolean(racer.isPlayer),
    side, // -1 = Left side of contest table, +1 = Right side
    hp: 100,
    maxHp: 100,
    stamina: 100,
    maxStamina: 100,
    exhaustedTimer: 0,
    defending: false,
    pressuring: false,
    strikeCooldown: 0,
    hitFlashTimer: 0,
    poseLean: 0, // visual lean angle driven by grip tension!
    aiDecisionTimer: 0.4,
    aiMode: 'pressure', // 'pressure' | 'defend' | 'wait_timing'
    aiSkill: racePlace === 1 ? 0.84 : 0.80,
    color: side < 0 ? [0.18, 0.72, 0.96] : [0.96, 0.34, 0.24],
  });

  const left = mkFighter(firstPlaceRacer, -1, 1);
  const right = mkFighter(secondPlaceRacer, +1, 2);

  // If the player qualified as 2nd place, still highlight clearly who is Player!
  const playerFighter = left.isPlayer ? left : (right.isPlayer ? right : null);

  return {
    arenaCenter: [...arenaCenter],
    phase: 'intro', // 'intro' -> 'fighting' -> 'ko'
    introTimer: 1.8,
    duelTime: 0,
    fighters: [left, right],
    left,
    right,
    playerFighter,

    // Shared hand-clasp grip balance in [-1.0, +1.0]:
    //   negative -> Left fighter dominates | positive -> Right fighter dominates
    gripBalance: 0,
    gripVelocity: 0,

    // Rhythm / Opportunity Timing Cursor oscillating in [-1, +1]
    // Golden Opportunity Window = |timingCursor| <= timingWindowHalf (0.17)
    timingCursor: -0.9,
    timingDir: 1,
    timingSpeed: 1.45,
    timingWindowHalf: 0.17,

    lastEventText: 'OS 2 MELHORES ENTRARAM NO RINGUE! Prepare as mãos!',
    impactShake: 0,
    winner: null,
    loser: null,
    upsetVictory: false, // true when 2nd place steals the Championship from 1st!
  };
}

/**
 * Step the Championship Arena Physical Strength Duel over `dt` seconds.
 * `playerInput`: { pressure: bool, strikePressed: bool, defend: bool }
 * Optional `forcedRightInput` / `forcedLeftInput` for deterministic automated tests!
 */
export function stepArenaDuel(duel, playerInput = {}, dt = 1 / 60, onEvent = null, testOverrides = null) {
  if (duel.impactShake > 0) duel.impactShake = Math.max(0, duel.impactShake - dt * 3.5);

  if (duel.phase === 'intro') {
    duel.introTimer -= dt;
    if (duel.introTimer <= 0) {
      duel.phase = 'fighting';
      duel.lastEventText = 'LUTA INICIADA! Pressione, defenda e acerte na JANELA DOURADA!';
      onEvent?.('arena_start', {});
    }
    return duel;
  }

  if (duel.phase !== 'fighting') return duel;
  duel.duelTime += dt;

  // Advance oscillating Timing Opportunity Cursor
  duel.timingCursor += duel.timingDir * duel.timingSpeed * dt;
  if (duel.timingCursor >= 1.0) { duel.timingCursor = 1.0; duel.timingDir = -1; }
  if (duel.timingCursor <= -1.0) { duel.timingCursor = -1.0; duel.timingDir = 1; }
  const inGoldenWindow = Math.abs(duel.timingCursor) <= duel.timingWindowHalf;

  // Determine inputs for Left and Right fighters
  const computeAiFighterInput = (f, opp) => {
    f.aiDecisionTimer -= dt;
    if (f.aiDecisionTimer <= 0) {
      f.aiDecisionTimer = 0.45 + ((Math.sin(duel.duelTime * 3.1 + f.side) + 1) * 0.25);
      if (f.stamina < 26 || (opp.pressuring && f.stamina < 48)) f.aiMode = 'defend';
      else if (f.stamina > 45) f.aiMode = 'pressure';
      else f.aiMode = 'wait_timing';
    }
    const wantStrike = inGoldenWindow && f.strikeCooldown <= 0 && f.stamina >= 18 && f.exhaustedTimer <= 0 &&
      Math.abs(duel.timingCursor) <= (duel.timingWindowHalf * (1.15 - f.aiSkill * 0.45));
    return {
      pressure: f.aiMode === 'pressure' && f.stamina > 14,
      defend: f.aiMode === 'defend',
      strikePressed: wantStrike,
    };
  };

  const getInputFor = (f, opp) => {
    if (testOverrides && f.side < 0 && testOverrides.left) return testOverrides.left;
    if (testOverrides && f.side > 0 && testOverrides.right) return testOverrides.right;
    if (f.isPlayer) return playerInput;
    return computeAiFighterInput(f, opp);
  };

  const inL = getInputFor(duel.left, duel.right);
  const inR = getInputFor(duel.right, duel.left);

  // Apply stamina, defense, exhaustion & timed power crushes for each fighter
  const pairs = [[duel.left, duel.right, inL], [duel.right, duel.left, inR]];
  let netForce = 0; // negative favors Left, positive favors Right

  for (const [f, opp, inp] of pairs) {
    if (f.strikeCooldown > 0) f.strikeCooldown = Math.max(0, f.strikeCooldown - dt);
    if (f.hitFlashTimer > 0) f.hitFlashTimer = Math.max(0, f.hitFlashTimer - dt);
    if (f.exhaustedTimer > 0) f.exhaustedTimer = Math.max(0, f.exhaustedTimer - dt);

    const canAct = f.exhaustedTimer <= 0;
    f.defending = Boolean(inp.defend) && canAct;
    f.pressuring = Boolean(inp.pressure) && canAct && !f.defending && f.stamina > 2;

    if (f.defending) {
      // Tactical Brace: recovers stamina quickly & resists enemy push!
      f.stamina = Math.min(f.maxStamina, f.stamina + 34.0 * dt);
      netForce += f.side * 0.42; // defensive anchor
    } else if (f.pressuring) {
      f.stamina = Math.max(0, f.stamina - 22.0 * dt);
      const stamMult = 0.55 + 0.45 * (f.stamina / f.maxStamina);
      netForce += f.side * 1.35 * stamMult;
      if (f.stamina <= 0.5) {
        f.exhaustedTimer = 1.15;
        duel.lastEventText = `⚠️ ${f.name} ficou sem fôlego (Guarda Aberta)!`;
        onEvent?.('exhausted', { fighter: f });
      }
    } else {
      // Neutral stamina recovery
      f.stamina = Math.min(f.maxStamina, f.stamina + 16.0 * dt);
    }

    // Timed Power Crush (Hand & Finger Torque Surge!)
    if (inp.strikePressed && canAct && f.strikeCooldown <= 0) {
      f.strikeCooldown = 0.65;
      if (inGoldenWindow && f.stamina >= 12) {
        f.stamina = Math.max(0, f.stamina - 16);
        const precision = 1.0 - Math.abs(duel.timingCursor) / Math.max(0.01, duel.timingWindowHalf);
        const baseDmg = 14.0 + precision * 7.0; // 14..21 HP on crisp timing!
        const defMult = opp.defending ? 0.42 : (opp.exhaustedTimer > 0 ? 1.35 : 1.0);
        const dmg = baseDmg * defMult;
        opp.hp = Math.max(0, opp.hp - dmg);
        opp.hitFlashTimer = 0.35;
        duel.gripBalance = Math.max(-1, Math.min(1, duel.gripBalance + f.side * 0.34));
        duel.impactShake = 1.0;
        duel.lastEventText = opp.defending
          ? `🛡️ ${opp.name} absorveu o golpe de ${f.name} (-${dmg.toFixed(0)} HP)!`
          : `💥 GOLPE DE FORÇA de ${f.name}! (-${dmg.toFixed(0)} HP em ${opp.name}!)`;
        onEvent?.('power_crush', { attacker: f, victim: opp, damage: dmg, blocked: opp.defending });
      } else {
        // Missed timing window -> wastes stamina and loses grip slightly!
        f.stamina = Math.max(0, f.stamina - 14);
        duel.gripBalance = Math.max(-1, Math.min(1, duel.gripBalance - f.side * 0.14));
        duel.lastEventText = `❌ ${f.name} errou o timing da janela dourada!`;
        onEvent?.('timing_miss', { fighter: f });
      }
    }
  }

  // Integrate shared Hand-Clasp Grip Balance
  duel.gripVelocity += (netForce * 1.9 - duel.gripVelocity * 4.2) * dt;
  duel.gripBalance = Math.max(-1.0, Math.min(1.0, duel.gripBalance + duel.gripVelocity * dt));

  // Sustained Grip Dominance deals continuous crush damage to the pushed-back fighter!
  if (duel.gripBalance < -0.45) {
    // Left dominates Right
    const intensity = (Math.abs(duel.gripBalance) - 0.45) / 0.55;
    const defMult = duel.right.defending ? 0.30 : 1.0;
    const dps = (6.0 + intensity * 14.0) * defMult;
    duel.right.hp = Math.max(0, duel.right.hp - dps * dt);
  } else if (duel.gripBalance > 0.45) {
    // Right dominates Left
    const intensity = (Math.abs(duel.gripBalance) - 0.45) / 0.55;
    const defMult = duel.left.defending ? 0.30 : 1.0;
    const dps = (6.0 + intensity * 14.0) * defMult;
    duel.left.hp = Math.max(0, duel.left.hp - dps * dt);
  }

  // Update visual pose lean for 3D character feedback
  duel.left.poseLean = -duel.gripBalance * 0.42 + (duel.left.pressuring ? 0.15 : 0);
  duel.right.poseLean = duel.gripBalance * 0.42 + (duel.right.pressuring ? 0.15 : 0);

  // Check Victory / KO Condition (HP == 0!)
  if (duel.left.hp <= 0 || duel.right.hp <= 0) {
    duel.phase = 'ko';
    if (duel.left.hp <= 0 && duel.right.hp <= 0) {
      duel.winner = duel.gripBalance <= 0 ? duel.left : duel.right;
    } else {
      duel.winner = duel.left.hp > 0 ? duel.left : duel.right;
    }
    duel.loser = duel.winner === duel.left ? duel.right : duel.left;
    duel.upsetVictory = duel.winner.racePlace === 2;
    duel.lastEventText = duel.upsetVictory
      ? `🏆 VIRADA HISTÓRICA! ${duel.winner.name} (2.º na corrida) VENCEU O RINGUE E É CAMPEÃO ABSOLUTO!`
      : `🏆 ${duel.winner.name} VENCEU A CORRIDA E O RINGUE — CAMPEÃO ABSOLUTO!`;
    onEvent?.('arena_ko', { winner: duel.winner, loser: duel.loser, upsetVictory: duel.upsetVictory });
  }

  return duel;
}
