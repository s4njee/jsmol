/*
 * calibration.ts — where the hydration-shell model is calibrated, and what it
 * does either side of that point (backlog3 1.8).
 *
 * This lives on its own because two places need it and they must not drift: the
 * force field, which applies the ramp, and the sidebar, which has to tell the
 * user that a temperature they just dialled in is extrapolation. Duplicating
 * the constants would let the slider claim one calibration while the model used
 * another.
 *
 * The model has exactly one calibration point: 300 K. The wells are fixed
 * accelerations, so at 300 K their depth is comparable to the thermal energy
 * and a shell forms. Above it, well depth is ramped down linearly to a floor at
 * 1200 K, so heating thins the shell rather than only reordering it. Below it
 * the ramp is clamped — thermal motion falls but the wells stay at full depth,
 * which over-stabilises the shell rather than freezing it correctly.
 */

/** The one temperature the model was tuned at, K. */
export const T_REF = 300;
/** Upper end of the melt ramp, K — above this the wells sit at the floor. */
export const T_MELT = 1200;
/** Residual well depth at and beyond T_MELT, as a fraction of the 300 K depth. */
export const BIND_FLOOR = 0.15;

/**
 * Well-depth multiplier at temperature T: 1 at the reference, falling linearly
 * to BIND_FLOOR at T_MELT, clamped both ways. The floor is deliberate — the
 * layer against the protein is partly packing-limited, so even a fully melted
 * shell keeps a sparse contact layer, and letting the wells reach zero would
 * hand the excluded-volume solver a degenerate force.
 */
export function bindScale(T: number): number {
  const x = Math.min(T_MELT, Math.max(T_REF, T));
  return BIND_FLOOR + ((1 - BIND_FLOOR) * (T_MELT - x)) / (T_MELT - T_REF);
}
