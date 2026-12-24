//! Managed prize & logo images for the OBS Giveaway Banner (`SQP-081`).
//!
//! Ported from v1 `apps/desktop/src/main/banner-image.ts` with profile
//! isolation:
//! - Only real PNG, JPEG or WebP images are accepted (inspected from magic
//!   bytes and dimension headers, never trusted by filename).
//! - Bounded size (`<= 8 MiB`) and dimensions (`16..=8192 px`, `<= 40 MP`).
//! - Stored content-addressed by lowercase 64-hex SHA-256 (`<sha256>.<ext>`),
//!   written atomically via temp file + rename.
//! - Served by `suit-overlay` ONLY at `/banner-media/{file}` with the `banner`
//!   scope key (`?token=`), never without authentication.

use std::path::{Path, PathBuf};

use base64::Engine as _;
use serde::Serialize;
use sha2::{Digest, Sha256};

/// Maximum accepted image file size (8 MiB, exact v1 parity).
pub const MAX_BANNER_IMAGE_BYTES: usize = 8 * 1024 * 1024;
/// Minimum allowed image width/height in pixels.
pub const MIN_BANNER_IMAGE_SIDE: u32 = 16;
/// Maximum allowed image width/height in pixels.
pub const MAX_BANNER_IMAGE_SIDE: u32 = 8192;
/// Maximum total pixel area (`w * h`), guarding against decompression bombs.
pub const MAX_BANNER_IMAGE_PIXELS: u64 = 40_000_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum BannerImageFormat {
    Png,
    Jpg,
    Webp,
}

impl BannerImageFormat {
    pub fn ext(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpg => "jpg",
            Self::Webp => "webp",
        }
    }

    pub fn content_type(self) -> &'static str {
        match self {
            Self::Png => "image/png",
            Self::Jpg => "image/jpeg",
            Self::Webp => "image/webp",
        }
    }

    pub fn from_ext(ext: &str) -> Option<Self> {
        Some(match ext {
            "png" => Self::Png,
            "jpg" => Self::Jpg,
            "webp" => Self::Webp,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BannerImageHeader {
    pub format: BannerImageFormat,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredBannerImage {
    pub id: String,
    pub format: BannerImageFormat,
    pub width: u32,
    pub height: u32,
    pub bytes: u64,
}

#[derive(Debug, thiserror::Error)]
pub enum BannerImageError {
    #[error("the image is larger than {MAX_BANNER_IMAGE_BYTES} bytes")]
    TooLarge,
    #[error("the file is not a valid PNG, JPEG or WebP image")]
    UnsupportedFormat,
    #[error("the image dimensions are outside {MIN_BANNER_IMAGE_SIDE}..={MAX_BANNER_IMAGE_SIDE}")]
    InvalidDimensions,
    #[error("the image could not be stored: {0}")]
    Io(#[from] std::io::Error),
}

fn read_u16_be(b: &[u8], offset: usize) -> Option<u16> {
    let slice = b.get(offset..offset + 2)?;
    Some(u16::from_be_bytes([slice[0], slice[1]]))
}

fn read_u16_le(b: &[u8], offset: usize) -> Option<u16> {
    let slice = b.get(offset..offset + 2)?;
    Some(u16::from_le_bytes([slice[0], slice[1]]))
}

fn read_u24_le(b: &[u8], offset: usize) -> Option<u32> {
    let slice = b.get(offset..offset + 3)?;
    Some(u32::from(slice[0]) | (u32::from(slice[1]) << 8) | (u32::from(slice[2]) << 16))
}

fn read_u32_be(b: &[u8], offset: usize) -> Option<u32> {
    let slice = b.get(offset..offset + 4)?;
    Some(u32::from_be_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

fn read_u32_le(b: &[u8], offset: usize) -> Option<u32> {
    let slice = b.get(offset..offset + 4)?;
    Some(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

fn parse_png(b: &[u8]) -> Option<BannerImageHeader> {
    const SIG: [u8; 8] = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
    if b.len() < 33 || b.get(0..8) != Some(&SIG) {
        return None;
    }
    if b.get(12..16) != Some(b"IHDR") || read_u32_be(b, 8)? != 13 {
        return None;
    }
    Some(BannerImageHeader {
        format: BannerImageFormat::Png,
        width: read_u32_be(b, 16)?,
        height: read_u32_be(b, 20)?,
    })
}

fn parse_jpg(b: &[u8]) -> Option<BannerImageHeader> {
    if b.len() < 4 || b[0] != 0xFF || b[1] != 0xD8 || b[2] != 0xFF {
        return None;
    }
    let mut o = 2usize;
    while o + 4 <= b.len() {
        if *b.get(o)? != 0xFF {
            return None;
        }
        let mut marker = *b.get(o + 1)?;
        while marker == 0xFF && o + 2 < b.len() {
            o += 1;
            marker = *b.get(o + 1)?;
        }
        o += 2;
        if marker == 0xD8 || marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
            continue;
        }
        if marker == 0xD9 || marker == 0xDA {
            return None;
        }
        let len = usize::from(read_u16_be(b, o)?);
        if len < 2 || o + len > b.len() {
            return None;
        }
        let is_sof = (0xC0..=0xCF).contains(&marker)
            && marker != 0xC4
            && marker != 0xC8
            && marker != 0xCC;
        if is_sof {
            if len < 7 {
                return None;
            }
            return Some(BannerImageHeader {
                format: BannerImageFormat::Jpg,
                width: u32::from(read_u16_be(b, o + 5)?),
                height: u32::from(read_u16_be(b, o + 3)?),
            });
        }
        o += len;
    }
    None
}

fn parse_webp(b: &[u8]) -> Option<BannerImageHeader> {
    if b.len() < 30 || b.get(0..4) != Some(b"RIFF") || b.get(8..12) != Some(b"WEBP") {
        return None;
    }
    match b.get(12..16)? {
        b"VP8 " => {
            if b.get(23..26) != Some(&[0x9D, 0x01, 0x2A]) {
                return None;
            }
            Some(BannerImageHeader {
                format: BannerImageFormat::Webp,
                width: u32::from(read_u16_le(b, 26)? & 0x3FFF),
                height: u32::from(read_u16_le(b, 28)? & 0x3FFF),
            })
        }
        b"VP8L" => {
            if *b.get(20)? != 0x2F {
                return None;
            }
            let bits = read_u32_le(b, 21)?;
            Some(BannerImageHeader {
                format: BannerImageFormat::Webp,
                width: (bits & 0x3FFF) + 1,
                height: ((bits >> 14) & 0x3FFF) + 1,
            })
        }
        b"VP8X" => Some(BannerImageHeader {
            format: BannerImageFormat::Webp,
            width: read_u24_le(b, 24)? + 1,
            height: read_u24_le(b, 27)? + 1,
        }),
        _ => None,
    }
}

/// Validates binary header, byte size and pixel dimensions of a candidate banner image.
pub fn inspect_banner_image(bytes: &[u8]) -> Result<BannerImageHeader, BannerImageError> {
    if bytes.is_empty() {
        return Err(BannerImageError::UnsupportedFormat);
    }
    if bytes.len() > MAX_BANNER_IMAGE_BYTES {
        return Err(BannerImageError::TooLarge);
    }
    let header = parse_png(bytes)
        .or_else(|| parse_jpg(bytes))
        .or_else(|| parse_webp(bytes))
        .ok_or(BannerImageError::UnsupportedFormat)?;
    let pixels = u64::from(header.width).saturating_mul(u64::from(header.height));
    if header.width < MIN_BANNER_IMAGE_SIDE
        || header.height < MIN_BANNER_IMAGE_SIDE
        || header.width > MAX_BANNER_IMAGE_SIDE
        || header.height > MAX_BANNER_IMAGE_SIDE
        || pixels > MAX_BANNER_IMAGE_PIXELS
    {
        return Err(BannerImageError::InvalidDimensions);
    }
    Ok(header)
}

/// Exact v1 managed image identifier: 64 lowercase hex chars + `.png`/`.jpg`/`.webp`.
pub fn is_banner_image_id(id: &str) -> bool {
    let Some((hash, ext)) = id.split_once('.') else {
        return false;
    };
    hash.len() == 64
        && hash
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
        && BannerImageFormat::from_ext(ext).is_some()
}

fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn random_suffix() -> String {
    let mut raw = [0u8; 8];
    let _ = getrandom::fill(&mut raw);
    raw.iter().map(|b| format!("{b:02x}")).collect()
}

/// Profile-scoped managed storage for OBS banner prize and logo images.
#[derive(Debug, Clone)]
pub struct BannerImageStore {
    dir: PathBuf,
}

impl BannerImageStore {
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Self { dir: dir.into() }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// Validates and stores `bytes` content-addressed as `<sha256>.<ext>`.
    pub fn store(&self, bytes: &[u8]) -> Result<StoredBannerImage, BannerImageError> {
        let header = inspect_banner_image(bytes)?;
        let hash = sha256_hex(bytes);
        let id = format!("{hash}.{}", header.format.ext());
        std::fs::create_dir_all(&self.dir)?;
        let target = self.dir.join(&id);
        if !target.is_file() {
            use std::io::Write;
            let tmp = self.dir.join(format!(".{id}.{}.tmp", random_suffix()));
            let mut options = std::fs::OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
            let mut handle = options.open(&tmp)?;
            let written = handle.write_all(bytes).and_then(|()| handle.sync_all());
            drop(handle);
            if let Err(err) = written {
                let _ = std::fs::remove_file(&tmp);
                return Err(err.into());
            }
            if let Err(err) = std::fs::rename(&tmp, &target) {
                let _ = std::fs::remove_file(&tmp);
                if !target.is_file() {
                    return Err(err.into());
                }
            }
        }
        Ok(StoredBannerImage {
            id,
            format: header.format,
            width: header.width,
            height: header.height,
            bytes: bytes.len() as u64,
        })
    }

    /// Reads a stored image after validating its ID, size, magic header, and SHA-256 digest.
    pub fn read(&self, id: &str) -> Option<(BannerImageFormat, Vec<u8>)> {
        if !is_banner_image_id(id) {
            return None;
        }
        let (expected_hash, ext) = id.split_once('.')?;
        let expected_format = BannerImageFormat::from_ext(ext)?;
        let path = self.dir.join(id);
        let meta = std::fs::metadata(&path).ok()?;
        if !meta.is_file() || meta.len() > MAX_BANNER_IMAGE_BYTES as u64 {
            return None;
        }
        let bytes = std::fs::read(&path).ok()?;
        let header = inspect_banner_image(&bytes).ok()?;
        if header.format != expected_format || sha256_hex(&bytes) != expected_hash {
            return None;
        }
        Some((expected_format, bytes))
    }

    /// Encodes a stored image as a `data:image/...;base64,...` URI for desktop WYSIWYG preview.
    pub fn read_data_url(&self, id: &str) -> Option<String> {
        let (format, bytes) = self.read(id)?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
        Some(format!("data:{};base64,{b64}", format.content_type()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fake_png(w: u32, h: u32) -> Vec<u8> {
        let mut b = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
        b.extend_from_slice(&13u32.to_be_bytes());
        b.extend_from_slice(b"IHDR");
        b.extend_from_slice(&w.to_be_bytes());
        b.extend_from_slice(&h.to_be_bytes());
        b.extend_from_slice(&[8, 6, 0, 0, 0]);
        b.extend_from_slice(&[0u8; 8]);
        b
    }

    fn fake_jpg(w: u16, h: u16) -> Vec<u8> {
        let mut b = vec![0xFF, 0xD8, 0xFF, 0xC0];
        b.extend_from_slice(&11u16.to_be_bytes());
        b.push(8);
        b.extend_from_slice(&h.to_be_bytes());
        b.extend_from_slice(&w.to_be_bytes());
        b.extend_from_slice(&[3, 1, 0x11, 0]);
        b.extend_from_slice(&[0xFF, 0xD9]);
        b
    }

    fn fake_webp_vp8l(w: u32, h: u32) -> Vec<u8> {
        let mut b = Vec::new();
        b.extend_from_slice(b"RIFF");
        b.extend_from_slice(&26u32.to_le_bytes());
        b.extend_from_slice(b"WEBP");
        b.extend_from_slice(b"VP8L");
        b.extend_from_slice(&14u32.to_le_bytes());
        b.push(0x2F);
        let bits = ((w - 1) & 0x3FFF) | (((h - 1) & 0x3FFF) << 14);
        b.extend_from_slice(&bits.to_le_bytes());
        b.extend_from_slice(&[0u8; 9]);
        b
    }

    #[test]
    fn inspects_valid_png_jpg_and_webp_and_rejects_bad_headers_or_bounds() {
        let png = fake_png(640, 360);
        let h_png = inspect_banner_image(&png).unwrap();
        assert_eq!(
            h_png,
            BannerImageHeader {
                format: BannerImageFormat::Png,
                width: 640,
                height: 360
            }
        );

        let jpg = fake_jpg(1280, 720);
        let h_jpg = inspect_banner_image(&jpg).unwrap();
        assert_eq!(
            h_jpg,
            BannerImageHeader {
                format: BannerImageFormat::Jpg,
                width: 1280,
                height: 720
            }
        );

        let webp = fake_webp_vp8l(800, 600);
        let h_webp = inspect_banner_image(&webp).unwrap();
        assert_eq!(
            h_webp,
            BannerImageHeader {
                format: BannerImageFormat::Webp,
                width: 800,
                height: 600
            }
        );

        assert!(matches!(
            inspect_banner_image(b""),
            Err(BannerImageError::UnsupportedFormat)
        ));
        assert!(matches!(
            inspect_banner_image(b"<svg><script>alert(1)</script></svg>"),
            Err(BannerImageError::UnsupportedFormat)
        ));
        assert!(matches!(
            inspect_banner_image(&fake_png(8, 8)),
            Err(BannerImageError::InvalidDimensions)
        ));
        assert!(matches!(
            inspect_banner_image(&fake_png(9000, 100)),
            Err(BannerImageError::InvalidDimensions)
        ));
        assert!(matches!(
            inspect_banner_image(&fake_png(7000, 7000)),
            Err(BannerImageError::InvalidDimensions)
        ));
        let mut huge = fake_png(64, 64);
        huge.resize(MAX_BANNER_IMAGE_BYTES + 1, 0);
        assert!(matches!(
            inspect_banner_image(&huge),
            Err(BannerImageError::TooLarge)
        ));
    }

    #[test]
    fn stores_reads_and_refuses_tampered_or_traversal_ids() {
        let dir = tempfile::tempdir().unwrap();
        let store = BannerImageStore::new(dir.path().join("banner-media"));
        let png = fake_png(320, 180);
        let stored = store.store(&png).unwrap();
        assert!(is_banner_image_id(&stored.id));
        assert!(stored.id.ends_with(".png"));

        let (fmt, bytes) = store.read(&stored.id).unwrap();
        assert_eq!(fmt, BannerImageFormat::Png);
        assert_eq!(bytes, png);
        assert!(
            store
                .read_data_url(&stored.id)
                .unwrap()
                .starts_with("data:image/png;base64,")
        );

        assert!(store.read("../secret.png").is_none());
        assert!(store.read("short.png").is_none());
        assert!(store.read(&format!("{}.svg", "a".repeat(64))).is_none());

        // Tampering the file on disk invalidates its SHA-256 and refuses serving.
        std::fs::write(store.dir().join(&stored.id), fake_png(320, 181)).unwrap();
        assert!(store.read(&stored.id).is_none());
    }
}
