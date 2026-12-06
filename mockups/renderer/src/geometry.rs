//! Cover placement: (u, v) on the cover <-> output pixels.
//!
//! The same math as `mockups/bake/bake.py`, which checks it against
//! Photoshop's own rendering of each template.
use crate::pack::Geometry;

pub struct Surface {
    geometry: Geometry,
    inverse_h: [f64; 9],
}

/// Where an output pixel lands on a surface.
#[derive(Clone, Copy, Debug)]
pub struct Hit {
    /// Distance in output pixels from the surface (0 inside it).
    pub distance: f64,
    /// Cover coordinates, clamped to the cover.
    pub u: f64,
    pub v: f64,
    /// Unclamped solution, to seed the next pixel's search.
    pub seed: (f64, f64),
}

#[inline]
pub(crate) fn project(h: &[f64; 9], x: f64, y: f64) -> (f64, f64) {
    let w = h[6] * x + h[7] * y + h[8];
    ((h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w)
}

pub(crate) fn invert(m: &[f64; 9]) -> [f64; 9] {
    let [a, b, c, d, e, f, g, h, i] = *m;
    let det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    let k = 1.0 / det;
    [
        (e * i - f * h) * k,
        (c * h - b * i) * k,
        (b * f - c * e) * k,
        (f * g - d * i) * k,
        (a * i - c * g) * k,
        (c * d - a * f) * k,
        (d * h - e * g) * k,
        (b * g - a * h) * k,
        (a * e - b * d) * k,
    ]
}

#[inline]
fn bern(t: f64) -> [f64; 4] {
    let s = 1.0 - t;
    [s * s * s, 3.0 * t * s * s, 3.0 * t * t * s, t * t * t]
}

#[inline]
fn dbern(t: f64) -> [f64; 4] {
    let s = 1.0 - t;
    [-3.0 * s * s, 3.0 * s * s - 6.0 * t * s, 6.0 * t * s - 3.0 * t * t, 3.0 * t * t]
}

/// Σ_i Σ_j bv[i] bu[j] P[i][j]
#[inline]
fn patch(mesh: &[[f64; 2]; 16], bu: &[f64; 4], bv: &[f64; 4]) -> (f64, f64) {
    let (mut x, mut y) = (0.0, 0.0);
    for i in 0..4 {
        for j in 0..4 {
            let w = bv[i] * bu[j];
            x += w * mesh[i * 4 + j][0];
            y += w * mesh[i * 4 + j][1];
        }
    }
    (x, y)
}

impl Surface {
    pub fn new(geometry: Geometry) -> Surface {
        let h = match geometry {
            Geometry::Homography { h } | Geometry::Bezier { h, .. } => h,
        };
        Surface { geometry, inverse_h: invert(&h) }
    }

    pub fn forward(&self, u: f64, v: f64) -> (f64, f64) {
        match &self.geometry {
            Geometry::Homography { h } => project(h, u, v),
            Geometry::Bezier { mesh, .. } => patch(mesh, &bern(u), &bern(v)),
        }
    }

    /// The (u, v) that maps to (x, y), unclamped. For a warp this is Newton's
    /// method, seeded by a neighbouring pixel's answer when one is given.
    pub fn inverse(&self, x: f64, y: f64, seed: Option<(f64, f64)>) -> (f64, f64) {
        let mesh = match &self.geometry {
            Geometry::Homography { .. } => return project(&self.inverse_h, x, y),
            Geometry::Bezier { mesh, .. } => mesh,
        };
        let (mut u, mut v) = seed.unwrap_or_else(|| project(&self.inverse_h, x, y));
        for _ in 0..12 {
            u = u.clamp(-0.5, 1.5);
            v = v.clamp(-0.5, 1.5);
            let (bu, bv, du, dv) = (bern(u), bern(v), dbern(u), dbern(v));
            let (sx, sy) = patch(mesh, &bu, &bv);
            let (ux, uy) = patch(mesh, &du, &bv);
            let (vx, vy) = patch(mesh, &bu, &dv);
            let (rx, ry) = (x - sx, y - sy);
            let mut det = ux * vy - uy * vx;
            if det.abs() < 1e-9 {
                det = 1e-9;
            }
            let (step_u, step_v) = ((rx * vy - ry * vx) / det, (ux * ry - uy * rx) / det);
            u += step_u;
            v += step_v;
            if step_u.abs() + step_v.abs() < 1e-12 {
                break;
            }
        }
        (u, v)
    }

    /// Locates an output pixel centre on this surface. A seed from a
    /// neighbouring pixel speeds up a warp's search; if the seeded search does
    /// not land on the surface, it is repeated from the corners' estimate.
    pub fn hit(&self, x: f64, y: f64, seed: Option<(f64, f64)>) -> Hit {
        let first = self.attempt(x, y, seed);
        if seed.is_some() && first.distance > 1e-6 {
            let fresh = self.attempt(x, y, None);
            if fresh.distance < first.distance {
                return fresh;
            }
        }
        first
    }

    fn attempt(&self, x: f64, y: f64, seed: Option<(f64, f64)>) -> Hit {
        let (u, v) = self.inverse(x, y, seed);
        let (cu, cv) = (u.clamp(0.0, 1.0), v.clamp(0.0, 1.0));
        // Mapping the clamped answer forward again measures how far outside the
        // cover the pixel is, and rejects a search that wandered off.
        let (fx, fy) = self.forward(cu, cv);
        Hit { distance: (fx - x).hypot(fy - y), u: cu, v: cv, seed: (u, v) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn homography(src: [(f64, f64); 4], dst: [(f64, f64); 4]) -> [f64; 9] {
        // Solve the 8x8 system with h[8] = 1 by Gaussian elimination.
        let mut a = [[0.0f64; 9]; 8];
        for k in 0..4 {
            let ((x, y), (u, v)) = (src[k], dst[k]);
            a[2 * k] = [x, y, 1.0, 0.0, 0.0, 0.0, -u * x, -u * y, u];
            a[2 * k + 1] = [0.0, 0.0, 0.0, x, y, 1.0, -v * x, -v * y, v];
        }
        for c in 0..8 {
            let p = (c..8).max_by(|&i, &j| a[i][c].abs().total_cmp(&a[j][c].abs())).unwrap();
            a.swap(c, p);
            for r in 0..8 {
                if r != c {
                    let f = a[r][c] / a[c][c];
                    for k in c..9 {
                        a[r][k] -= f * a[c][k];
                    }
                }
            }
        }
        let mut h = [0.0; 9];
        for r in 0..8 {
            h[r] = a[r][8] / a[r][r];
        }
        h[8] = 1.0;
        h
    }

    const UNIT: [(f64, f64); 4] = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)];

    #[test]
    fn homography_round_trips_and_measures_outside_distance() {
        let h = homography(UNIT, [(100.0, 50.0), (420.0, 60.0), (430.0, 560.0), (95.0, 540.0)]);
        let s = Surface::new(Geometry::Homography { h });
        let (x, y) = s.forward(0.3, 0.7);
        let hit = s.hit(x, y, None);
        assert!((hit.u - 0.3).abs() < 1e-9 && (hit.v - 0.7).abs() < 1e-9 && hit.distance < 1e-6);
        // 10 px left of the left edge's midpoint.
        let (ex, ey) = s.forward(0.0, 0.5);
        assert!((s.hit(ex - 10.0, ey, None).distance - 10.0).abs() < 0.2);
    }

    #[test]
    fn bezier_inverse_matches_forward_inside_a_warp() {
        // A gently bowed page: the middle columns bulge right by 12 px.
        let mut mesh = [[0.0; 2]; 16];
        for i in 0..4 {
            for j in 0..4 {
                let bulge = if j == 1 || j == 2 { 12.0 } else { 0.0 };
                mesh[i * 4 + j] = [50.0 + j as f64 * 100.0 + bulge, 40.0 + i as f64 * 150.0];
            }
        }
        let h = homography(UNIT, [(50.0, 40.0), (350.0, 40.0), (350.0, 490.0), (50.0, 490.0)]);
        let s = Surface::new(Geometry::Bezier { h, mesh });
        let mut seed = None;
        for k in 1..20 {
            let (u, v) = (k as f64 / 20.0, 0.25 + k as f64 / 50.0);
            let (x, y) = s.forward(u, v);
            let hit = s.hit(x, y, seed);
            assert!((hit.u - u).abs() < 1e-7 && (hit.v - v).abs() < 1e-7, "{k}: {hit:?}");
            seed = Some(hit.seed);
        }
        assert!(s.hit(20.0, 200.0, None).distance > 25.0);
        // A seed from a pixel off the page must not mislead the search.
        let (x, y) = s.forward(0.6, 0.4);
        let hit = s.hit(x, y, Some((1.5, -0.5)));
        assert!((hit.u - 0.6).abs() < 1e-7 && (hit.v - 0.4).abs() < 1e-7, "{hit:?}");
    }

    /// A narrow, strongly bent spine like the thick hardcover template's.
    #[test]
    fn narrow_bent_spine_resolves_every_inside_pixel() {
        let mut mesh = [[0.0; 2]; 16];
        let xs = [0.0, 30.0, 45.0, 60.0];
        for i in 0..4 {
            for j in 0..4 {
                let bow = if i == 1 || i == 2 { 6.0 } else { 0.0 };
                mesh[i * 4 + j] = [100.0 + xs[j] + bow * (j as f64 - 1.5).abs(), 50.0 + i as f64 * 400.0];
            }
        }
        let h = homography(UNIT, [(100.0, 50.0), (160.0, 50.0), (160.0, 1250.0), (100.0, 1250.0)]);
        let s = Surface::new(Geometry::Bezier { h, mesh });
        let mut seed = None;
        for row in [80.0, 400.0, 700.0, 1100.0] {
            for x in (90..175).map(|x| x as f64 + 0.5) {
                let hit = s.hit(x, row, seed);
                seed = (hit.distance < 1e-6).then_some(hit.seed);
                let fresh = s.hit(x, row, None);
                assert!((hit.distance - fresh.distance).abs() < 1e-6, "x {x} row {row}: {hit:?} vs {fresh:?}");
                if hit.distance < 1e-6 {
                    assert!((hit.u - fresh.u).abs() < 1e-6 && (hit.v - fresh.v).abs() < 1e-6);
                }
            }
        }
    }
}
