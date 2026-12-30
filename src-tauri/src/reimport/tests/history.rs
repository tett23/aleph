//! The check of docs/adr/0368 (A6, A7) on the history of a long manuscript in Markdown, run by hand:
//!
//!   ALEPH_REIMPORT_REPO=<a clone of asciidwango/js-primer> ALEPH_TEST_GOLEM=<golem> \
//!     cargo test --release --lib -- --ignored --nocapture reimport::tests::history
//!
//! For two versions of a chapter some time apart, in both directions, an editor changes 5%, 20% or 50%
//! of the paragraphs of the older one and marks its headings and words. It prints the places to settle
//! and the marks that went, and fails when a label is on another heading, while its own is still there, without being listed.
use super::super::*;
use std::process::{Command, Stdio};

const DAY: u64 = 86_400;
const EDITS: [&str; 5] = ["ここでは", "つまり", "まず", "この値を", "かならず"];

fn run(command: &mut Command, input: &str) -> Option<String> {
    use std::io::Write;
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut stdin = child.stdin.take().unwrap();
    let input = input.to_owned();
    let writer = std::thread::spawn(move || stdin.write_all(input.as_bytes()));
    let out = child.wait_with_output().unwrap();
    let _ = writer.join();
    out.status
        .success()
        .then(|| String::from_utf8(out.stdout).unwrap())
}

/// The same numbers at every run.
struct Dice(u64);

impl Dice {
    fn below(&mut self, n: usize) -> usize {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 33) as usize % n
    }
}

/// The stretches of a paragraph with no command, code, link or mathematics in or beside them.
fn words(line: &[char]) -> Vec<Range<usize>> {
    if line.iter().any(|c| "`$\\<{|".contains(*c)) {
        return vec![];
    }
    let mut out = vec![];
    let (mut depth, mut from) = (0usize, None);
    for (i, &c) in line.iter().enumerate() {
        depth += usize::from(c == '[');
        let plain = depth == 0 && !"：。、\"#-*".contains(c);
        depth = depth.saturating_sub(usize::from(c == ']'));
        match (plain, from) {
            (true, None) => from = Some(i),
            (false, Some(start)) => {
                out.push(start..i);
                from = None;
            }
            _ => {}
        }
    }
    out.extend(from.map(|start| start..line.len()));
    out.retain(|r| r.len() >= 6);
    out
}

fn edited(base: &str, percent: usize, dice: &mut Dice) -> String {
    let lines: Vec<String> = base.split('\n').map(str::to_owned).collect();
    let mut n = 0;
    lines
        .iter()
        .zip(kinds(&lines))
        .flat_map(|(line, kind)| {
            n += 1;
            let mut chars: Vec<char> = line.chars().collect();
            match kind {
                LineKind::Heading => vec![format!("@label x-{n}"), line.clone()],
                LineKind::Fence => vec![format!("{line} caption=\"例{n}\"")],
                LineKind::Text => {
                    if dice.below(100) < percent {
                        let places = words(&chars);
                        if !places.is_empty() {
                            let r = places[dice.below(places.len())].clone();
                            let at = r.start + dice.below(r.len() - 3);
                            let cut = dice.below(4);
                            chars.splice(at..at + cut, EDITS[dice.below(EDITS.len())].chars());
                        }
                    }
                    let places = words(&chars);
                    if n % 2 == 0 && !places.is_empty() {
                        let r = places[dice.below(places.len())].clone();
                        let word: String = chars[r.start..r.start + 3].iter().collect();
                        let mark = format!("[index reading=よみ{n}: {word}]");
                        chars.splice(r.start..r.start, mark.chars());
                    }
                    vec![chars.into_iter().collect()]
                }
                _ => vec![line.clone()],
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn id(heading: &str) -> Option<&str> {
    let at = heading.rfind("{#")?;
    heading[at + 2..].split('}').next()
}

/// The labels of a manuscript, with the headings they are on.
fn labels(text: &str) -> HashMap<&str, &str> {
    let lines: Vec<&str> = text.split('\n').collect();
    lines
        .iter()
        .enumerate()
        .filter(|(_, l)| l.starts_with("@label x-"))
        .filter_map(|(i, l)| {
            let on = lines[i + 1..]
                .iter()
                .find(|l| !l.is_empty() && !l.starts_with('@'))?;
            Some((*l, *on))
        })
        .collect()
}

#[test]
#[ignore = "needs a clone of a long manuscript and golem"]
fn a_long_manuscript_edited_and_imported_again() {
    let repo = std::env::var("ALEPH_REIMPORT_REPO").expect("ALEPH_REIMPORT_REPO");
    let golem = std::env::var("ALEPH_TEST_GOLEM").expect("ALEPH_TEST_GOLEM");
    let git = |args: &[&str]| run(Command::new("git").args(["-C", &repo]).args(args), "");
    let import = |md: &str| {
        run(
            Command::new(&golem).args([
                "import",
                "markdown",
                "--dialect",
                "gfm",
                "-",
                "--output",
                "-",
            ]),
            md,
        )
    };
    let mut wrong = vec![];
    let mut seen: [(Vec<usize>, usize); 3] = Default::default();
    let mut pairs = 0;
    for file in git(&["ls-files", "*.md"]).unwrap().lines() {
        let at = |commit: &str| git(&["show", &format!("{commit}:{file}")]);
        if at("HEAD").is_none_or(|t| t.lines().count() < 200) {
            continue;
        }
        let log = git(&["log", "--first-parent", "--format=%ct %H", "--", file]).unwrap();
        let mut log: Vec<(u64, &str)> = log
            .lines()
            .filter_map(|l| l.split_once(' '))
            .map(|(t, h)| (t.parse().unwrap(), h))
            .collect();
        log.reverse();
        for days in [7, 30, 180, 730] {
            let apart: Vec<(&str, &str)> = log
                .iter()
                .filter_map(|&(t, a)| {
                    let (_, b) = log.iter().rfind(|&&(u, _)| u <= t + days * DAY)?;
                    (*b != a).then_some((a, *b))
                })
                .collect();
            for (a, b) in apart.iter().step_by(apart.len().div_ceil(3).max(1)) {
                let texts = [a, b].map(|c| at(c).as_deref().and_then(import));
                let [Some(one), Some(two)] = texts else {
                    continue;
                };
                if one == two || one.lines().count() < 150 {
                    continue;
                }
                for (base, author) in [(&one, &two), (&two, &one)] {
                    pairs += 1;
                    for (k, percent) in [5, 20, 50].into_iter().enumerate() {
                        let mut dice = Dice((pairs * 100 + percent) as u64);
                        let current = edited(base, percent, &mut dice);
                        let merged = Merged::of(base, &current, author);
                        let every = [Pick::Author, Pick::Current];
                        let picks: Vec<_> = merged
                            .places()
                            .iter()
                            .map(|_| Some(every[dice.below(2)]))
                            .collect();
                        let out = merged.settle(&picks);
                        seen[k].0.push(picks.len());
                        seen[k].1 += out.report.lost.len();
                        let was = labels(&current);
                        for (label, on) in labels(&out.text) {
                            let listed = out.report.moved.iter().any(|m| m.mark.source == label);
                            let stays = id(was[label])
                                .is_some_and(|id| out.text.contains(&format!("{{#{id}}}")));
                            if stays && id(on) != id(was[label]) && title(on) != title(was[label]) {
                                wrong.push((
                                    file.to_owned(),
                                    was[label].to_owned(),
                                    on.to_owned(),
                                    listed,
                                ));
                            }
                        }
                    }
                }
            }
        }
    }
    println!("{pairs} pairs");
    for ((places, lost), percent) in seen.iter_mut().zip([5, 20, 50]) {
        places.sort_unstable();
        let (middle, most) = (places[places.len() / 2], places[places.len() - 1]);
        println!("{percent}%: places to settle {middle} in the middle, {most} at most; {lost} marks lost");
        assert!(percent == 50 || most <= 30, "A6: {percent}%: {most}");
    }
    println!("labels on another heading while their own is still there: {wrong:#?}");
    assert!(wrong.iter().all(|w| w.3), "A7");
}
