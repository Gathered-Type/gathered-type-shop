//! Store book mockups from a flat cover.
//!
//! A template pack is baked once from the owner's Photoshop mockup (see
//! `mockups/bake`). It holds the scene with the cover slots filled black
//! (`base.png`), renders of the cover region with the slots filled flat grey
//! at higher levels (`probe-N.png`), and each slot's geometry. To render, each
//! pixel finds where it lies on the cover, samples the cover there, and per
//! channel interpolates between the renders at that colour. That reproduces
//! the template's blend modes, textures, lighting and shadows.
pub mod cover;
pub mod geometry;
pub mod pack;
pub mod render;
pub mod proportions;

pub type Error = Box<dyn std::error::Error + Send + Sync>;
