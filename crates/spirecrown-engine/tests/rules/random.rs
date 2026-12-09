//! The generator and the rounding the opponent depends on, against the TypeScript engine's.

use spirecrown_engine::{Mulberry32, js_round};

/// The first ten numbers `mulberry32(seed)` gives in TypeScript.
const FIRST_TEN: [(u32, [f64; 10]); 3] = [
    (
        1,
        [
            0.6270739405881613,
            0.002735721180215478,
            0.5274470399599522,
            0.9810509674716741,
            0.9683778982143849,
            0.281103502959013,
            0.6128388606011868,
            0.7207431411370635,
            0.425796952098608,
            0.9948229456786066,
        ],
    ),
    (
        12345,
        [
            0.9797282677609473,
            0.3067522644996643,
            0.484205421525985,
            0.817934412509203,
            0.5094283693470061,
            0.34747186047025025,
            0.07375754183158278,
            0.7663964673411101,
            0.9968264393974096,
            0.8250224851071835,
        ],
    ),
    (
        3735928559,
        [
            0.9413696140982211,
            0.26719574979506433,
            0.772033357527107,
            0.35816076025366783,
            0.47554167779162526,
            0.8382313968613744,
            0.11277393717318773,
            0.3172087538987398,
            0.08845077874138951,
            0.24492621840909123,
        ],
    ),
];

/// What `Math.round` gives in JavaScript: halves round up, negative ones toward zero.
const ROUNDED: [(f64, f64); 13] = [
    (0.5, 1.0),
    (1.5, 2.0),
    (2.5, 3.0),
    (-0.5, 0.0),
    (-1.5, -1.0),
    (-2.5, -2.0),
    (0.49999999999999994, 0.0),
    (-0.4, 0.0),
    (2.4999, 2.0),
    (-2.5001, -3.0),
    (16.5, 17.0),
    (-16.5, -16.0),
    (100.5, 101.0),
];

/// Mulberry32 gives the TypeScript generator's first ten numbers for three seeds
#[test]
fn mulberry32_gives_the_typescript_generators_first_ten_numbers_for_three_seeds() {
    for (seed, expected) in FIRST_TEN {
        let mut random = Mulberry32::new(seed);
        let drawn: Vec<f64> = (0..10).map(|_| random.draw()).collect();
        assert_eq!(drawn, expected, "seed {seed}");
    }
}

/// the half-up rounding matches Math.round on halves, negative ones included
#[test]
fn the_half_up_rounding_matches_math_round_on_halves_negative_ones_included() {
    for (value, expected) in ROUNDED {
        assert_eq!(js_round(value), expected, "Math.round({value})");
    }
}
