/// A seeded generator of numbers from 0 up to but not including 1 (Mulberry32), drawing the same
/// numbers as the TypeScript engine's `mulberry32` for the same seed.
pub struct Mulberry32 {
    state: u32,
}

impl Mulberry32 {
    pub fn new(seed: u32) -> Self {
        Mulberry32 { state: seed }
    }

    pub fn draw(&mut self) -> f64 {
        self.state = self.state.wrapping_add(0x6d2b79f5);
        let state = self.state;
        let mut t = (state ^ (state >> 15)).wrapping_mul(1 | state);
        t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
        f64::from(t ^ (t >> 14)) / 4294967296.0
    }
}
