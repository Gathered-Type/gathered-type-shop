//! Preparing the supplied cover art for a slot.
use std::path::Path;

use fast_image_resize::{images::Image as FirImage, FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer};
use image::{ImageReader, Limits, Rgb, RgbImage};
use serde::Serialize;

use crate::Error;

/// Cover art resized to the size it appears in the mockup (RGB8).
pub struct Art {
    w: usize,
    h: usize,
    px: Vec<u8>,
}

impl Art {
    /// Bilinear sample at cover coordinates (u, v) in [0, 1], as 0..1 RGB.
    #[inline]
    pub fn sample(&self, u: f32, v: f32) -> [f32; 3] {
        let x = (u * self.w as f32 - 0.5).clamp(0.0, (self.w - 1) as f32);
        let y = (v * self.h as f32 - 0.5).clamp(0.0, (self.h - 1) as f32);
        let (x0, y0) = (x as usize, y as usize);
        let (x1, y1) = ((x0 + 1).min(self.w - 1), (y0 + 1).min(self.h - 1));
        let (fx, fy) = (x - x0 as f32, y - y0 as f32);
        let p = |xx: usize, yy: usize, c: usize| self.px[(yy * self.w + xx) * 3 + c] as f32 * (1.0 / 255.0);
        let mut out = [0.0; 3];
        for (c, o) in out.iter_mut().enumerate() {
            let top = p(x0, y0, c) * (1.0 - fx) + p(x1, y0, c) * fx;
            let bottom = p(x0, y1, c) * (1.0 - fx) + p(x1, y1, c) * fx;
            *o = top * (1.0 - fy) + bottom * fy;
        }
        out
    }
}

/// Loads an image as RGB, refusing decodes larger than about 300 MB.
pub fn load_rgb(path: &Path) -> Result<RgbImage, Error> {
    let mut reader = ImageReader::open(path).map_err(|e| format!("{}: {e}", path.display()))?.with_guessed_format()?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(12_000);
    limits.max_image_height = Some(12_000);
    limits.max_alloc = Some(300 * 1024 * 1024);
    reader.limits(limits);
    Ok(reader.decode()?.into_rgb8())
}

/// Mean luminance, its standard deviation, and mean colourfulness of a line of pixels.
fn line_stats<'a>(px: impl Iterator<Item = &'a Rgb<u8>>) -> (f32, f32, f32) {
    let (mut n, mut sum, mut sq, mut colour) = (0.0f32, 0.0f32, 0.0f32, 0.0f32);
    for p in px {
        let [r, g, b] = p.0.map(|v| v as f32);
        let y = 0.299 * r + 0.587 * g + 0.114 * b;
        n += 1.0;
        sum += y;
        sq += y * y;
        colour += r.max(g).max(b) - r.min(g).min(b);
    }
    let mean = sum / n;
    (mean, (sq / n - mean * mean).max(0.0).sqrt(), colour / n)
}

/// How many lines to drop at one edge of a trimmed cover to get past a drop
/// shadow: shadow lines are flat and grey, and the cover starts after the
/// largest step among them. A first cover line blended with the shadow
/// (anti-aliasing) is dropped too. `line(k)` is the k-th line inward from the
/// edge. Returns 0 without a shadow.
fn past_shadow(line: impl Fn(u32) -> (f32, f32, f32), reach: u32) -> u32 {
    let mut best: Option<(f32, u32)> = None;
    let mut here = line(0);
    for k in 0..reach {
        let (mean, spread, colour) = here;
        if spread > 8.0 || colour > 12.0 {
            break; // not a flat grey line, so not shadow
        }
        let next = line(k + 1);
        let step = (mean - next.0).abs();
        if best.is_none_or(|(s, _)| step > s) {
            best = Some((step, k));
        }
        here = next;
    }
    match best {
        Some((step, k)) if step > 40.0 => {
            let blended = (line(k + 1).0 - line(k + 2).0).abs() > 8.0;
            k + if blended { 2 } else { 1 }
        }
        _ => 0,
    }
}

/// Removes a plain white margin (and any drop shadow in it) around a cover,
/// such as a cover exported or photographed on white. Only trims when the
/// content has a solid edge, so a white cover whose title starts low, or a
/// coloured border that is part of the design, is left alone.
pub fn trim(img: RgbImage) -> (RgbImage, Option<[u32; 4]>) {
    let (w, h) = img.dimensions();
    if w < 16 || h < 16 {
        return (img, None);
    }
    let bg = *img.get_pixel(0, 0);
    if bg.0.iter().any(|&v| v < 225) {
        return (img, None);
    }
    let near = |p: &Rgb<u8>| (0..3).all(|c| (p[c] as i32 - bg[c] as i32).abs() <= 24);
    if ![(w - 1, 0), (0, h - 1), (w - 1, h - 1)].iter().all(|&(x, y)| near(img.get_pixel(x, y))) {
        return (img, None);
    }
    let off_row = |y: u32, l: u32, r: u32| (l..r).filter(|&x| !near(img.get_pixel(x, y))).count() as u32;
    let off_col = |x: u32, t: u32, b: u32| (t..b).filter(|&y| !near(img.get_pixel(x, y))).count() as u32;
    let (mut t, mut b, mut l, mut r) = (0, h, 0, w);
    while t < h && off_row(t, 0, w) <= w / 100 {
        t += 1;
    }
    while b > t && off_row(b - 1, 0, w) <= w / 100 {
        b -= 1;
    }
    while l < w && off_col(l, 0, h) <= h / 100 {
        l += 1;
    }
    while r > l && off_col(r - 1, 0, h) <= h / 100 {
        r -= 1;
    }
    if (t, b, l, r) == (0, h, 0, w) || b <= t + 16 || r <= l + 16 || (r - l) * (b - t) < w * h / 4 {
        return (img, None);
    }
    // Step each edge inward past a faint shadow until it meets a solid edge
    // (most of the line differs from the margin); give up otherwise.
    let solid = |n: u32, of: u32| n * 10 >= of * 6;
    let reach = (w.min(h) / 50).max(3).min((b - t) / 4).min((r - l) / 4);
    let mut edges = true;
    for _ in 0..reach {
        if solid(off_row(t, l, r), r - l) {
            break;
        }
        t += 1;
    }
    edges &= solid(off_row(t, l, r), r - l);
    for _ in 0..reach {
        if solid(off_row(b - 1, l, r), r - l) {
            break;
        }
        b -= 1;
    }
    edges &= solid(off_row(b - 1, l, r), r - l);
    for _ in 0..reach {
        if solid(off_col(l, t, b), b - t) {
            break;
        }
        l += 1;
    }
    edges &= solid(off_col(l, t, b), b - t);
    for _ in 0..reach {
        if solid(off_col(r - 1, t, b), b - t) {
            break;
        }
        r -= 1;
    }
    edges &= solid(off_col(r - 1, t, b), b - t);
    if !edges {
        return (img, None);
    }
    // A drop shadow under the cover reads as solid lines too: skip it.
    let row = |y: u32| line_stats((l..r).map(|x| img.get_pixel(x, y)));
    let (t, b) = (t + past_shadow(|k| row(t + k), reach), b - past_shadow(|k| row(b - 1 - k), reach));
    let col = |x: u32| line_stats((t..b).map(|y| img.get_pixel(x, y)));
    let (l, r) = (l + past_shadow(|k| col(l + k), reach), r - past_shadow(|k| col(r - 1 - k), reach));
    let cropped = image::imageops::crop_imm(&img, l, t, r - l, b - t).to_image();
    (cropped, Some([l, t, r, b]))
}

/// What fitting did to the artwork.
#[derive(Serialize, Default, Clone, Debug)]
pub struct FitNote {
    /// Source pixels used, after any crop.
    pub source: [u32; 2],
    /// Share of the artwork cut off to fit the slot's shape, in percent.
    pub cropped_percent: f64,
    /// The artwork is smaller than it appears, so it will look soft.
    pub low_resolution: bool,
}

/// Samples the complete artwork into the baked slot. The scene transform then
/// adapts the photographed book to the front cover's original proportions.
pub fn fit(cover: RgbImage, w: u32, h: u32) -> Result<(Art, FitNote), Error> {
    let (cw, ch) = (cover.width() as f64, cover.height() as f64);
    let note = FitNote {
        source: [cw as u32, ch as u32],
        cropped_percent: 0.0,
        low_resolution: ch < h as f64 * 0.75,
    };
    let src = FirImage::from_vec_u8(cover.width(), cover.height(), cover.into_raw(), PixelType::U8x3)?;
    let mut dst = FirImage::new(w, h, PixelType::U8x3);
    let opts = ResizeOptions::new()
        .resize_alg(ResizeAlg::Convolution(FilterType::Lanczos3));
    Resizer::new().resize(&src, &mut dst, &opts)?;
    drop(src);
    Ok((Art { w: w as usize, h: h as usize, px: dst.into_vec() }, note))
}

/// A plain spine when none is supplied: the median colour of the cover's left edge.
pub fn spine_from(cover: &RgbImage) -> Art {
    let strip = (cover.width() / 40).max(2).min(cover.width());
    let mut chans: [Vec<u8>; 3] = Default::default();
    for y in (0..cover.height()).step_by(3) {
        for x in 0..strip {
            let p = cover.get_pixel(x, y);
            for c in 0..3 {
                chans[c].push(p[c]);
            }
        }
    }
    let colour = chans.map(|mut v| {
        v.sort_unstable();
        v[v.len() / 2]
    });
    Art { w: 1, h: 1, px: colour.to_vec() }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn white(w: u32, h: u32) -> RgbImage {
        RgbImage::from_pixel(w, h, Rgb([255, 255, 255]))
    }

    fn fill(img: &mut RgbImage, x0: u32, y0: u32, x1: u32, y1: u32, c: [u8; 3]) {
        for y in y0..y1 {
            for x in x0..x1 {
                img.put_pixel(x, y, Rgb(c));
            }
        }
    }

    #[test]
    fn trims_a_white_margin_and_the_drop_shadow_under_the_cover() {
        let mut img = white(400, 500);
        fill(&mut img, 80, 60, 320, 440, [120, 20, 30]);
        // Grey shadow fading from 205 to 250 below the cover, as in a shop export.
        for k in 0..12u32 {
            let v = (205 + k * 4) as u8;
            fill(&mut img, 80, 440 + k, 320, 441 + k, [v, v, v]);
        }
        let (out, bounds) = trim(img);
        assert_eq!(bounds, Some([80, 60, 320, 440]));
        assert_eq!(out.dimensions(), (240, 380));
        assert!(out.pixels().all(|p| p.0 == [120, 20, 30]));
    }

    #[test]
    fn leaves_white_covers_and_coloured_borders_alone() {
        // A white cover: title text in the middle, no solid edge.
        let mut cover = white(400, 600);
        fill(&mut cover, 120, 200, 280, 240, [40, 40, 40]);
        assert_eq!(trim(cover).1, None);
        // A red border that is part of the design.
        let mut framed = RgbImage::from_pixel(400, 600, Rgb([150, 20, 20]));
        fill(&mut framed, 40, 40, 360, 560, [230, 200, 120]);
        assert_eq!(trim(framed).1, None);
    }

    #[test]
    fn fit_keeps_all_artwork_for_the_proportional_scene() {
        let (_, near) = fit(white(650, 1000), 66, 100).unwrap();
        assert_eq!(near.cropped_percent, 0.0);
        let (_, square) = fit(white(1000, 1000), 65, 100).unwrap();
        assert_eq!(square.source,[1000,1000]);
        assert_eq!(square.cropped_percent, 0.0);
        let (_, small) = fit(white(300, 400), 300, 1000).unwrap();
        assert!(small.low_resolution);
    }

    #[test]
    fn spine_takes_the_left_edge_colour() {
        let mut cover = RgbImage::from_pixel(400, 600, Rgb([200, 200, 200]));
        fill(&mut cover, 0, 0, 30, 600, [10, 80, 160]);
        assert_eq!(spine_from(&cover).sample(0.5, 0.5), [10.0 / 255.0, 80.0 / 255.0, 160.0 / 255.0]);
    }
}
