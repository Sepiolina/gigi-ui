//! Text of files that other programs wrote (A-60). Testers on Windows write UTF-8, UTF-16 and the
//! old code pages; only the first two can be told from the bytes.

use encoding_rs::{Encoding, UTF_8, WINDOWS_1252};

/// Decodes `bytes`: by the mark at the start, else as UTF-8, else as `old`, the name of the code
/// page this PC used before UTF-8 (`windows-874` for Thai). The mark is not part of the text.
pub fn decode(bytes: &[u8], old: Option<&str>) -> String {
    if let Some((encoding, mark)) = Encoding::for_bom(bytes) {
        return encoding
            .decode_without_bom_handling(&bytes[mark..])
            .0
            .into_owned();
    }
    if let Some(text) = UTF_8.decode_without_bom_handling_and_without_replacement(bytes) {
        return text.into_owned();
    }
    old.and_then(|name| Encoding::for_label(name.as_bytes()))
        .unwrap_or(WINDOWS_1252)
        .decode_without_bom_handling(bytes)
        .0
        .into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_windows_programs_write() {
        assert_eq!(decode("Step;ค่า".as_bytes(), None), "Step;ค่า");
        assert_eq!(decode(b"\xEF\xBB\xBFStep", None), "Step");
        let wide: Vec<u8> = [0xFF, 0xFE]
            .into_iter()
            .chain("12 °C".encode_utf16().flat_map(u16::to_le_bytes))
            .collect();
        assert_eq!(decode(&wide, None), "12 °C");
        // No mark and not UTF-8: the PC's old code page.
        assert_eq!(decode(b"12 \xB0C", None), "12 °C");
        assert_eq!(decode(b"\xBC\xE8\xD2\xB9", Some("windows-874")), "ผ่าน");
        assert_eq!(decode(b"12 \xB0C", Some("no such page")), "12 °C");
        assert_eq!(decode(b"", None), "");
    }
}
