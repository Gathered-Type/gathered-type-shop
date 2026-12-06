//! Change the photographed book's width in its cover plane. Applying the same
//! transform to the finished scene keeps the cover, book edges and shadow joined.
use image::{Rgb, RgbImage};
use serde::Serialize;
use crate::{geometry::{invert, project}, pack::Geometry, Error};

fn multiply(a: [f64; 9], b: [f64; 9]) -> [f64; 9] {
    std::array::from_fn(|i| (0..3).map(|k| a[i / 3 * 3 + k] * b[k * 3 + i % 3]).sum())
}

#[derive(Serialize)]
pub struct Proportions {
    pub source_aspect: f64,
    pub template_aspect: f64,
    pub front_quad: [[f64; 2]; 4],
}

pub struct PhotoTransform {
    inverse: [f64; 9],
    pub report: Proportions,
}

impl PhotoTransform {
    pub fn new(geometry: Geometry, size: u32, source_aspect: f64, template_aspect: f64) -> Result<Self, Error> {
        let h = match geometry { Geometry::Homography { h } | Geometry::Bezier { h, .. } => h };
        let ratio = source_aspect / template_aspect;
        if !ratio.is_finite() || ratio <= 0.0 { return Err("invalid cover proportions".into()); }
        // Width changes about the cover's centre; height stays in the original
        // plane. H preserves the template's camera perspective.
        let width = [ratio, 0.0, (1.0 - ratio) / 2.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
        let scene = multiply(multiply(h, width), invert(&h));
        let edge = size as f64;
        let corners = [(0.0, 0.0), (edge, 0.0), (edge, edge), (0.0, edge)];
        let denominators = corners.map(|(x,y)| scene[6]*x + scene[7]*y + scene[8]);
        // A projective horizon inside the picture has no finite fitted image.
        if denominators.iter().any(|v| !v.is_finite() || v.abs() < 1e-8 || v.signum() != denominators[0].signum()) {
            return Err("cover proportions are too extreme for this photo style".into());
        }
        let points = corners.map(|(x,y)| project(&scene,x,y));
        let x0 = points.iter().map(|p|p.0).fold(f64::INFINITY, f64::min);
        let y0 = points.iter().map(|p|p.1).fold(f64::INFINITY, f64::min);
        let x1 = points.iter().map(|p|p.0).fold(f64::NEG_INFINITY, f64::max);
        let y1 = points.iter().map(|p|p.1).fold(f64::NEG_INFINITY, f64::max);
        let scale = (edge / (x1-x0)).min(edge / (y1-y0));
        let frame = [scale,0.0,(edge-scale*(x0+x1))/2.0,0.0,scale,(edge-scale*(y0+y1))/2.0,0.0,0.0,1.0];
        let forward = multiply(frame,scene);
        let quad = [(0.0,0.0),(1.0,0.0),(1.0,1.0),(0.0,1.0)].map(|(u,v)|{
            let (x,y)=project(&h,u,v); let (x,y)=project(&forward,x,y); [x,y]
        });
        Ok(Self { inverse:invert(&forward), report:Proportions {source_aspect,template_aspect,front_quad:quad} })
    }

    pub fn apply(&self, image: &RgbImage) -> RgbImage {
        let (w,h)=image.dimensions();
        RgbImage::from_fn(w,h,|x,y| {
            let (sx,sy)=project(&self.inverse,x as f64+0.5,y as f64+0.5);
            if !sx.is_finite() || !sy.is_finite() { return *image.get_pixel(0,0); }
            // Extend the template's background at the outside of the fitted
            // scene. Books and their shadows remain inside the original frame.
            let sx=(sx-0.5).clamp(0.0,w as f64-1.0);
            let sy=(sy-0.5).clamp(0.0,h as f64-1.0);
            let x0=sx.floor() as u32; let y0=sy.floor() as u32;
            let x1=(x0+1).min(w-1); let y1=(y0+1).min(h-1);
            let dx=sx-x0 as f64; let dy=sy-y0 as f64;
            let a=image.get_pixel(x0,y0); let b=image.get_pixel(x1,y0);
            let c=image.get_pixel(x0,y1); let d=image.get_pixel(x1,y1);
            Rgb(std::array::from_fn(|ch| ((a[ch] as f64*(1.0-dx)+b[ch] as f64*dx)*(1.0-dy)+(c[ch] as f64*(1.0-dx)+d[ch] as f64*dx)*dy).round().clamp(0.0,255.0) as u8))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn frontal() -> Geometry { Geometry::Homography {h:[80.0,0.0,60.0,0.0,120.0,40.0,0.0,0.0,1.0]} }
    #[test]
    fn changes_the_book_shape_to_the_original_cover_without_cutting_the_picture() {
        for aspect in [0.25, 0.6, 1.0, 2.0] {
            let transform=PhotoTransform::new(frontal(),200,aspect,2.0/3.0).unwrap();
            let [a,b,_,d]=transform.report.front_quad;
            assert!(((b[0]-a[0])/(d[1]-a[1])-aspect).abs()<1e-10);
            assert!(transform.report.front_quad.iter().flatten().all(|v|*v>=0.0 && *v<=200.0));
        }
    }
    #[test]
    fn matching_proportions_leave_the_scene_pixels_unchanged() {
        let transform=PhotoTransform::new(frontal(),200,2.0/3.0,2.0/3.0).unwrap();
        let image=RgbImage::from_fn(200,200,|x,y|Rgb([x as u8,y as u8,170]));
        assert_eq!(transform.apply(&image),image);
    }
}
