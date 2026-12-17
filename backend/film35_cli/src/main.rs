use std::env;
use std::fs::File;
use std::io::BufWriter;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail};
use image::codecs::jpeg::JpegEncoder;
use image::{ExtendedColorType, ImageEncoder};
use spektrafilm_io::border::{FilmFormat, add_strip_rgb8};
use spektrafilm_io::film35::Strip;

fn parse_frame_number(raw: &str) -> u32 {
    let digits: String = raw
        .trim()
        .chars()
        .skip_while(|c| !c.is_ascii_digit())
        .take_while(|c| c.is_ascii_digit())
        .collect();
    if digits.is_empty() {
        12
    } else {
        digits.parse::<u32>().unwrap_or(12)
    }
}

fn main() -> Result<()> {
    let args: Vec<String> = env::args().skip(1).collect();
    let mut input: Option<PathBuf> = None;
    let mut output: Option<PathBuf> = None;
    let mut frame = String::from("12");
    let mut stock = String::from("generic");
    let mut data_dir = env::var("FILM35_DATA_DIR").unwrap_or_else(|_| "/opt/film35/data".into());

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "-o" | "--output" => {
                i += 1;
                output = Some(PathBuf::from(args.get(i).context("missing value for -o")?));
            }
            "--frame" => {
                i += 1;
                frame = args.get(i).context("missing value for --frame")?.clone();
            }
            "--stock" => {
                i += 1;
                stock = args.get(i).context("missing value for --stock")?.clone();
            }
            "--data-dir" => {
                i += 1;
                data_dir = args.get(i).context("missing value for --data-dir")?.clone();
            }
            val if !val.starts_with('-') && input.is_none() => {
                input = Some(PathBuf::from(val));
            }
            other => bail!("unknown argument: {other}"),
        }
        i += 1;
    }

    let input_path = input.context("usage: film35 <input> -o <output> --frame <N> --stock <ID>")?;
    let output_path = output.context("missing -o <output>")?;

    let rgb = image::open(&input_path)
        .with_context(|| format!("opening input image {}", input_path.display()))?
        .to_rgb8();
    let (w, h) = rgb.dimensions();
    let format = FilmFormat::of(w, h).unwrap_or(FilmFormat::Full);

    let mut strip = Strip::load(Path::new(&data_dir), &stock, format)
        .with_context(|| format!("loading negs film35 material from {data_dir}"))?;
    strip.frame = parse_frame_number(&frame);

    let (out_rgb, cw, ch) = add_strip_rgb8(rgb.as_raw(), w, h, &strip);

    let out_file = BufWriter::new(
        File::create(&output_path)
            .with_context(|| format!("creating output JPEG {}", output_path.display()))?,
    );
    JpegEncoder::new_with_quality(out_file, 96).write_image(
        &out_rgb,
        cw,
        ch,
        ExtendedColorType::Rgb8,
    )?;

    Ok(())
}
