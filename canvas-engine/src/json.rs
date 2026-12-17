use std::borrow::Cow;
use std::fmt;
use std::io::Write;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct JsonError {
    message: String,
}

impl JsonError {
    pub(crate) fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
        }
    }
}

impl fmt::Display for JsonError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

const MAX_DEPTH: usize = 128;

pub(crate) fn write_json_escaped_str(out: &mut Vec<u8>, s: &str) {
    out.push(b'"');
    let bytes = s.as_bytes();
    let mut start = 0;
    for (i, &b) in bytes.iter().enumerate() {
        let esc: &[u8] = match b {
            b'"' => b"\\\"",
            b'\\' => b"\\\\",
            0x08 => b"\\b",
            0x0C => b"\\f",
            b'\n' => b"\\n",
            b'\r' => b"\\r",
            b'\t' => b"\\t",
            0x00..=0x1F => {
                if start < i {
                    out.extend_from_slice(&bytes[start..i]);
                }
                const HEX: &[u8; 16] = b"0123456789abcdef";
                out.extend_from_slice(&[
                    b'\\',
                    b'u',
                    b'0',
                    b'0',
                    HEX[(b >> 4) as usize],
                    HEX[(b & 0x0F) as usize],
                ]);
                start = i + 1;
                continue;
            }
            _ => continue,
        };
        if start < i {
            out.extend_from_slice(&bytes[start..i]);
        }
        out.extend_from_slice(esc);
        start = i + 1;
    }
    if start < bytes.len() {
        out.extend_from_slice(&bytes[start..]);
    }
    out.push(b'"');
}

pub(crate) fn write_bool(out: &mut Vec<u8>, v: bool) {
    out.extend_from_slice(if v { b"true" } else { b"false" });
}

pub(crate) fn write_usize(out: &mut Vec<u8>, v: usize) {
    let _ = write!(out, "{v}");
}

pub(crate) fn write_u64(out: &mut Vec<u8>, v: u64) {
    let _ = write!(out, "{v}");
}

pub(crate) fn write_f32(out: &mut Vec<u8>, v: f32) {
    if v.is_finite() {
        let _ = write!(out, "{v}");
    } else {
        out.extend_from_slice(b"null");
    }
}

pub(crate) struct Reader<'a> {
    input: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    pub(crate) fn new(input: &'a [u8]) -> Self {
        Self { input, pos: 0 }
    }

    pub(crate) fn skip_ws(&mut self) {
        while let Some(&b) = self.input.get(self.pos) {
            if matches!(b, b' ' | b'\t' | b'\r' | b'\n') {
                self.pos += 1;
            } else {
                break;
            }
        }
    }

    pub(crate) fn finish(&mut self) -> Result<(), JsonError> {
        self.skip_ws();
        if self.pos != self.input.len() {
            return Err(JsonError::new("trailing characters after JSON value"));
        }
        Ok(())
    }

    pub(crate) fn peek(&mut self) -> Option<u8> {
        self.skip_ws();
        self.input.get(self.pos).copied()
    }

    fn next_byte(&mut self) -> Result<u8, JsonError> {
        let b = *self
            .input
            .get(self.pos)
            .ok_or_else(|| JsonError::new("unexpected end of JSON"))?;
        self.pos += 1;
        Ok(b)
    }

    fn expect(&mut self, expected: u8) -> Result<(), JsonError> {
        self.skip_ws();
        let actual = self.next_byte()?;
        if actual != expected {
            return Err(JsonError::new(format!(
                "expected '{}', found '{}'",
                expected as char, actual as char
            )));
        }
        Ok(())
    }

    pub(crate) fn read_str(&mut self) -> Result<Cow<'a, str>, JsonError> {
        self.expect(b'"')?;
        let start = self.pos;
        while let Some(&b) = self.input.get(self.pos) {
            if b == b'"' {
                let s = std::str::from_utf8(&self.input[start..self.pos])
                    .map_err(|_| JsonError::new("invalid UTF-8 in JSON string"))?;
                self.pos += 1;
                return Ok(Cow::Borrowed(s));
            }
            if b == b'\\' {
                return self.read_escaped_str(start);
            }
            if b < 0x20 {
                return Err(JsonError::new("unescaped control character in JSON string"));
            }
            self.pos += 1;
        }
        Err(JsonError::new("unterminated JSON string"))
    }

    fn read_escaped_str(&mut self, start: usize) -> Result<Cow<'a, str>, JsonError> {
        let prefix = std::str::from_utf8(&self.input[start..self.pos])
            .map_err(|_| JsonError::new("invalid UTF-8 in JSON string"))?;
        let mut out = String::with_capacity(prefix.len() + 16);
        out.push_str(prefix);

        while let Some(&b) = self.input.get(self.pos) {
            if b == b'"' {
                self.pos += 1;
                return Ok(Cow::Owned(out));
            }
            if b == b'\\' {
                self.pos += 1;
                let esc = self.next_byte()?;
                match esc {
                    b'"' => out.push('"'),
                    b'\\' => out.push('\\'),
                    b'/' => out.push('/'),
                    b'b' => out.push('\u{0008}'),
                    b'f' => out.push('\u{000C}'),
                    b'n' => out.push('\n'),
                    b'r' => out.push('\r'),
                    b't' => out.push('\t'),
                    b'u' => {
                        let code = self.read_hex4()?;
                        if (0xD800..=0xDBFF).contains(&code) {
                            if self.input.get(self.pos..self.pos + 2) != Some(b"\\u") {
                                return Err(JsonError::new("lone high surrogate in JSON string"));
                            }
                            self.pos += 2;
                            let low = self.read_hex4()?;
                            if !(0xDC00..=0xDFFF).contains(&low) {
                                return Err(JsonError::new("invalid low surrogate in JSON string"));
                            }
                            let combined =
                                0x10000 + (((code as u32 - 0xD800) << 10) | (low as u32 - 0xDC00));
                            let ch = char::from_u32(combined)
                                .ok_or_else(|| JsonError::new("invalid unicode scalar"))?;
                            out.push(ch);
                        } else if (0xDC00..=0xDFFF).contains(&code) {
                            return Err(JsonError::new("lone low surrogate in JSON string"));
                        } else {
                            let ch = char::from_u32(code as u32)
                                .ok_or_else(|| JsonError::new("invalid unicode scalar"))?;
                            out.push(ch);
                        }
                    }
                    _ => return Err(JsonError::new("invalid escape sequence in JSON string")),
                }
            } else if b < 0x20 {
                return Err(JsonError::new("unescaped control character in JSON string"));
            } else if b < 0x80 {
                out.push(b as char);
                self.pos += 1;
            } else {
                let rest = &self.input[self.pos..];
                let end = rest
                    .iter()
                    .position(|&x| x < 0x80)
                    .unwrap_or(rest.len());
                let chunk = std::str::from_utf8(&rest[..end])
                    .map_err(|_| JsonError::new("invalid UTF-8 in JSON string"))?;
                out.push_str(chunk);
                self.pos += end;
            }
        }
        Err(JsonError::new("unterminated JSON string"))
    }

    fn read_hex4(&mut self) -> Result<u16, JsonError> {
        let mut val: u16 = 0;
        for _ in 0..4 {
            let b = self.next_byte()?;
            let digit = match b {
                b'0'..=b'9' => b - b'0',
                b'a'..=b'f' => b - b'a' + 10,
                b'A'..=b'F' => b - b'A' + 10,
                _ => return Err(JsonError::new("invalid \\uXXXX hex escape")),
            };
            val = (val << 4) | (digit as u16);
        }
        Ok(val)
    }

    pub(crate) fn read_bool(&mut self) -> Result<bool, JsonError> {
        self.skip_ws();
        if self.input.get(self.pos..self.pos + 4) == Some(b"true") {
            self.pos += 4;
            Ok(true)
        } else if self.input.get(self.pos..self.pos + 5) == Some(b"false") {
            self.pos += 5;
            Ok(false)
        } else {
            Err(JsonError::new("expected boolean"))
        }
    }

    pub(crate) fn read_null(&mut self) -> Result<(), JsonError> {
        self.skip_ws();
        if self.input.get(self.pos..self.pos + 4) == Some(b"null") {
            self.pos += 4;
            Ok(())
        } else {
            Err(JsonError::new("expected null"))
        }
    }

    fn scan_number_slice(&mut self) -> Result<&'a str, JsonError> {
        self.skip_ws();
        let start = self.pos;
        if self.input.get(self.pos) == Some(&b'-') {
            self.pos += 1;
        }
        match self.input.get(self.pos) {
            Some(&b'0') => self.pos += 1,
            Some(b'1'..=b'9') => {
                self.pos += 1;
                while matches!(self.input.get(self.pos), Some(b'0'..=b'9')) {
                    self.pos += 1;
                }
            }
            _ => return Err(JsonError::new("invalid JSON number")),
        }
        if self.input.get(self.pos) == Some(&b'.') {
            self.pos += 1;
            if !matches!(self.input.get(self.pos), Some(b'0'..=b'9')) {
                return Err(JsonError::new("invalid JSON fraction"));
            }
            while matches!(self.input.get(self.pos), Some(b'0'..=b'9')) {
                self.pos += 1;
            }
        }
        if matches!(self.input.get(self.pos), Some(b'e' | b'E')) {
            self.pos += 1;
            if matches!(self.input.get(self.pos), Some(b'+' | b'-')) {
                self.pos += 1;
            }
            if !matches!(self.input.get(self.pos), Some(b'0'..=b'9')) {
                return Err(JsonError::new("invalid JSON exponent"));
            }
            while matches!(self.input.get(self.pos), Some(b'0'..=b'9')) {
                self.pos += 1;
            }
        }
        std::str::from_utf8(&self.input[start..self.pos])
            .map_err(|_| JsonError::new("invalid UTF-8 in JSON number"))
    }

    pub(crate) fn read_usize(&mut self) -> Result<usize, JsonError> {
        let s = self.scan_number_slice()?;
        s.parse::<usize>()
            .map_err(|_| JsonError::new("invalid usize"))
    }

    pub(crate) fn read_u64(&mut self) -> Result<u64, JsonError> {
        let s = self.scan_number_slice()?;
        s.parse::<u64>().map_err(|_| JsonError::new("invalid u64"))
    }

    pub(crate) fn read_f32(&mut self) -> Result<f32, JsonError> {
        let s = self.scan_number_slice()?;
        s.parse::<f32>().map_err(|_| JsonError::new("invalid f32"))
    }

    pub(crate) fn read_opt_f32(&mut self) -> Result<Option<f32>, JsonError> {
        if self.peek() == Some(b'n') {
            self.read_null()?;
            Ok(None)
        } else {
            self.read_f32().map(Some)
        }
    }

    pub(crate) fn for_each_object_entry(
        &mut self,
        mut f: impl FnMut(&mut Self, Cow<'a, str>) -> Result<(), JsonError>,
    ) -> Result<(), JsonError> {
        self.expect(b'{')?;
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Ok(());
        }
        loop {
            let key = self.read_str()?;
            self.expect(b':')?;
            f(self, key)?;
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b'}') => {
                    self.pos += 1;
                    return Ok(());
                }
                _ => return Err(JsonError::new("expected ',' or '}' in JSON object")),
            }
        }
    }

    pub(crate) fn for_each_array_elem(
        &mut self,
        mut f: impl FnMut(&mut Self) -> Result<(), JsonError>,
    ) -> Result<(), JsonError> {
        self.expect(b'[')?;
        if self.peek() == Some(b']') {
            self.pos += 1;
            return Ok(());
        }
        loop {
            f(self)?;
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b']') => {
                    self.pos += 1;
                    return Ok(());
                }
                _ => return Err(JsonError::new("expected ',' or ']' in JSON array")),
            }
        }
    }

    pub(crate) fn capture_value_slice(&mut self) -> Result<&'a [u8], JsonError> {
        self.skip_ws();
        let start = self.pos;
        self.skip_value_depth(0)?;
        Ok(&self.input[start..self.pos])
    }

    pub(crate) fn skip_value(&mut self) -> Result<(), JsonError> {
        self.skip_value_depth(0)
    }

    fn skip_value_depth(&mut self, depth: usize) -> Result<(), JsonError> {
        if depth > MAX_DEPTH {
            return Err(JsonError::new("JSON nesting depth exceeded"));
        }
        match self.peek() {
            Some(b'"') => {
                let _ = self.read_str()?;
                Ok(())
            }
            Some(b't') | Some(b'f') => {
                let _ = self.read_bool()?;
                Ok(())
            }
            Some(b'n') => self.read_null(),
            Some(b'-') | Some(b'0'..=b'9') => {
                let _ = self.scan_number_slice()?;
                Ok(())
            }
            Some(b'{') => {
                self.pos += 1;
                if self.peek() == Some(b'}') {
                    self.pos += 1;
                    return Ok(());
                }
                loop {
                    let _ = self.read_str()?;
                    self.expect(b':')?;
                    self.skip_value_depth(depth + 1)?;
                    match self.peek() {
                        Some(b',') => self.pos += 1,
                        Some(b'}') => {
                            self.pos += 1;
                            return Ok(());
                        }
                        _ => return Err(JsonError::new("expected ',' or '}' in JSON object")),
                    }
                }
            }
            Some(b'[') => {
                self.pos += 1;
                if self.peek() == Some(b']') {
                    self.pos += 1;
                    return Ok(());
                }
                loop {
                    self.skip_value_depth(depth + 1)?;
                    match self.peek() {
                        Some(b',') => self.pos += 1,
                        Some(b']') => {
                            self.pos += 1;
                            return Ok(());
                        }
                        _ => return Err(JsonError::new("expected ',' or ']' in JSON array")),
                    }
                }
            }
            _ => Err(JsonError::new("unexpected token in JSON")),
        }
    }
}
