/// A seeded generator of numbers from 0 up to but not including 1 (Mulberry32), drawing the same
/// numbers as the TypeScript engine's `mulberry32` did for the same seed, which drew the recorded
/// games in `tests/data/`.
pub struct Mulberry32 {
    state: u32,
}

/// What each draw adds to the state.
const STEP: u32 = 0x6d2b79f5;

impl Mulberry32 {
    pub fn new(seed: u32) -> Self {
        Mulberry32 { state: seed }
    }

    /// The generator that `mulberry32` made in JavaScript from any number. Its first draw added
    /// the step to the seed as a float and cut the sum to 32 bits, as `| 0` does, so -1 draws as
    /// 2^32 − 1 does, 2^32 + 7 as 7, and 1.5 as 1.
    pub fn from_number(seed: f64) -> Self {
        Mulberry32::new(uint32(seed + f64::from(STEP)).wrapping_sub(STEP))
    }

    pub fn draw(&mut self) -> f64 {
        self.state = self.state.wrapping_add(STEP);
        let state = self.state;
        let mut t = (state ^ (state >> 15)).wrapping_mul(1 | state);
        t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
        f64::from(t ^ (t >> 14)) / 4294967296.0
    }
}

/// A number cut to 32 bits as JavaScript's `>>> 0` cuts it: whole part, modulo 2^32, and 0 for NaN
/// and the infinities.
fn uint32(number: f64) -> u32 {
    if number.is_finite() {
        // The remainder is a whole number from 0 up to 2^32, so it fits.
        number.trunc().rem_euclid(4294967296.0) as u32
    } else {
        0
    }
}
