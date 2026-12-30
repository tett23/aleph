//! How alike two texts are, and which of their characters stay in a row (docs/adr/0368).
//!
//! The longest run of characters that both texts have is taken first, then the longest runs to its
//! left and to its right, and so on (Ratcliff and Obershelp).

use std::collections::HashMap;

/// A run of characters both texts have: where it starts in each, and how long it is.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Run {
    pub a: usize,
    pub b: usize,
    pub len: usize,
}

/// The earliest of the longest runs in the given ranges of the two texts.
fn longest(
    a: &[char],
    at: &HashMap<char, Vec<usize>>,
    (a0, a1): (usize, usize),
    (b0, b1): (usize, usize),
) -> Run {
    let mut best = Run {
        a: a0,
        b: b0,
        len: 0,
    };
    // the length of the run that ends at each place of `b`, for the character before
    let mut ends: HashMap<usize, usize> = HashMap::new();
    for (i, c) in a.iter().enumerate().take(a1).skip(a0) {
        let places = at.get(c).map_or(&[][..], Vec::as_slice);
        let from = places.partition_point(|&j| j < b0);
        ends = places[from..]
            .iter()
            .take_while(|&&j| j < b1)
            .map(|&j| {
                let len = j.checked_sub(1).and_then(|k| ends.get(&k)).unwrap_or(&0) + 1;
                if len > best.len {
                    best = Run {
                        a: i + 1 - len,
                        b: j + 1 - len,
                        len,
                    };
                }
                (j, len)
            })
            .collect();
    }
    best
}

/// The runs both texts have, in order.
pub fn runs(a: &[char], b: &[char]) -> Vec<Run> {
    let mut at: HashMap<char, Vec<usize>> = HashMap::new();
    b.iter()
        .enumerate()
        .for_each(|(j, &c)| at.entry(c).or_default().push(j));
    let mut left = vec![((0, a.len()), (0, b.len()))];
    let mut out = Vec::new();
    while let Some(((a0, a1), (b0, b1))) = left.pop() {
        if a0 == a1 || b0 == b1 {
            continue;
        }
        let run = longest(a, &at, (a0, a1), (b0, b1));
        if run.len > 0 {
            left.push(((a0, run.a), (b0, run.b)));
            left.push(((run.a + run.len, a1), (run.b + run.len, b1)));
            out.push(run);
        }
    }
    out.sort_by_key(|r| r.a);
    out
}

/// How alike two texts are: twice the characters in common over the characters of both.
/// Kept as a fraction, so that exactly 0.6 is 0.6.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Likeness {
    common: usize,
    all: usize,
}

impl Likeness {
    const NONE: Self = Self { common: 0, all: 1 };
    const SAME: Self = Self { common: 1, all: 1 };

    pub fn of(a: &str, b: &str) -> Self {
        if a == b {
            return Self::SAME;
        }
        let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
        let all = a.len() + b.len();
        let most = Self {
            common: 2 * a.len().min(b.len()),
            all,
        };
        // Below a half, a text can neither be taken nor stand in the way of another
        if 2 * most.common < most.all {
            return Self::NONE;
        }
        Self {
            common: 2 * runs(&a, &b).iter().map(|r| r.len).sum::<usize>(),
            all,
        }
    }

    /// 0.6 or more: the text of the same block, changed.
    pub fn enough(self) -> bool {
        10 * self.common >= 6 * self.all
    }

    /// Ahead of the other by 0.1 or more.
    pub fn clear_of(self, other: Self) -> bool {
        10 * self.common * other.all >= 10 * other.common * self.all + self.all * other.all
    }

    pub fn beats(self, other: Self) -> bool {
        self.common * other.all > other.common * self.all
    }
}
