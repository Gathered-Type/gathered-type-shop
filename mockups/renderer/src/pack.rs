//! A baked template pack: `pack.json` plus its PNG renders.
use std::fs::File;
use std::io::BufReader;
use std::path::{Path, PathBuf};

use serde::Deserialize;

use crate::Error;

#[derive(Deserialize)]
pub struct Pack {
    pub id: String,
    /// The square output size in pixels.
    pub size: u32,
    /// The cover region `[x0, y0, x1, y1)`; probe renders cover exactly this box.
    pub region: [u32; 4],
    /// Grey levels from 0 to 1. Level 0 is the base itself; `probes[i]` is
    /// the region rendered at `levels[i + 1]`.
    pub levels: Vec<f32>,
    pub base: String,
    pub probes: Vec<String>,
    /// In priority order: where slots overlap, the earlier one is on top.
    pub slots: Vec<Slot>,
    /// Pixels further than this from every slot keep the base.
    pub edge_px: f64,
    /// Optional colour correction for every pixel of the region, applied after
    /// interpolation. The base is already corrected outside the region.
    pub post: Option<Post>,
    #[serde(skip)]
    pub dir: PathBuf,
}

#[derive(Deserialize)]
pub struct Slot {
    /// `front` or `spine`.
    pub name: String,
    /// Width / height of the artwork the slot expects.
    pub aspect: f64,
    /// The slot's on-screen box `[x0, y0, x1, y1]` in output pixels.
    pub bounds: [f64; 4],
    pub geometry: Geometry,
}

/// Maps cover coordinates (u, v) in [0, 1]² to output pixels.
#[derive(Deserialize, Clone, Copy)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Geometry {
    /// A perspective (or flat) placement.
    Homography { h: [f64; 9] },
    /// Photoshop's custom warp: a bicubic Bezier patch. Control points are
    /// row-major (rows run along v, columns along u). `h` maps the patch's
    /// corners and seeds the inverse.
    Bezier { h: [f64; 9], mesh: [[f64; 2]; 16] },
}

#[derive(Deserialize)]
pub struct Post {
    /// rgb-poly2: rows are the terms 1, r, g, b, r², g², b², rg, rb, gb (0..1); columns R, G, B.
    pub coef: [[f32; 3]; 10],
}

impl Post {
    /// Applies the correction to an RGB value in 0..255.
    #[inline]
    pub fn apply(&self, px: [f32; 3]) -> [f32; 3] {
        let [r, g, b] = px.map(|v| v * (1.0 / 255.0));
        let terms = [1.0, r, g, b, r * r, g * g, b * b, r * g, r * b, g * b];
        let mut out = [0.0f32; 3];
        for (t, row) in terms.iter().zip(&self.coef) {
            for c in 0..3 {
                out[c] += t * row[c];
            }
        }
        out.map(|v| v * 255.0)
    }
}

impl Pack {
    pub fn load(dir: &Path) -> Result<Pack, Error> {
        let file = File::open(dir.join("pack.json")).map_err(|e| format!("{}: {e}", dir.join("pack.json").display()))?;
        let mut pack: Pack = serde_json::from_reader(BufReader::new(file))?;
        pack.dir = dir.to_path_buf();
        pack.check()?;
        Ok(pack)
    }

    fn check(&self) -> Result<(), Error> {
        let [x0, y0, x1, y1] = self.region;
        if self.size == 0 || x0 >= x1 || y0 >= y1 || x1 > self.size || y1 > self.size {
            return Err("pack region is outside the image".into());
        }
        let l = &self.levels;
        if l.len() < 2 || l[0] != 0.0 || *l.last().unwrap() != 1.0 || l.windows(2).any(|w| w[1] <= w[0]) {
            return Err("pack levels must rise from 0 to 1".into());
        }
        if self.probes.len() != l.len() - 1 {
            return Err("pack needs one probe render per level above 0".into());
        }
        if self.slots.is_empty() || !self.slots.iter().any(|s| s.name == "front") {
            return Err("pack has no front cover slot".into());
        }
        for (i, s) in self.slots.iter().enumerate() {
            if !matches!(s.name.as_str(), "front" | "spine") || self.slots[..i].iter().any(|t| t.name == s.name) {
                return Err(format!("unexpected slot {:?}", s.name).into());
            }
            if !(s.aspect > 0.05 && s.aspect < 20.0) {
                return Err(format!("slot {} has an invalid aspect", s.name).into());
            }
        }
        Ok(())
    }

    pub fn region_size(&self) -> (usize, usize) {
        let [x0, y0, x1, y1] = self.region;
        ((x1 - x0) as usize, (y1 - y0) as usize)
    }
}

/// Reads a non-interlaced PNG one row at a time, so probe renders never sit
/// in memory whole.
pub struct Rows {
    reader: png::Reader<BufReader<File>>,
    pub row: Vec<u8>,
}

impl Rows {
    pub fn open(path: &Path, width: usize, height: usize) -> Result<Rows, Error> {
        let file = File::open(path).map_err(|e| format!("{}: {e}", path.display()))?;
        let mut decoder = png::Decoder::new(BufReader::new(file));
        // Palette and low-bit-depth files expand to whole bytes; 16-bit stays 16-bit.
        decoder.set_transformations(png::Transformations::EXPAND);
        let reader = decoder.read_info()?;
        let info = reader.info();
        let (color, depth) = reader.output_color_type();
        if info.interlaced || info.width as usize != width || info.height as usize != height
            || color != png::ColorType::Rgb || depth != png::BitDepth::Eight
        {
            return Err(format!("{} is not a {width}x{height} non-interlaced 8-bit RGB PNG", path.display()).into());
        }
        Ok(Rows { reader, row: vec![0; width * 3] })
    }

    pub fn advance(&mut self) -> Result<(), Error> {
        self.reader.read_row(&mut self.row)?.ok_or("PNG ended early")?;
        Ok(())
    }
}
