//! bookmock <template-dir> <out.jpg|out.png> --front <cover> [--spine <image>]
//!          [--quality 90] [--fit stretch] [--report]
//!
//! `--report` prints a JSON summary on stdout (what was trimmed or cropped,
//! low-resolution warnings, time and peak memory).
use std::path::PathBuf;
use std::process::ExitCode;

use bookmock::pack::Pack;
use bookmock::render::{render, Request};
use bookmock::Error;

fn run() -> Result<(), Error> {
    let mut args = std::env::args().skip(1);
    let usage = "usage: bookmock <template-dir> <out.jpg|out.png> --front <cover> [--spine <image>] [--quality 90] [--fit stretch] [--report]";
    let template = PathBuf::from(args.next().ok_or(usage)?);
    let out = PathBuf::from(args.next().ok_or(usage)?);
    let (mut front, mut spine, mut quality, mut stretch_only, mut report) = (None, None, 90u8, false, false);
    while let Some(flag) = args.next() {
        let mut value = || args.next().ok_or_else(|| format!("{flag} needs a value"));
        match flag.as_str() {
            "--front" => front = Some(PathBuf::from(value()?)),
            "--spine" => spine = Some(PathBuf::from(value()?)),
            "--quality" => quality = value()?.parse::<u8>().ok().filter(|q| (1..=100).contains(q)).ok_or("--quality is 1-100")?,
            "--fit" => stretch_only = value()? == "stretch",
            "--report" => report = true,
            _ => return Err(format!("unknown option {flag}\n{usage}").into()),
        }
    }
    let front = front.ok_or(usage)?;
    let pack = Pack::load(&template)?;
    let request = Request { front: &front, spine: spine.as_deref(), stretch_only, quality };
    let summary = render(&pack, &request, &out)?;
    if report {
        println!("{}", serde_json::to_string(&summary)?);
    } else {
        eprintln!("{}: {}x{} in {} ms, peak RSS {} MB", out.display(), summary.width, summary.height, summary.ms, summary.peak_rss_mb);
    }
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("bookmock: {e}");
            ExitCode::FAILURE
        }
    }
}
