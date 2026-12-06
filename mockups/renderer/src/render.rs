//! Rendering one mockup.
use std::fs::File;
use std::io::BufWriter;
use std::path::Path;
use std::time::Instant;

use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::PngEncoder;
use image::{ExtendedColorType, ImageEncoder};
use serde::Serialize;

use crate::cover::{fit, load_rgb, spine_from, trim, Art, FitNote};
use crate::geometry::{Hit, Surface};
use crate::pack::{Pack, Rows};
use crate::proportions::{PhotoTransform, Proportions};
use crate::Error;

pub struct Request<'a> {
    pub front: &'a Path,
    /// Spine artwork; without it the spine takes the cover's edge colour.
    pub spine: Option<&'a Path>,
    /// Keep the baked book shape exactly (only for comparing with Photoshop).
    pub stretch_only: bool,
    /// JPEG quality; PNG output ignores it.
    pub quality: u8,
}

#[derive(Serialize)]
pub struct Report {
    pub template: String,
    pub width: u32,
    pub height: u32,
    /// The plain margin removed from the front cover: `[x0, y0, x1, y1]` of the source.
    pub trimmed: Option<[u32; 4]>,
    pub front: FitNote,
    /// `None` when the template has no spine.
    pub spine: Option<FitNote>,
    pub spine_generated: bool,
    pub proportions: Option<Proportions>,
    pub ms: u128,
    pub peak_rss_mb: f64,
}

/// Linear interpolation between probe values at sorted `levels`.
#[inline]
pub fn interpolate(levels: &[f32], values: impl Fn(usize) -> f32, c: f32) -> f32 {
    let last = levels.len() - 2;
    let mut k = 0;
    while k < last && c > levels[k + 1] {
        k += 1;
    }
    let t = ((c - levels[k]) / (levels[k + 1] - levels[k])).clamp(0.0, 1.0);
    let (lo, hi) = (values(k), values(k + 1));
    lo + (hi - lo) * t
}

fn peak_rss_mb() -> f64 {
    let mut usage: libc::rusage = unsafe { std::mem::zeroed() };
    unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut usage) };
    // KiB on Linux, bytes on macOS.
    let kib = if cfg!(target_os = "macos") { usage.ru_maxrss as f64 / 1024.0 } else { usage.ru_maxrss as f64 };
    (kib / 1024.0 * 10.0).round() / 10.0
}

fn slot_size(bounds: [f64; 4]) -> (u32, u32) {
    let [x0, y0, x1, y1] = bounds;
    (((x1 - x0).round() as u32).max(8), ((y1 - y0).round() as u32).max(8))
}

pub fn render(pack: &Pack, request: &Request, out: &Path) -> Result<Report, Error> {
    let started = Instant::now();
    let (front_img, trimmed) = trim(load_rgb(request.front)?);
    let front_slot = pack.slots.iter().find(|s| s.name == "front").ok_or("front cover missing")?;
    let source_aspect = front_img.width() as f64 / front_img.height() as f64;
    let transform = if request.stretch_only { None } else { Some(PhotoTransform::new(front_slot.geometry,pack.size,source_aspect,front_slot.aspect)?) };
    let mut front_img = Some(front_img);
    let mut arts: Vec<Option<Art>> = (0..pack.slots.len()).map(|_| None).collect();
    let (mut front_note, mut spine_note, mut spine_generated) = (FitNote::default(), None, false);
    // The spine first, while the front cover can still lend its edge colour.
    let mut order: Vec<usize> = (0..pack.slots.len()).collect();
    order.sort_by_key(|&i| pack.slots[i].name != "spine");
    for i in order {
        let slot = &pack.slots[i];
        let (w, h) = slot_size(slot.bounds);
        if slot.name == "spine" {
            match request.spine {
                Some(path) => {
                    // Printed spines vary in thickness. Preserve the complete
                    // title and publisher mark when fitting the photo's spine.
                    let (art, note) = fit(load_rgb(path)?, w, h)?;
                    arts[i] = Some(art);
                    spine_note = Some(note);
                }
                None => {
                    arts[i] = Some(spine_from(front_img.as_ref().ok_or("front cover missing")?));
                    spine_generated = true;
                    spine_note = Some(FitNote::default());
                }
            }
        } else {
            let img = front_img.take().ok_or("front cover used twice")?;
            let (art, note) = fit(img, w, h)?;
            arts[i] = Some(art);
            front_note = note;
        }
    }
    drop(front_img);

    let surfaces: Vec<Surface> = pack.slots.iter().map(|s| Surface::new(s.geometry)).collect();
    let (rw, rh) = pack.region_size();
    let mut probes: Vec<Rows> = pack.probes.iter().map(|p| Rows::open(&pack.dir.join(p), rw, rh)).collect::<Result<_, _>>()?;
    let mut image = load_rgb(&pack.dir.join(&pack.base))?;
    if image.width() != pack.size || image.height() != pack.size {
        return Err("the base render does not match the pack size".into());
    }
    let [x0, y0, ..] = pack.region;
    let stride = pack.size as usize * 3;
    let buf: &mut [u8] = &mut image;
    let reach = pack.edge_px + 1.0;
    let mut seeds: Vec<Option<(f64, f64)>> = vec![None; surfaces.len()];
    for y in 0..rh {
        for p in probes.iter_mut() {
            p.advance()?;
        }
        seeds.fill(None);
        let py = (y0 as usize + y) as f64 + 0.5;
        for x in 0..rw {
            let px = (x0 as usize + x) as f64 + 0.5;
            let mut best: Option<(usize, Hit)> = None;
            for (i, (slot, surface)) in pack.slots.iter().zip(&surfaces).enumerate() {
                let [bx0, by0, bx1, by1] = slot.bounds;
                if px < bx0 - reach || px > bx1 + reach || py < by0 - reach || py > by1 + reach {
                    continue;
                }
                let hit = surface.hit(px, py, seeds[i]);
                // Only an answer on the surface makes a good seed for the next pixel.
                seeds[i] = (hit.distance < 1e-6).then_some(hit.seed);
                // Earlier slots win ties: they are on top in the template.
                if best.is_none_or(|(_, b)| hit.distance < b.distance - 0.01) {
                    best = Some((i, hit));
                }
            }
            let o = (y0 as usize + y) * stride + (x0 as usize + x) * 3;
            let Some((i, hit)) = best.filter(|(_, hit)| hit.distance <= pack.edge_px) else {
                // Not on a cover: the base, which a colour correction covers
                // here too (the bake leaves the region uncorrected).
                if let Some(post) = &pack.post {
                    let rgb = post.apply([0, 1, 2].map(|ch| buf[o + ch] as f32));
                    for ch in 0..3 {
                        buf[o + ch] = rgb[ch].round().clamp(0.0, 255.0) as u8;
                    }
                }
                continue;
            };
            let c = arts[i].as_ref().unwrap().sample(hit.u as f32, hit.v as f32);
            let mut rgb = [0.0f32; 3];
            for ch in 0..3 {
                // Level 0 is the base itself.
                let base = buf[o + ch] as f32;
                let at = |k: usize| if k == 0 { base } else { probes[k - 1].row[x * 3 + ch] as f32 };
                rgb[ch] = interpolate(&pack.levels, at, c[ch]);
            }
            if let Some(post) = &pack.post {
                rgb = post.apply(rgb);
            }
            for ch in 0..3 {
                buf[o + ch] = rgb[ch].round().clamp(0.0, 255.0) as u8;
            }
        }
    }
    drop(probes);
    drop(arts);

    if let Some(transform) = &transform {
        if (source_aspect / front_slot.aspect - 1.0).abs() > 1e-9 {
            image = transform.apply(&image);
        }
    }

    let file = BufWriter::new(File::create(out).map_err(|e| format!("{}: {e}", out.display()))?);
    let (w, h) = image.dimensions();
    match out.extension().and_then(|e| e.to_str()) {
        Some("png") => PngEncoder::new(file).write_image(&image, w, h, ExtendedColorType::Rgb8)?,
        Some("jpg" | "jpeg") => JpegEncoder::new_with_quality(file, request.quality).write_image(&image, w, h, ExtendedColorType::Rgb8)?,
        _ => return Err("write the mockup as .jpg or .png".into()),
    }
    Ok(Report {
        template: pack.id.clone(),
        width: w,
        height: h,
        trimmed,
        front: front_note,
        spine: spine_note,
        spine_generated,
        proportions: transform.map(|t| t.report),
        ms: started.elapsed().as_millis(),
        peak_rss_mb: peak_rss_mb(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgb, RgbImage};
    use std::path::PathBuf;

    #[test]
    fn interpolates_between_probe_levels() {
        let levels = [0.0, 0.5, 1.0];
        let values = [10.0, 110.0, 160.0];
        let at = |k: usize| values[k];
        assert_eq!(interpolate(&levels, at, 0.0), 10.0);
        assert_eq!(interpolate(&levels, at, 0.25), 60.0);
        assert_eq!(interpolate(&levels, at, 0.75), 135.0);
        assert_eq!(interpolate(&levels, at, 1.0), 160.0);
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("bookmock-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// A 64 px scene: grey ground, a flat 20x30 cover slot multiplied by a
    /// 50% shadow on its right half (base = black slot, probe = white slot).
    #[test]
    fn renders_a_tiny_pack_end_to_end() {
        let dir = scratch("pack");
        let mut base = RgbImage::from_pixel(64, 64, Rgb([200, 200, 200]));
        let mut probe = RgbImage::new(24, 34);
        for y in 0..34 {
            for x in 0..24 {
                let (gx, gy) = (20 + x, 15 + y);
                let inside = (22..42).contains(&gx) && (17..47).contains(&gy);
                let white = if gx >= 32 { 128 } else { 255 };
                probe.put_pixel(x, y, if inside { Rgb([white, white, white]) } else { *base.get_pixel(gx, gy) });
                if inside {
                    base.put_pixel(gx, gy, Rgb([0, 0, 0]));
                }
            }
        }
        base.save(dir.join("base.png")).unwrap();
        probe.save(dir.join("probe-1.png")).unwrap();
        let h = [20.0, 0.0, 22.0, 0.0, 30.0, 17.0, 0.0, 0.0, 1.0];
        std::fs::write(
            dir.join("pack.json"),
            serde_json::json!({
                "id": "tiny", "size": 64, "region": [20, 15, 44, 49], "levels": [0.0, 1.0],
                "base": "base.png", "probes": ["probe-1.png"], "edge_px": 1.0,
                "slots": [{"name": "front", "aspect": 20.0 / 30.0, "bounds": [22.0, 17.0, 42.0, 47.0],
                           "geometry": {"kind": "homography", "h": h}}]
            })
            .to_string(),
        )
        .unwrap();
        let cover = RgbImage::from_pixel(200, 300, Rgb([40, 120, 220]));
        cover.save(dir.join("cover.png")).unwrap();
        let pack = Pack::load(&dir).unwrap();
        let request = Request { front: &dir.join("cover.png"), spine: None, stretch_only: false, quality: 90 };
        let report = render(&pack, &request, &dir.join("out.png")).unwrap();
        assert_eq!((report.width, report.height, report.trimmed), (64, 64, None));
        let out = image::open(dir.join("out.png")).unwrap().into_rgb8();
        assert_eq!(out.get_pixel(5, 5).0, [200, 200, 200]); // ground untouched
        assert_eq!(out.get_pixel(25, 30).0, [40, 120, 220]); // lit half shows the cover
        let shaded = out.get_pixel(38, 30).0; // shadowed half: cover x 128/255
        assert_eq!(shaded, [20, 60, 110]);
        // Entire tall, square and wide covers stay visible. The photographed
        // book changes proportions rather than cropping the coloured corners.
        for (width,height) in [(100,400),(200,200),(300,200)] {
            let cover=RgbImage::from_fn(width,height,|x,y|Rgb(match (x<width/2,y<height/2) {
                (true,true)=>[220,40,40],(false,true)=>[40,220,40],
                (false,false)=>[40,40,220],(true,false)=>[220,220,40],
            }));
            cover.save(dir.join("cover.png")).unwrap();
            let report=render(&pack,&request,&dir.join("out.png")).unwrap();
            assert_eq!(report.front.source,[width,height]);
            assert_eq!(report.front.cropped_percent,0.0);
            let [a,b,_,d]=report.proportions.unwrap().front_quad;
            assert!(((b[0]-a[0])/(d[1]-a[1])-width as f64/height as f64).abs()<1e-9);
            let out=image::open(dir.join("out.png")).unwrap().into_rgb8();
            for (u,v,expected) in [(0.2,0.2,[220,40,40]),(0.8,0.2,[20,110,20]),(0.8,0.8,[20,20,110]),(0.2,0.8,[220,220,40])] {
                let x=(a[0]+u*(b[0]-a[0])+v*(d[0]-a[0])) as u32;
                let y=(a[1]+u*(b[1]-a[1])+v*(d[1]-a[1])) as u32;
                let actual=out.get_pixel(x,y).0;
                assert!(actual.iter().zip(expected).all(|(&a,b)|(a as i32-b).abs()<=2),"{width}x{height}: {actual:?} != {expected:?}");
            }
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
}
