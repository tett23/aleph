use serde::Deserialize;

#[derive(Clone, Copy, PartialEq, Eq, Deserialize)]
pub(crate) enum Separator {
    #[serde(rename = ",")]
    Csv,
    #[serde(rename = "\t")]
    Tsv,
}

impl Separator {
    fn character(self) -> char {
        match self {
            Self::Csv => ',',
            Self::Tsv => '\t',
        }
    }
}

pub(crate) fn parse(text: &str, separator: Separator) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut cell = String::new();
    let mut quoted = false;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if quoted {
            if c == '"' && chars.next_if_eq(&'"').is_none() {
                quoted = false;
            } else {
                cell.push(c);
            }
        } else if c == '"' && cell.is_empty() && separator == Separator::Csv {
            quoted = true;
        } else if c == separator.character() {
            row.push(std::mem::take(&mut cell));
        } else if matches!(c, '\r' | '\n') {
            if c == '\r' {
                chars.next_if_eq(&'\n');
            }
            row.push(std::mem::take(&mut cell));
            rows.push(std::mem::take(&mut row));
        } else {
            cell.push(c);
        }
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell);
        rows.push(row);
    }
    rows
}

pub(crate) fn write(rows: &[Vec<String>], separator: Separator) -> String {
    let mut text = String::new();
    for (r, row) in rows.iter().enumerate() {
        if r > 0 {
            text.push('\n');
        }
        for (c, cell) in row.iter().enumerate() {
            if c > 0 {
                text.push(separator.character());
            }
            match separator {
                Separator::Tsv => text.extend(cell.chars().map(|ch| match ch {
                    '\t' | '\r' | '\n' => ' ',
                    _ => ch,
                })),
                Separator::Csv if cell.contains(['"', ',', '\r', '\n']) => {
                    text.push('"');
                    for ch in cell.chars() {
                        if ch == '"' {
                            text.push('"');
                        }
                        text.push(ch);
                    }
                    text.push('"');
                }
                Separator::Csv => text.push_str(cell),
            }
        }
    }
    text.push('\n');
    text
}

#[cfg(test)]
mod tests;
