//! Merges the author's new Markdown into a manuscript an editor has changed (docs/adr/0368).
//!
//! All three texts are Golem: `base` is the Markdown of the last import and `author` the new one,
//! both converted now, and `current` is the manuscript. The marks the editor added are taken off,
//! the bodies are merged by lines as in `merge3`, the places both changed differently are settled
//! by the editor, and the marks go back onto what they were on. Nothing here reads or writes a file.

use crate::merge3::{match_lines, merge3};
use marks::{commands, kinds, raw_commands, take_off, written, LineKind, Taken};
use serde::{Deserialize, Serialize};
use similar::{runs, Likeness};
use std::collections::{HashMap, HashSet};
use std::ops::Range;

mod marks;
mod similar;

pub use marks::MarkKind;

/// A place to settle, with the text both changes fit in, when there is one.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Place {
    pub base: Vec<String>,
    pub author: Vec<String>,
    pub current: Vec<String>,
    pub combined: Option<Vec<String>>,
    /// The two lines before the place.
    pub before: Vec<String>,
}

/// How a place is settled.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Pick {
    Combined,
    Author,
    Current,
    /// The author's lines, then those of the manuscript.
    Both,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Doubt {
    Twice,
    LeftOver,
}

/// A line of the merged text to look at, 1-based.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Check {
    pub line: usize,
    pub text: String,
    pub doubt: Doubt,
}

/// A mark taken off the manuscript, and the text it was on.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Mark {
    pub kind: MarkKind,
    pub source: String,
    pub on: String,
    /// How many references name it, for a label.
    pub refs: usize,
}

/// Where a mark went when the author changed what it was on; `None` when nothing is left to put it on.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Replaced {
    pub mark: Mark,
    pub to: Option<String>,
    pub line: Option<usize>,
}

/// A change of the author taken without asking.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Change {
    pub line: usize,
    pub before: Vec<String>,
    pub after: Vec<String>,
}

/// What the screen shows besides the places to settle.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Report {
    pub checks: Vec<Check>,
    pub lost: Vec<Mark>,
    pub moved: Vec<Replaced>,
    pub quotes: Vec<String>,
    pub taken: Vec<Change>,
}

/// The manuscript as the picks settle it. A place without a pick keeps the manuscript's lines.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Settled {
    pub text: String,
    pub open: usize,
    pub report: Report,
}

/// A line of the merged body, and which line of the manuscript's body it is, when it is one.
#[derive(Debug, Clone)]
struct Line {
    text: String,
    own: Option<usize>,
}

/// The merged body in order: lines both sides left where they were, changes of one side (or the
/// same change of both), and the places to settle. `covers` are the manuscript's lines there.
enum Part {
    Kept(Line),
    Changed {
        covers: Range<usize>,
        lines: Vec<Line>,
        /// The base's lines, when the change is the author's.
        before: Option<Vec<String>>,
    },
    Place {
        covers: Range<usize>,
        index: usize,
    },
}

/// The three texts, merged up to the places to settle.
pub struct Merged {
    base: Vec<String>,
    author: Vec<String>,
    /// The manuscript without its marks, and which of its lines each line was.
    body: Vec<String>,
    origin: Vec<usize>,
    marks: Vec<Taken>,
    /// The line end of each line of the manuscript but the last.
    ends: Vec<&'static str>,
    parts: Vec<Part>,
    places: Vec<Place>,
    quotes: Vec<String>,
}

/// Past this many characters, no text both changes fit in is looked for.
const COMBINED_MOST: usize = 12_000;
/// How many lines around its place a changed code block is looked for.
const CODE_AROUND: usize = 12;

/// The lines without their ends, and the ends of all but the last.
fn split(text: &str) -> (Vec<String>, Vec<&'static str>) {
    let mut lines: Vec<&str> = text.split('\n').collect();
    let last = lines.pop().unwrap_or("");
    let (mut out, ends): (Vec<String>, Vec<&'static str>) = lines
        .into_iter()
        .map(|line| match line.strip_suffix('\r') {
            Some(line) => (line.to_owned(), "\r\n"),
            None => (line.to_owned(), "\n"),
        })
        .unzip();
    out.push(last.to_owned());
    (out, ends)
}

fn straight(c: char) -> char {
    match c {
        '\u{2018}' | '\u{2019}' => '\'',
        '\u{201c}' | '\u{201d}' => '"',
        c => c,
    }
}

/// The lines as they are compared: curly quotation marks as straight ones, but not in code or mathematics.
fn compared(lines: &[String]) -> Vec<String> {
    lines
        .iter()
        .zip(kinds(lines))
        .map(|(line, kind)| {
            if kind.verbatim() || line.chars().all(|c| straight(c) == c) {
                return line.clone();
            }
            let chars: Vec<char> = line.chars().collect();
            let raw = raw_commands(&chars);
            chars
                .iter()
                .enumerate()
                .map(|(i, &c)| {
                    if raw.iter().any(|&(a, b)| a <= i && i < b) {
                        c
                    } else {
                        straight(c)
                    }
                })
                .collect()
        })
        .collect()
}

/// The text both changes fit in, merged by characters.
fn combined(base: &[String], current: &[String], author: &[String]) -> Option<Vec<String>> {
    let texts = [base, current, author].map(|lines| lines.join("\n"));
    if texts.iter().map(|t| t.chars().count()).sum::<usize>() > COMBINED_MOST {
        return None;
    }
    let [base, current, author] = texts.map(|text| {
        text.chars()
            .map(|c| if c == '\n' { '\u{1}' } else { c })
            .map(String::from)
            .collect::<Vec<_>>()
            .join("\n")
    });
    let merge = merge3(&base, &current, &author);
    (merge.conflicts == 0).then(|| {
        let text = merge.text.replace('\n', "").replace('\u{1}', "\n");
        if text.is_empty() {
            vec![]
        } else {
            text.split('\n').map(str::to_owned).collect()
        }
    })
}

/// A heading as its title alone: the `#` and the `{#…}` that every heading has would make any two alike.
fn title(line: &str) -> &str {
    let line = line.trim_start_matches('#').trim();
    match line.strip_suffix('}').and_then(|l| l.rfind("{#")) {
        Some(at) if !line[at..line.len() - 1].contains('}') => line[..at].trim_end(),
        _ => line,
    }
}

/// The opening line of a code block and its lines, without the one that closes it.
fn code(lines: &[String], kinds: &[LineKind], at: usize) -> String {
    let end = kinds[at + 1..]
        .iter()
        .position(|&k| k != LineKind::Code)
        .map_or(lines.len(), |n| at + 1 + n);
    lines[at..end].join("\n")
}

/// What a mark of line `at` is on: the first line from there that is neither empty nor a command of the block below.
fn block_of(kinds: &[LineKind], at: usize) -> Option<usize> {
    (at..kinds.len()).find(|&i| !matches!(kinds[i], LineKind::Blank | LineKind::Attribute))
}

impl Merged {
    pub fn of(base: &str, current: &str, author: &str) -> Self {
        let (base, _) = split(base);
        let (author, _) = split(author);
        let (lines, ends) = split(current);
        let (body, marks) = take_off(&lines, &written(&base));
        let alone: HashSet<usize> = marks
            .iter()
            .filter(|m| matches!(m.kind, MarkKind::Label | MarkKind::Caption))
            .map(|m| m.from)
            .collect();
        let origin = (0..lines.len()).filter(|i| !alone.contains(i)).collect();
        let mut out = Self {
            base,
            author,
            body,
            origin,
            marks,
            ends,
            parts: vec![],
            places: vec![],
            quotes: vec![],
        };
        out.merge();
        out
    }

    fn merge(&mut self) {
        let (b, o, t) = (
            compared(&self.base),
            compared(&self.body),
            compared(&self.author),
        );
        let (mo, mt) = (match_lines(&b, &o), match_lines(&b, &t));
        let (mut i, mut a, mut c) = (0usize, 0usize, 0usize);
        for k in 0..b.len() {
            if mo[k] < a as i64 || mt[k] < c as i64 {
                continue;
            }
            let (at_o, at_t) = (mo[k] as usize, mt[k] as usize);
            self.between((&b, &o, &t), i..k, a..at_o, c..at_t);
            self.kept(k, at_o, at_t);
            (i, a, c) = (k + 1, at_o + 1, at_t + 1);
        }
        self.between((&b, &o, &t), i..b.len(), a..o.len(), c..t.len());
    }

    /// A line both sides left where it was; one of them may have changed its quotation marks.
    fn kept(&mut self, k: usize, at_o: usize, at_t: usize) {
        let (was, own, new) = (&self.base[k], &self.body[at_o], &self.author[at_t]);
        let author = own == was && new != was;
        if own != was && new != was && own != new {
            self.quotes.push(new.clone());
        }
        let line = Line {
            text: if author { new } else { own }.clone(),
            own: Some(at_o),
        };
        self.parts.push(if author {
            Part::Changed {
                covers: at_o..at_o + 1,
                before: Some(vec![was.clone()]),
                lines: vec![line],
            }
        } else {
            Part::Kept(line)
        });
    }

    /// The part between two lines both sides kept, of the texts as they are compared.
    fn between(
        &mut self,
        (b, o, t): (&[String], &[String], &[String]),
        rb: Range<usize>,
        ro: Range<usize>,
        rt: Range<usize>,
    ) {
        if ro.is_empty() && rt.is_empty() {
            return;
        }
        let was = self.base[rb.clone()].to_vec();
        let own = &self.body[ro.clone()];
        let new = &self.author[rt.clone()];
        // the changes of quotation marks alone that the other side's lines leave out
        let left_out = |lines: &[String], instead: &[String]| -> Vec<String> {
            lines
                .iter()
                .filter(|l| !was.contains(l) && !instead.contains(l))
                .cloned()
                .collect()
        };
        let mine = || -> Vec<Line> {
            ro.clone()
                .map(|i| Line {
                    text: self.body[i].clone(),
                    own: Some(i),
                })
                .collect()
        };
        let (lines, before, quotes) = if o[ro.clone()] == b[rb.clone()] {
            (plain_lines(new), Some(was.clone()), left_out(own, new))
        } else if t[rt.clone()] == b[rb] || o[ro.clone()] == t[rt] {
            (mine(), None, left_out(new, own))
        } else {
            let place = Place {
                base: was.clone(),
                author: new.to_vec(),
                current: own.to_vec(),
                combined: combined(&was, own, new),
                before: self.body[ro.start.saturating_sub(2)..ro.start].to_vec(),
            };
            self.parts.push(Part::Place {
                covers: ro,
                index: self.places.len(),
            });
            self.places.push(place);
            return;
        };
        self.quotes.extend(quotes);
        self.parts.push(Part::Changed {
            covers: ro,
            lines,
            before,
        });
    }

    pub fn places(&self) -> &[Place] {
        &self.places
    }

    /// Whether the author changed nothing since the last import.
    pub fn unchanged(&self) -> bool {
        self.base == self.author
    }

    fn settled_lines(&self, place: &Place, covers: &Range<usize>, pick: Pick) -> Vec<Line> {
        let current = || -> Vec<Line> {
            covers
                .clone()
                .map(|i| Line {
                    text: self.body[i].clone(),
                    own: Some(i),
                })
                .collect()
        };
        match pick {
            Pick::Author => plain_lines(&place.author),
            Pick::Current => current(),
            Pick::Combined => plain_lines(place.combined.as_deref().unwrap_or_default()),
            Pick::Both => {
                let text = |lines: &[String], at: usize| kinds(lines)[at] == LineKind::Text;
                let apart = !place.author.is_empty()
                    && !place.current.is_empty()
                    && text(&place.author, place.author.len() - 1)
                    && text(&place.current, 0);
                let gap = apart.then(String::new);
                [
                    plain_lines(&place.author),
                    plain_lines(gap.as_slice()),
                    current(),
                ]
                .concat()
            }
        }
    }

    /// The manuscript as the picks settle it, with the marks back.
    pub fn settle(&self, picks: &[Option<Pick>]) -> Settled {
        let pick = |index: usize| {
            picks
                .get(index)
                .copied()
                .flatten()
                .filter(|&p| p != Pick::Combined || self.places[index].combined.is_some())
        };
        let mut out: Vec<Line> = Vec::new();
        // where the lines of the manuscript that are not kept in their place would be
        let mut around: HashMap<usize, Range<usize>> = HashMap::new();
        let mut settled: Vec<Range<usize>> = Vec::new();
        let mut taken: Vec<(usize, &Vec<String>, usize)> = Vec::new();
        for part in &self.parts {
            let at = out.len();
            match part {
                Part::Kept(line) => out.push(line.clone()),
                Part::Changed {
                    covers,
                    lines,
                    before,
                } => {
                    out.extend(lines.iter().cloned());
                    covers.clone().for_each(|i| {
                        around.insert(i, at..out.len());
                    });
                    taken.extend(before.iter().map(|before| (at, before, lines.len())));
                }
                Part::Place { covers, index } => {
                    let pick = pick(*index).unwrap_or(Pick::Current);
                    out.extend(self.settled_lines(&self.places[*index], covers, pick));
                    covers.clone().for_each(|i| {
                        around.insert(i, at..out.len());
                    });
                    settled.push(at..out.len());
                }
            }
        }
        let back = Return::of(self, &out, &around);
        let (text, numbers) = self.assemble(&out, &back);
        let number = |at: usize| numbers.get(at).copied().unwrap_or(1);
        let mark = |m: &Taken| Mark {
            kind: m.kind,
            source: m.source.trim().to_owned(),
            on: self.on(m).unwrap_or_default().to_owned(),
            refs: references(&text, m),
        };
        let report = Report {
            checks: self.checks(&out, &settled, number),
            lost: back.lost.iter().map(|&m| mark(&self.marks[m])).collect(),
            moved: back
                .moved
                .iter()
                .map(|&(m, at)| Replaced {
                    mark: mark(&self.marks[m]),
                    to: Some(out[at].text.clone()),
                    line: Some(number(at)),
                })
                .collect(),
            quotes: self.quotes.clone(),
            taken: taken
                .into_iter()
                .map(|(at, before, n)| Change {
                    line: number(at),
                    before: before.clone(),
                    after: out[at..at + n].iter().map(|l| l.text.clone()).collect(),
                })
                .filter(|c| c.before.iter().chain(&c.after).any(|l| !l.is_empty()))
                .collect(),
        };
        Settled {
            text,
            open: (0..self.places.len())
                .filter(|&i| pick(i).is_none())
                .count(),
            report,
        }
    }

    /// The line a mark was on.
    fn on(&self, mark: &Taken) -> Option<&str> {
        let at = match mark.kind {
            MarkKind::Label | MarkKind::Caption => block_of(&kinds(&self.body), mark.line)?,
            MarkKind::Index | MarkKind::CodeCaption => mark.line,
        };
        self.body.get(at).map(String::as_str)
    }

    /// The text with the marks back, and the number of the line that each line of the body became.
    fn assemble(&self, out: &[Line], back: &Return) -> (String, Vec<usize>) {
        let mut lines: Vec<(String, Option<usize>)> = Vec::new();
        let mut numbers = Vec::with_capacity(out.len());
        let alone = |lines: &mut Vec<(String, Option<usize>)>, at: usize| {
            for m in back.above.get(&at).into_iter().flatten() {
                let mark = &self.marks[*m];
                lines.push((mark.source.clone(), Some(mark.from)));
            }
        };
        for (at, line) in out.iter().enumerate() {
            alone(&mut lines, at);
            let inside = back.inside.get(&at).map_or(&[][..], Vec::as_slice);
            let mut text = String::new();
            let mut chars = line.text.chars();
            let mut done = 0;
            for &(place, m) in inside {
                text.extend(chars.by_ref().take(place - done));
                done = place;
                text.push_str(&self.marks[m].source);
            }
            text.extend(chars);
            lines.push((text, line.own.map(|i| self.origin[i])));
            numbers.push(lines.len());
        }
        alone(&mut lines, out.len());
        let first = self.ends.first().copied().unwrap_or("\n");
        let last = lines.len().saturating_sub(1);
        let text = lines
            .iter()
            .enumerate()
            .flat_map(|(at, (text, from))| {
                let end = from.and_then(|i| self.ends.get(i)).copied();
                [
                    text.as_str(),
                    if at == last { "" } else { end.unwrap_or(first) },
                ]
            })
            .collect();
        (text, numbers)
    }

    /// The lines that may be wrong without having been a place to settle.
    fn checks(
        &self,
        out: &[Line],
        settled: &[Range<usize>],
        number: impl Fn(usize) -> usize,
    ) -> Vec<Check> {
        let result: Vec<String> = out.iter().map(|l| l.text.clone()).collect();
        let result = compared(&result);
        let texts = [&self.base, &self.body, &self.author].map(|lines| compared(lines));
        let [base, current, author] = texts.each_ref().map(|lines| tally(lines));
        let all = tally(&result);
        let mut last: Vec<(&str, usize)> = result
            .iter()
            .enumerate()
            .filter(|(at, line)| !line.trim().is_empty() && !settled.iter().any(|r| r.contains(at)))
            .map(|(at, line)| (line.as_str(), at))
            .collect::<HashMap<_, _>>()
            .into_iter()
            .collect();
        last.sort_by_key(|&(_, at)| at);
        last.into_iter()
            .filter_map(|(line, at)| {
                let n = |t: &HashMap<&str, usize>| t.get(line).copied().unwrap_or(0);
                let (b, o, t, m) = (n(&base), n(&current), n(&author), n(&all));
                let doubt = if m > b.max(o).max(t) {
                    Doubt::Twice
                } else if o.min(t) < b && b <= m {
                    Doubt::LeftOver
                } else {
                    return None;
                };
                Some(Check {
                    line: number(at),
                    text: out[at].text.clone(),
                    doubt,
                })
            })
            .collect()
    }
}

fn plain_lines(lines: &[String]) -> Vec<Line> {
    lines
        .iter()
        .map(|text| Line {
            text: text.clone(),
            own: None,
        })
        .collect()
}

fn tally(lines: &[String]) -> HashMap<&str, usize> {
    lines.iter().fold(HashMap::new(), |mut n, line| {
        *n.entry(line.as_str()).or_default() += 1;
        n
    })
}

/// How many references of the text name the label of a mark.
fn references(text: &str, mark: &Taken) -> usize {
    let Some(name) = mark
        .source
        .strip_prefix("@label")
        .filter(|_| mark.kind == MarkKind::Label)
        .map(str::trim)
    else {
        return 0;
    };
    text.match_indices("[ref")
        .filter(|(at, _)| {
            let rest = &text[at + 1..];
            let end = rest.find([']', '\n']).unwrap_or(rest.len());
            rest[..end]
                .split_whitespace()
                .skip(1)
                .any(|word| word.trim_end_matches(':') == name)
        })
        .count()
}

/// Where the marks go back: above which lines, and at which characters of which lines.
#[derive(Default)]
struct Return {
    above: HashMap<usize, Vec<usize>>,
    inside: HashMap<usize, Vec<(usize, usize)>>,
    /// The marks with nothing left to be on.
    lost: Vec<usize>,
    /// The marks whose line or code block the author changed, and the line they are on now.
    moved: Vec<(usize, usize)>,
}

/// The manuscript's body and the merged one, to find a block of the first in the second.
struct Blocks<'a> {
    own: &'a [String],
    own_kinds: Vec<LineKind>,
    out: &'a [Line],
    lines: Vec<String>,
    kinds: Vec<LineKind>,
    /// The line of the merged body that each line of the manuscript's body is.
    stays: HashMap<usize, usize>,
    around: &'a HashMap<usize, Range<usize>>,
    /// The only line with a text, or the only code block, in each body.
    only_own: HashMap<String, Option<usize>>,
    only_out: HashMap<String, Option<usize>>,
}

/// A line that is compared as a whole: a code block with its lines, any other line alone.
fn whole(lines: &[String], kinds: &[LineKind], at: usize) -> String {
    if kinds[at] == LineKind::Fence {
        code(lines, kinds, at)
    } else {
        lines[at].clone()
    }
}

fn only(lines: &[String], kinds: &[LineKind]) -> HashMap<String, Option<usize>> {
    (0..lines.len())
        .filter(|&i| {
            !matches!(
                kinds[i],
                LineKind::Blank | LineKind::Code | LineKind::FenceEnd
            )
        })
        .fold(HashMap::new(), |mut found, i| {
            found
                .entry(whole(lines, kinds, i))
                .and_modify(|at| *at = None)
                .or_insert(Some(i));
            found
        })
}

impl<'a> Blocks<'a> {
    fn of(own: &'a [String], out: &'a [Line], around: &'a HashMap<usize, Range<usize>>) -> Self {
        let lines: Vec<String> = out.iter().map(|l| l.text.clone()).collect();
        let (own_kinds, kinds) = (kinds(own), kinds(&lines));
        Self {
            only_own: only(own, &own_kinds),
            only_out: only(&lines, &kinds),
            stays: out
                .iter()
                .enumerate()
                .filter_map(|(at, l)| l.own.map(|i| (i, at)))
                .collect(),
            own,
            own_kinds,
            out,
            lines,
            kinds,
            around,
        }
    }

    fn own_whole(&self, i: usize) -> String {
        whole(self.own, &self.own_kinds, i)
    }

    fn out_whole(&self, at: usize) -> String {
        whole(&self.lines, &self.kinds, at)
    }

    fn likeness(&self, i: usize, at: usize) -> Likeness {
        let (own, out) = (self.own_whole(i), self.out_whole(at));
        if self.own_kinds[i] == LineKind::Heading {
            Likeness::of(title(&own), title(&out))
        } else {
            Likeness::of(&own, &out)
        }
    }

    /// The line of the merged body that a line of the manuscript's body is now.
    fn find(&self, i: usize) -> Option<usize> {
        let kind = self.own_kinds[i];
        let fence = kind == LineKind::Fence;
        let stays = self.stays.get(&i).copied();
        // the opening lines of code blocks are all alike, so the block must be too
        if let Some(at) = stays {
            if !fence || (self.kinds[at] == kind && self.likeness(i, at).enough()) {
                return Some(at);
            }
        }
        let text = self.own_whole(i);
        if let (Some(Some(_)), Some(Some(at))) =
            (self.only_own.get(&text), self.only_out.get(&text))
        {
            return Some(*at);
        }
        let near = match (self.around.get(&i), stays) {
            (Some(r), _) => r.clone(),
            (None, Some(at)) => at..at + 1,
            (None, None) => return None,
        };
        let near = if fence {
            near.start.saturating_sub(CODE_AROUND)..(near.end + CODE_AROUND).min(self.out.len())
        } else {
            near
        };
        let mut best: Option<(Likeness, usize)> = None;
        let mut second: Option<Likeness> = None;
        for at in near.filter(|&at| self.kinds[at] == kind) {
            let like = self.likeness(i, at);
            if best.is_none_or(|(b, _)| like.beats(b)) {
                second = best.map(|(b, _)| b);
                best = Some((like, at));
            } else if second.is_none_or(|s| like.beats(s)) {
                second = Some(like);
            }
        }
        best.filter(|(like, _)| like.enough() && second.is_none_or(|s| like.clear_of(s)))
            .map(|(_, at)| at)
    }

    /// Whether the line is another block of the manuscript, which has marks of its own.
    fn is_another(&self, i: usize, at: usize) -> bool {
        self.stays.get(&i) != Some(&at)
            && self.out[at].own.is_some_and(|other| {
                other != i
                    && (self.kinds[at] != LineKind::Fence || self.likeness(other, at).enough())
            })
    }

    /// Whether the author's lines already give the block a label or a caption.
    fn has(&self, at: usize, kind: MarkKind) -> bool {
        let word = if kind == MarkKind::Label {
            "@label "
        } else {
            "@caption "
        };
        let above = (0..at)
            .rev()
            .take_while(|&k| self.kinds[k] == LineKind::Attribute)
            .any(|k| self.out[k].own.is_none() && self.lines[k].starts_with(word));
        let inside = kind != MarkKind::Label
            && self.out[at].own.is_none()
            && self.kinds[at] == LineKind::Fence
            && self.lines[at].contains(" caption=\"");
        above || inside
    }

    /// The line a mark with a line of its own goes above, for a block found at `at`.
    fn above(&self, from: usize, block: usize, at: usize) -> usize {
        let between = (from..block)
            .rev()
            .zip((0..at).rev())
            .take_while(|&(i, k)| self.own[i] == self.lines[k])
            .count();
        at - between
    }

    /// A mark at the end, after which there is no block: it stays when nothing came after it.
    fn at_the_end(&self, from: usize) -> Option<usize> {
        if from == self.own.len() {
            let last = from.checked_sub(1).and_then(|i| self.stays.get(&i));
            return match last {
                Some(&at) if at + 1 == self.out.len() => Some(self.out.len()),
                None if self.own.is_empty() && self.out.is_empty() => Some(0),
                _ => None,
            };
        }
        self.stays
            .get(&from)
            .copied()
            .filter(|&at| block_of(&self.kinds, at).is_none())
    }
}

impl Return {
    fn of(merged: &Merged, out: &[Line], around: &HashMap<usize, Range<usize>>) -> Self {
        if merged.marks.is_empty() {
            return Self::default();
        }
        let blocks = Blocks::of(&merged.body, out, around);
        let mut found: HashMap<usize, Option<usize>> = HashMap::new();
        // a block takes labels and captions from one block of the manuscript only: a second label
        // on it would silently put the first out of use
        let mut held: HashMap<usize, usize> = HashMap::new();
        let mut back = Self::default();
        for (m, mark) in merged.marks.iter().enumerate() {
            let alone = matches!(mark.kind, MarkKind::Label | MarkKind::Caption);
            let block = if alone {
                block_of(&blocks.own_kinds, mark.line)
            } else {
                Some(mark.line)
            };
            let Some(block) = block else {
                match blocks.at_the_end(mark.line) {
                    Some(at) => back.above.entry(at).or_default().push(m),
                    None => back.lost.push(m),
                }
                continue;
            };
            let at = *found.entry(block).or_insert_with(|| blocks.find(block));
            let at = at.filter(|&at| {
                mark.kind == MarkKind::Index
                    || (!blocks.is_another(block, at)
                        && !blocks.has(at, mark.kind)
                        && *held.entry(at).or_insert(block) == block)
            });
            let Some(at) = at else {
                back.lost.push(m);
                continue;
            };
            let (own, new) = (&merged.body[block], &out[at].text);
            let quotes_only = || own.chars().map(straight).eq(new.chars().map(straight));
            let mut changed = blocks.own_whole(block) != blocks.out_whole(at);
            if alone {
                let above = blocks.above(mark.line, block, at);
                back.above.entry(above).or_default().push(m);
            } else {
                let place = if own == new || quotes_only() {
                    changed = changed && mark.kind == MarkKind::CodeCaption;
                    Some(mark.at)
                } else if mark.kind == MarkKind::CodeCaption {
                    Some(new.chars().count())
                } else {
                    beside(own, mark.at, new, &marks::index_word(&mark.source))
                };
                match place {
                    Some(place) => back.inside.entry(at).or_default().push((place, m)),
                    None => {
                        back.lost.push(m);
                        continue;
                    }
                }
            }
            if changed {
                back.moved.push((m, at));
            }
        }
        back.lose_half_ranges(&merged.marks);
        // at one character, the marks stay in the order they had
        back.inside.values_mut().for_each(|marks| marks.sort());
        back
    }

    /// A page range needs both of its ends: when one is lost, so is the other.
    fn lose_half_ranges(&mut self, marks: &[Taken]) {
        let mut open: HashMap<String, Vec<usize>> = HashMap::new();
        let mut pairs: Vec<(usize, usize)> = Vec::new();
        for (m, mark) in marks.iter().enumerate() {
            if mark.kind != MarkKind::Index {
                continue;
            }
            if mark.source.contains(" range=begin") {
                open.entry(mark.source.replacen(" range=begin", "", 1))
                    .or_default()
                    .push(m);
            } else if mark.source.contains(" range=end") {
                let begin = open
                    .get_mut(&mark.source.replacen(" range=end", "", 1))
                    .and_then(Vec::pop);
                pairs.extend(begin.map(|begin| (begin, m)));
            }
        }
        for (begin, end) in pairs {
            let gone = [begin, end].map(|m| self.lost.contains(&m));
            if gone[0] != gone[1] {
                let other = if gone[0] { end } else { begin };
                self.lost.push(other);
                self.moved.retain(|&(m, _)| m != other);
                self.inside
                    .values_mut()
                    .for_each(|marks| marks.retain(|&(_, m)| m != other));
            }
        }
        self.lost.sort_unstable();
    }
}

/// The kind of a character, for the word beside an index entry.
fn letter(c: char) -> u8 {
    match c {
        'A'..='Z' | 'a'..='z' | '0'..='9' | '_' => 0,
        'ァ'..='ヶ' | 'ー' => 1,
        '一'..='龠' | '々' => 2,
        'ぁ'..='ん' => 3,
        _ => 9,
    }
}

const WORD_MOST: usize = 12;

/// The word that ends or starts at a character, as a range.
fn word(line: &[char], at: usize, after: bool) -> Range<usize> {
    let part = |c: &char, first: char| letter(*c) == letter(first) && !"[]:|\\".contains(*c);
    if after {
        let n = line.get(at).map_or(0, |&first| {
            line[at..]
                .iter()
                .take(WORD_MOST)
                .take_while(|c| part(c, first))
                .count()
        });
        at..at + n
    } else {
        let n = at.checked_sub(1).map_or(0, |k| {
            line[..at]
                .iter()
                .rev()
                .take(WORD_MOST)
                .take_while(|c| part(c, line[k]))
                .count()
        });
        at - n..at
    }
}

fn places_of(line: &[char], word: &[char]) -> Vec<usize> {
    let mut out = Vec::new();
    let mut at = 0;
    while at + word.len() <= line.len() {
        if line[at..].starts_with(word) {
            out.push(at);
            at += word.len();
        } else {
            at += 1;
        }
    }
    out
}

/// Where an index entry goes in a line the author changed: beside the word it was beside, when that
/// is still there. `at` is its place in the line it was in, and `term` the word it stands for.
fn beside(own: &str, at: usize, new: &str, term: &str) -> Option<usize> {
    let own: Vec<char> = own.chars().collect();
    let new: Vec<char> = new.chars().collect();
    let term_chars: Vec<char> = term.chars().collect();
    let in_term = |r: &Range<usize>| {
        !r.is_empty() && term.contains(&own[r.clone()].iter().collect::<String>())
    };
    let (next, last) = (word(&own, at, true), word(&own, at, false));
    let (starts, ends) = (
        !term.is_empty() && own[at..].starts_with(&term_chars),
        !term.is_empty() && own[..at].ends_with(&term_chars),
    );
    // the side that has the letters of the entry; the word after it when neither does
    let after = !next.is_empty() && (in_term(&next) || starts || !(in_term(&last) || ends));
    let mut range = if after { next } else { last };
    if after && starts {
        range.end = range.end.max(at + term_chars.len());
    }
    if !after && ends {
        range.start = range.start.min(at - term_chars.len());
    }
    if range.is_empty() {
        return None;
    }
    let beside = &own[range.clone()];
    let (in_own, in_new) = (places_of(&own, beside), places_of(&new, beside));
    let around = |line: &[char], from: usize| {
        let to = from + beside.len();
        (
            line[from.saturating_sub(2)..from].to_vec(),
            line[to..(to + 2).min(line.len())].to_vec(),
        )
    };
    let in_a_row = runs(&own, &new)
        .into_iter()
        .find(|r| r.a <= range.start && range.end <= r.a + r.len)
        .map(|r| r.b + range.start - r.a)
        .filter(|&to| {
            let (was, is) = (around(&own, range.start), around(&new, to));
            in_own.len().max(in_new.len()) == 1 || was.0 == is.0 || was.1 == is.1
        });
    let to = in_a_row.or_else(|| (in_own.len() == 1 && in_new.len() == 1).then(|| in_new[0]))?;
    let to = if after { to } else { to + beside.len() };
    // outside the outermost command it would be in
    Some(
        commands(&new)
            .into_iter()
            .filter(|&(a, b)| a < to && to < b)
            .min()
            .map_or(to, |(a, b)| if after { a } else { b }),
    )
}

#[cfg(test)]
mod tests;
