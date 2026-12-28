//! The picture's tests, which `lib.rs` takes in with `#[cfg(test)] mod tests;`. Each names the
//! test of the game archive plan it is.
//!
//! They read the sprites from their files, as the sprite script wrote them, and compare the
//! picture with what the browser drew: no color and no size here comes from the drawing code.
//! Where a tile's center falls on half a pixel, the picture may round it either way.

use std::collections::BTreeSet;
use std::fs;
use std::io::Cursor;
use std::path::PathBuf;

use serde_json::{Value, json};
use spirecrown_engine::{DEFAULT_TEAM, GameState, Placement, Side, UnitType, create_game};

use super::{Canvas, Index, hit_points, render};

/// A decoded PNG of 8 bits a sample, with or without alpha.
struct Image {
    width: i64,
    height: i64,
    color: png::ColorType,
    pixels: Vec<u8>,
}

impl Image {
    fn decode(bytes: &[u8]) -> Image {
        let mut decoder = png::Decoder::new(Cursor::new(bytes));
        decoder.set_transformations(png::Transformations::EXPAND);
        let mut reader = decoder.read_info().expect("the bytes are a PNG");
        let mut pixels = vec![0; reader.output_buffer_size().expect("the PNG fits in memory")];
        let frame = reader.next_frame(&mut pixels).expect("the PNG decodes");
        assert_eq!(frame.bit_depth, png::BitDepth::Eight);
        assert!(
            matches!(frame.color_type, png::ColorType::Rgb | png::ColorType::Rgba),
            "{:?}",
            frame.color_type
        );
        pixels.truncate(frame.buffer_size());
        Image {
            width: i64::from(frame.width),
            height: i64::from(frame.height),
            color: frame.color_type,
            pixels,
        }
    }

    /// The pixel's samples, or none outside the image.
    fn at(&self, x: i64, y: i64) -> Option<&[u8]> {
        if x < 0 || y < 0 || x >= self.width || y >= self.height {
            return None;
        }
        let samples = self.color.samples();
        let start = usize::try_from(y * self.width + x).ok()? * samples;
        self.pixels.get(start..start + samples)
    }

    /// The pixel's red, green, and blue.
    fn rgb(&self, x: i64, y: i64) -> Option<[u8; 3]> {
        self.at(x, y)
            .map(|samples| [samples[0], samples[1], samples[2]])
    }

    /// Whether the pixel is in the image and hides what is under it.
    fn opaque(&self, x: i64, y: i64) -> bool {
        self.at(x, y)
            .is_some_and(|samples| samples.get(3).is_none_or(|&alpha| alpha == 255))
    }

    /// Every pixel's red, green, and blue, row by row.
    fn colors(&self) -> Vec<u8> {
        self.pixels
            .chunks(self.color.samples())
            .flat_map(|samples| &samples[..3])
            .copied()
            .collect()
    }
}

/// A sprite's place in the atlas, and the pixel of the atlas that sits on a tile's center.
struct Sprite {
    x: i64,
    y: i64,
    w: i64,
    h: i64,
    ax: i64,
    ay: i64,
}

impl Sprite {
    /// Whether the sprite has an opaque pixel this far from its anchor.
    fn covers(&self, atlas: &Image, dx: i64, dy: i64) -> bool {
        let (x, y) = (self.ax + dx, self.ay + dy);
        (self.x..self.x + self.w).contains(&x)
            && (self.y..self.y + self.h).contains(&y)
            && atlas.opaque(x, y)
    }
}

fn sprite_file(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("sprites")
        .join(name)
}

fn read(name: &str) -> Vec<u8> {
    fs::read(sprite_file(name)).unwrap_or_else(|error| panic!("sprites/{name}: {error}"))
}

/// `sprites.json`, as the sprite script wrote it.
fn index() -> Value {
    serde_json::from_slice(&read("sprites.json")).expect("sprites.json is JSON")
}

fn number(value: &Value) -> f64 {
    value
        .as_f64()
        .unwrap_or_else(|| panic!("{value} is not a number"))
}

fn whole(value: &Value) -> i64 {
    value
        .as_i64()
        .unwrap_or_else(|| panic!("{value} is not a whole number"))
}

fn sprite(index: &Value, name: &str) -> Sprite {
    let entry = &index["sprites"][name];
    assert!(entry.is_object(), "sprites.json has no sprite {name}");
    Sprite {
        x: whole(&entry["x"]),
        y: whole(&entry["y"]),
        w: whole(&entry["w"]),
        h: whole(&entry["h"]),
        ax: whole(&entry["ax"]),
        ay: whole(&entry["ay"]),
    }
}

/// A color of `sprites.json`, "#rrggbbaa", which must be opaque to be compared with a pixel.
fn color(value: &Value) -> [u8; 3] {
    let text = value.as_str().expect("a color is a string");
    let digits = text.strip_prefix('#').expect("a color starts with #");
    assert_eq!(digits.len(), 8, "{text} is not #rrggbbaa");
    let byte = |at: usize| u8::from_str_radix(&digits[at..at + 2], 16).expect("two hex digits");
    assert_eq!(byte(6), 255, "{text} is not opaque");
    [byte(0), byte(2), byte(4)]
}

fn name_of<T: serde::Serialize>(value: T) -> String {
    serde_json::to_value(value)
        .expect("the value is JSON")
        .as_str()
        .expect("the value is a string")
        .to_string()
}

/// A tile's center in the picture: `origin + scale × place(tile)`, where `place` is `grid.ts`'s.
fn center(index: &Value, x: i32, y: i32) -> (f64, f64) {
    let scale = number(&index["scale"]);
    let left = f64::from((x - y) * 32);
    let top = f64::from((x + y) * 16);
    (
        number(&index["origin"][0]) + scale * left,
        number(&index["origin"][1]) + scale * top,
    )
}

/// The pixels a point may be drawn on: half a pixel rounds either way.
fn pixels_at((x, y): (f64, f64)) -> Vec<(i64, i64)> {
    let mut pixels = Vec::new();
    for px in [x.floor(), x.ceil()] {
        for py in [y.floor(), y.ceil()] {
            let pixel = (px as i64, py as i64);
            if !pixels.contains(&pixel) {
                pixels.push(pixel);
            }
        }
    }
    pixels
}

/// One knight a side, the smallest legal game, whose units the tests replace.
fn duel() -> GameState {
    let knight = [Placement {
        kind: UnitType::Knight,
        x: 5,
        y: 4,
    }];
    create_game(&knight, &knight, Side::North).expect("one knight a side is a legal game")
}

/// A state holding only these units.
fn board(units: Vec<Value>) -> GameState {
    let mut state = serde_json::to_value(duel()).expect("a state is JSON");
    state["units"] = Value::Array(units);
    serde_json::from_value(state).expect("the units are units")
}

/// A knight as `create_game` makes one, on this tile, with `over` laid over it.
fn knight(side: Side, id: &str, x: i32, y: i32, over: Value) -> Value {
    let state = serde_json::to_value(duel()).expect("a state is JSON");
    let mut unit = state["units"]
        .as_array()
        .expect("the units are a list")
        .iter()
        .find(|unit| unit["side"] == name_of(side))
        .expect("each side has a knight")
        .clone();
    unit["id"] = json!(id);
    unit["x"] = json!(x);
    unit["y"] = json!(y);
    for (key, value) in over.as_object().expect("the changes are an object") {
        unit[key] = value.clone();
    }
    unit
}

fn picture(units: Vec<Value>) -> Image {
    Image::decode(&render(&board(units)))
}

/// How many of the sprite's opaque pixels inside `area`, which is given a pixel's place from the
/// sprite's anchor, were compared with the picture's, and how many differ, with the anchor on `at`.
fn compare(
    picture: &Image,
    atlas: &Image,
    sprite: &Sprite,
    at: (i64, i64),
    area: impl Fn(i64, i64) -> bool,
) -> (usize, usize) {
    let (mut compared, mut wrong) = (0, 0);
    for sy in sprite.y..sprite.y + sprite.h {
        for sx in sprite.x..sprite.x + sprite.w {
            let (dx, dy) = (sx - sprite.ax, sy - sprite.ay);
            if sprite.covers(atlas, dx, dy) && area(dx, dy) {
                compared += 1;
                if picture.rgb(at.0 + dx, at.1 + dy) != atlas.rgb(sx, sy) {
                    wrong += 1;
                }
            }
        }
    }
    (compared, wrong)
}

/// Game archive plan, test 1: `render` of the default teams' starting state decodes as RGB,
/// 1200 by 630
#[test]
fn renders_a_1200_by_630_png() {
    let start = create_game(&DEFAULT_TEAM, &DEFAULT_TEAM, Side::North)
        .expect("the default teams are legal");
    let bytes = render(&start);
    let reader = png::Decoder::new(Cursor::new(&bytes))
        .read_info()
        .expect("the picture is a PNG");
    let info = reader.info();
    assert_eq!((info.width, info.height), (1200, 630));
    assert_eq!(info.color_type, png::ColorType::Rgb);
    assert_eq!(info.bit_depth, png::BitDepth::Eight);
    let image = Image::decode(&bytes);
    assert_eq!(image.pixels.len(), 1200 * 630 * 3);
}

/// Game archive plan, test 2: `render` of a state with no units decodes to exactly `board.png`'s
/// RGB pixels
#[test]
fn an_empty_board_is_the_board_picture() {
    let board = Image::decode(&read("board.png"));
    assert_eq!((board.width, board.height), (1200, 630));
    assert!(picture(vec![]).colors() == board.colors());
}

/// Game archive plan, test 3: a north knight on (5, 5) shows the token sprite's own pixels around
/// the middle of its figure, 19 units above the tile's center, where the empty board shows others
#[test]
fn a_unit_is_drawn_at_its_tile() {
    let index = index();
    let atlas = Image::decode(&read("atlas.png"));
    let token = sprite(&index, "knight-north-N");
    let with = picture(vec![knight(
        Side::North,
        "n1",
        5,
        5,
        json!({ "facing": "N" }),
    )]);
    let without = picture(vec![]);
    let middle = (-19.0 * number(&index["scale"])).round() as i64;
    let around = |dx: i64, dy: i64| dx.abs() <= 2 && (dy - middle).abs() <= 2;

    let drawn = pixels_at(center(&index, 5, 5)).into_iter().find(|&at| {
        let (compared, wrong) = compare(&with, &atlas, &token, at, around);
        compared > 0 && wrong == 0
    });
    let (x, y) = drawn.expect("the token's pixels are at the tile's center");
    assert!(token.covers(&atlas, 0, middle));
    assert_ne!(with.rgb(x, y + middle), without.rgb(x, y + middle));
}

/// Game archive plan, test 4: of knights on (5, 5) and (6, 6), the one on (6, 6) is drawn last,
/// whichever comes first in `state.units`
#[test]
fn a_unit_further_forward_is_drawn_over_one_behind() {
    let index = index();
    let atlas = Image::decode(&read("atlas.png"));
    let token = sprite(&index, "knight-north-N");
    let behind = knight(Side::North, "n1", 5, 5, json!({ "facing": "N" }));
    let forward = knight(Side::North, "n2", 6, 6, json!({ "facing": "N" }));

    let bytes = render(&board(vec![behind.clone(), forward.clone()]));
    assert!(bytes == render(&board(vec![forward.clone(), behind.clone()])));
    let both = Image::decode(&bytes);

    // Where the two token sprites are both opaque, the picture has the forward unit's pixel. Two
    // knights' tokens don't reach each other, so this holds whatever the order; it is here for
    // figures that do.
    let overlap_is_forward = pixels_at(center(&index, 6, 6)).into_iter().any(|front| {
        pixels_at(center(&index, 5, 5)).into_iter().any(|back| {
            let under = |dx: i64, dy: i64| {
                token.covers(&atlas, front.0 + dx - back.0, front.1 + dy - back.1)
            };
            compare(&both, &atlas, &token, front, under).1 == 0
        })
    });
    assert!(overlap_is_forward);

    // The forward unit's hit point bar lies across the token behind it, and is drawn over it.
    let scale = number(&index["scale"]);
    let bar = &index["hp"]["bar"];
    let (cx, cy) = center(&index, 6, 6);
    let x = (cx + scale * (number(&bar[0]) + number(&bar[2]) / 2.0)).round() as i64;
    let y = (cy + scale * (number(&bar[1]) + number(&bar[3]) / 2.0)).round() as i64;
    let fill = color(&index["hp"]["north"]["fill"]);
    assert_eq!(both.rgb(x, y), Some(fill));
    assert_ne!(picture(vec![behind]).rgb(x, y), Some(fill));
    assert_eq!(picture(vec![forward]).rgb(x, y), Some(fill));
}

/// Game archive plan, test 5: for a knight at half its hit points, the bar's middle row is
/// fill-colored for `round(14 × scale)` pixels, give or take one, and then track-colored
#[test]
fn the_hit_point_bar_shows_the_hit_points_left() {
    let index = index();
    let scale = number(&index["scale"]);
    let full = knight(Side::North, "n1", 5, 5, json!({}))["hp"]
        .as_i64()
        .expect("a knight has hit points");
    assert_eq!(full % 2, 0);
    let image = picture(vec![knight(
        Side::North,
        "n1",
        5,
        5,
        json!({ "hp": full / 2 }),
    )]);

    let bar = &index["hp"]["bar"];
    let (cx, cy) = center(&index, 5, 5);
    let row = (cy + scale * (number(&bar[1]) + number(&bar[3]) / 2.0)).round() as i64;
    let left = (cx + scale * number(&bar[0])).floor() as i64 - 3;
    let right = (cx + scale * (number(&bar[0]) + number(&bar[2]))).ceil() as i64 + 3;
    let fill = color(&index["hp"]["north"]["fill"]);
    let track = color(&index["hp"]["north"]["track"]);
    assert_ne!(fill, track);

    let colored = |wanted: [u8; 3]| -> Vec<i64> {
        (left..=right)
            .filter(|&x| image.rgb(x, row) == Some(wanted))
            .collect()
    };
    let (filled, tracked) = (colored(fill), colored(track));
    let half = (number(&bar[2]) / 2.0 * scale).round() as i64;
    let rest = (number(&bar[2]) * scale).round() as i64 - half;
    assert!((filled.len() as i64 - half).abs() <= 1, "{filled:?}");
    assert!((tracked.len() as i64 - rest).abs() <= 1, "{tracked:?}");
    assert!(filled.last() < tracked.first(), "{filled:?} {tracked:?}");
    // Each run is unbroken, and at most one blended pixel lies between the two.
    let (first, last) = (filled[0], tracked[tracked.len() - 1]);
    assert!(last - first <= (filled.len() + tracked.len()) as i64);
}

/// The fill is the share of the bar's width that `sprites.json` gives, so a bar drawn wider in the
/// sprites is filled across its new width: here, 40 units at scale 1, half of it for half the hit
/// points
#[test]
fn the_hit_point_fill_follows_the_bar_in_the_sprite_index() {
    let index: Index = serde_json::from_value(json!({
        "scale": 1.0,
        "origin": [0.0, 0.0],
        "hp": {
            "north": { "track": "#000000ff", "fill": "#ffffffff" },
            "south": { "track": "#000000ff", "fill": "#ffffffff" },
            "bar": [-20.0, -10.0, 40.0, 4.0],
        },
        "sprites": {},
    }))
    .expect("the index has every field");
    let full = knight(Side::North, "n1", 0, 0, json!({}))["hp"]
        .as_i64()
        .expect("a knight has hit points");
    let half = json!({ "hp": full / 2 });
    let state = board(vec![knight(Side::North, "n1", 0, 0, half)]);
    let mut canvas = Canvas {
        pixels: vec![128; 100 * 100 * 3],
        width: 100,
        height: 100,
    };
    hit_points(&mut canvas, &index, &state.units[0], (50.0, 50.0));

    let row = &canvas.pixels[(42 * 100 + 30) * 3..(42 * 100 + 70) * 3];
    let count = |color: [u8; 3]| row.chunks(3).filter(|pixel| pixel == &color).count();
    assert_eq!((count([255, 255, 255]), count([0, 0, 0])), (20, 20));
}

/// Game archive plan, test 6: `sprites.json` names a sprite for every unit type, both sides, and
/// each of N, E, S, W, and none, or none alone for a type that never faces, each inside the atlas
#[test]
fn the_sprite_index_has_every_layer() {
    let index = index();
    let atlas = Image::decode(&read("atlas.png"));
    let sides = [Side::North, Side::South].map(name_of);
    let mut layers = BTreeSet::new();
    for kind in UnitType::ALL {
        let facings: &[&str] = if kind.stats().movement > 0 {
            &["N", "E", "S", "W", "none"]
        } else {
            &["none"]
        };
        for side in &sides {
            for facing in facings {
                layers.insert(format!("{}-{side}-{facing}", name_of(kind)));
            }
        }
    }
    let named: BTreeSet<String> = index["sprites"]
        .as_object()
        .expect("sprites.json lists its sprites by name")
        .keys()
        .cloned()
        .collect();
    assert_eq!(named, layers);

    for name in &layers {
        let Sprite { x, y, w, h, .. } = sprite(&index, name);
        assert!(x >= 0 && y >= 0 && w > 0 && h > 0, "{name}");
        assert!(x + w <= atlas.width && y + h <= atlas.height, "{name}");
    }
}

/// Game archive plan, test 7: `board.png` and `atlas.png` together are under 250 KB
#[test]
fn the_sprites_stay_small() {
    let size = |name: &str| {
        fs::metadata(sprite_file(name))
            .unwrap_or_else(|error| panic!("sprites/{name}: {error}"))
            .len()
    };
    assert!(size("board.png") + size("atlas.png") < 250_000);
}
