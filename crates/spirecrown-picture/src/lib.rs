//! The picture a link to a finished game's page shows: the board as the game ended, as a PNG the
//! size of the empty board's sprite, which the sprite script draws at protocol's `PICTURE` size.
//!
//! It is put together from sprites that `web/scripts/picture-sprites.ts` drew in Chrome from the
//! board's own drawing code and CSS: the empty board, and for each unit type, side, and facing the
//! unit as the board draws it (its base, its figure, and its facing arrow), laid down back to front
//! as the isometric board stacks them. Only the hit point bar is drawn here, from the colors and
//! geometry the script read, since its width depends on the unit.

use std::collections::HashMap;
use std::io::Cursor;
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use spirecrown_engine::{GameState, Side, UnitState, js_round};
use wasm_bindgen::prelude::*;

/// Half a tile's width and height in the board's user units, as `grid.ts` places tiles.
const HALF_W: f64 = 32.0;
const HALF_H: f64 = 16.0;

#[derive(Deserialize)]
struct Index {
    scale: f64,
    origin: [f64; 2],
    hp: HitPoints,
    sprites: HashMap<String, Sprite>,
}

#[derive(Deserialize)]
struct HitPoints {
    north: BarColors,
    south: BarColors,
    /// The bar's left, top, width, and height in user units from the tile's center.
    bar: [f64; 4],
}

#[derive(Deserialize)]
struct BarColors {
    track: String,
    fill: String,
}

/// A sprite's box in the atlas, and the pixel of the atlas that sits on a tile's center.
#[derive(Deserialize)]
struct Sprite {
    x: usize,
    y: usize,
    w: usize,
    h: usize,
    ax: i64,
    ay: i64,
}

struct Sprites {
    index: Index,
    /// The empty board, RGB, and its size, which is the picture's.
    board: Vec<u8>,
    width: usize,
    height: usize,
    /// Every sprite, RGBA with straight alpha.
    atlas: Vec<u8>,
    atlas_width: usize,
}

/// A PNG's pixels as RGBA, 8 bits a sample, and its width.
fn decode_rgba(bytes: &[u8]) -> (Vec<u8>, usize) {
    let mut decoder = png::Decoder::new(Cursor::new(bytes));
    decoder.set_transformations(png::Transformations::EXPAND);
    let mut reader = decoder.read_info().expect("the sprites are PNGs");
    let size = reader
        .output_buffer_size()
        .expect("the sprites fit in memory");
    let mut pixels = vec![0; size];
    let frame = reader.next_frame(&mut pixels).expect("the sprites decode");
    pixels.truncate(frame.buffer_size());
    let rgba = match frame.color_type {
        png::ColorType::Rgba => pixels,
        png::ColorType::Rgb => pixels
            .chunks(3)
            .flat_map(|rgb| [rgb[0], rgb[1], rgb[2], 255])
            .collect(),
        other => panic!("the sprites are RGB or RGBA, not {other:?}"),
    };
    (rgba, frame.width as usize)
}

fn sprites() -> &'static Sprites {
    static SPRITES: OnceLock<Sprites> = OnceLock::new();
    SPRITES.get_or_init(|| {
        let (board, width) = decode_rgba(include_bytes!("../sprites/board.png"));
        let (atlas, atlas_width) = decode_rgba(include_bytes!("../sprites/atlas.png"));
        Sprites {
            index: serde_json::from_slice(include_bytes!("../sprites/sprites.json"))
                .expect("sprites.json is the sprite index"),
            height: board.len() / 4 / width,
            width,
            board: board
                .chunks(4)
                .flat_map(|rgba| [rgba[0], rgba[1], rgba[2]])
                .collect(),
            atlas,
            atlas_width,
        }
    })
}

/// "#rrggbbaa" as its four samples.
fn rgba(color: &str) -> [u8; 4] {
    let digits = color.trim_start_matches('#');
    let sample = |at: usize| u8::from_str_radix(&digits[at..at + 2], 16).unwrap_or(255);
    [sample(0), sample(2), sample(4), sample(6)]
}

/// The name serde gives a value, which is the sprites' name for it.
fn name_of<T: Serialize>(value: T) -> String {
    match serde_json::to_value(value) {
        Ok(serde_json::Value::String(name)) => name,
        _ => unreachable!("unit types, sides, and directions serialize as strings"),
    }
}

/// An RGB picture being put together, and its width and height.
struct Canvas {
    pixels: Vec<u8>,
    width: usize,
    height: usize,
}

impl Canvas {
    /// Lays one pixel of straight-alpha color over what is there.
    fn blend(&mut self, x: i64, y: i64, [r, g, b, a]: [u8; 4]) {
        let (Ok(x), Ok(y)) = (usize::try_from(x), usize::try_from(y)) else {
            return;
        };
        if x >= self.width || y >= self.height || a == 0 {
            return;
        }
        let at = (y * self.width + x) * 3;
        let alpha = u32::from(a);
        for (under, over) in self.pixels[at..at + 3].iter_mut().zip([r, g, b]) {
            *under =
                ((u32::from(over) * alpha + u32::from(*under) * (255 - alpha) + 127) / 255) as u8;
        }
    }

    /// Lays a sprite with its anchor on this pixel.
    fn sprite(&mut self, sprites: &Sprites, sprite: &Sprite, (x, y): (i64, i64)) {
        for row in sprite.y..sprite.y + sprite.h {
            for column in sprite.x..sprite.x + sprite.w {
                let at = (row * sprites.atlas_width + column) * 4;
                let pixel = [0, 1, 2, 3].map(|sample| sprites.atlas[at + sample]);
                self.blend(
                    x + column as i64 - sprite.ax,
                    y + row as i64 - sprite.ay,
                    pixel,
                );
            }
        }
    }

    /// Fills the pixels whose centers lie in the rectangle from `(left, top)` to `(right, bottom)`.
    fn rectangle(&mut self, [left, top, right, bottom]: [f64; 4], color: [u8; 4]) {
        let first = |edge: f64| (edge - 0.5).ceil() as i64;
        for y in first(top)..first(bottom) {
            for x in first(left)..first(right) {
                self.blend(x, y, color);
            }
        }
    }
}

/// Where a unit's tile's center falls in the picture.
fn center(index: &Index, unit: &UnitState) -> (f64, f64) {
    let left = f64::from(unit.x - unit.y) * HALF_W;
    let top = f64::from(unit.x + unit.y) * HALF_H;
    (
        index.origin[0] + index.scale * left,
        index.origin[1] + index.scale * top,
    )
}

/// The hit point bar over a unit, if its type has hit points: the track, then the fill over it.
fn hit_points(canvas: &mut Canvas, index: &Index, unit: &UnitState, (cx, cy): (f64, f64)) {
    let max = unit.kind.stats().hp;
    if max == 0 {
        return;
    }
    let colors = match unit.side {
        Side::North => &index.hp.north,
        Side::South => &index.hp.south,
    };
    // The fill's width is rounded in user units, as `grid.ts` rounds it, and a living unit keeps
    // at least one, so that its bar never reads as empty.
    let [left, top, width, height] = index.hp.bar;
    let filled = if unit.hp > 0 {
        js_round(width * f64::from(unit.hp) / f64::from(max)).max(1.0)
    } else {
        0.0
    };
    let [left, top, width, height, filled] =
        [left, top, width, height, filled].map(|length| length * index.scale);
    let (left, top) = (cx + left, cy + top);
    let bottom = top + height;
    canvas.rectangle([left, top, left + width, bottom], rgba(&colors.track));
    canvas.rectangle([left, top, left + filled, bottom], rgba(&colors.fill));
}

/// The board as the game ended, as a PNG.
pub fn render(state: &GameState) -> Vec<u8> {
    let sprites = sprites();
    let index = &sprites.index;
    let mut canvas = Canvas {
        pixels: sprites.board.clone(),
        width: sprites.width,
        height: sprites.height,
    };

    let mut units: Vec<&UnitState> = state.units.iter().collect();
    units.sort_by_key(|unit| (unit.x + unit.y, unit.x));
    for unit in units {
        let (cx, cy) = center(index, unit);
        let anchor = (cx.round() as i64, cy.round() as i64);
        let facing = unit.facing.map_or_else(|| "none".to_string(), name_of);
        let name = format!("{}-{}-{facing}", name_of(unit.kind), name_of(unit.side));
        if let Some(sprite) = index.sprites.get(&name) {
            canvas.sprite(sprites, sprite, anchor);
        }
        hit_points(&mut canvas, index, unit, (cx, cy));
    }

    let mut bytes = Vec::new();
    let size = |length: usize| u32::try_from(length).expect("the board's sprite fits a PNG");
    let mut encoder = png::Encoder::new(&mut bytes, size(canvas.width), size(canvas.height));
    encoder.set_color(png::ColorType::Rgb);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_compression(png::Compression::Fast);
    encoder
        .write_header()
        .and_then(|mut writer| writer.write_image_data(&canvas.pixels))
        .expect("a PNG is written to memory");
    bytes
}

/// The picture of a final state given as a plain JavaScript value.
#[wasm_bindgen]
pub fn picture(state: JsValue) -> Result<Vec<u8>, JsError> {
    let state: GameState = serde_wasm_bindgen::from_value(state)?;
    Ok(render(&state))
}

#[cfg(test)]
mod tests;
