//! Runs that the page preview can stop (docs/adr/0353). A number names one run before it starts, so
//! a stop that comes first keeps the program from starting.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

/// Whether a run was asked to stop.
#[derive(Clone, Debug)]
pub struct Stop(Option<Arc<AtomicBool>>);

impl Stop {
    /// Of a run that nothing can stop.
    pub const NEVER: Stop = Stop(None);

    pub fn is_never(&self) -> bool {
        self.0.is_none()
    }

    pub fn asked(&self) -> bool {
        self.0
            .as_ref()
            .is_some_and(|asked| asked.load(Ordering::SeqCst))
    }

    /// An error once the stop is asked. It has no text: a stopped run gives none of its errors.
    pub fn unless_asked(&self) -> Result<(), String> {
        if self.asked() {
            Err(String::new())
        } else {
            Ok(())
        }
    }
}

/// The runs that can be stopped, by the number that `new_stop` gave.
#[derive(Default)]
pub struct Stops(Mutex<Kept>);

#[derive(Default)]
struct Kept {
    page: String,
    next: u64,
    runs: HashMap<u64, Arc<AtomicBool>>,
}

impl Stops {
    fn kept(&self) -> MutexGuard<'_, Kept> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// A number for one run. `page` names one load of the webview; a new name stops the runs of the
    /// one before, whose results nothing can receive.
    pub fn new_stop(&self, page: String) -> u64 {
        let mut kept = self.kept();
        if kept.page != page {
            kept.page = page;
            for (_, asked) in kept.runs.drain() {
                asked.store(true, Ordering::SeqCst);
            }
        }
        let number = kept.next;
        kept.next += 1;
        kept.runs.insert(number, Arc::default());
        number
    }

    /// Stops the run, or keeps it from starting; does nothing for one that has ended.
    pub fn stop(&self, number: u64) {
        if let Some(asked) = self.kept().runs.remove(&number) {
            asked.store(true, Ordering::SeqCst);
        }
    }

    /// Does the work of the number with its stop, and forgets the number. None, without the work,
    /// when the number is not kept: it was stopped, or has ended.
    pub fn run<T>(
        &self,
        number: u64,
        work: impl FnOnce(&Stop) -> Result<Option<T>, String>,
    ) -> Result<Option<T>, String> {
        let asked = self.kept().runs.get(&number).cloned();
        let Some(asked) = asked else {
            return Ok(None);
        };
        let _forgets = Forgets(self, number);
        work(&Stop(Some(asked)))
    }
}

/// Forgets the number of a run that ends, also by a panic.
struct Forgets<'a>(&'a Stops, u64);

impl Drop for Forgets<'_> {
    fn drop(&mut self) {
        self.0.kept().runs.remove(&self.1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsops::testdir;
    use crate::platform::testkit;
    use crate::process::{run, run_stoppable, Out};
    use std::path::{Path, PathBuf};
    use std::sync::mpsc::{self, Receiver};
    use std::time::{Duration, Instant};

    const LONG: Duration = Duration::from_secs(50);
    /// Tells that it runs, and waits for a child; and one that ends before the child it leaves.
    const WAITS: &str = "sleep 60 &\necho > \"$1\"\nwait\n";
    const LEAVES: &str = "sleep 60 &\necho > \"$1\"\n";

    fn wait_for(path: &Path) {
        let start = Instant::now();
        while !path.exists() {
            assert!(start.elapsed() < LONG, "{} was not made", path.display());
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    /// Runs a program as `tool_stoppable` does, on another thread. The answer comes only when every
    /// process that has the program's output has ended.
    fn start(
        stops: &Arc<Stops>,
        number: u64,
        program: PathBuf,
        dir: &Path,
        started: &Path,
    ) -> Receiver<Result<Option<Out>, String>> {
        let (send, answer) = mpsc::channel();
        let (stops, dir) = (stops.clone(), dir.to_owned());
        let args = [started.display().to_string()];
        std::thread::spawn(move || {
            let _ = send.send(stops.run(number, |stop| run_stoppable(&program, &dir, &args, stop)));
        });
        answer
    }

    fn numbers(stops: &Stops) -> Vec<u64> {
        let mut numbers: Vec<_> = stops.kept().runs.keys().copied().collect();
        numbers.sort();
        numbers
    }

    #[test]
    fn adr0353_i1_i8_a_stopped_program_ends_with_what_it_started() {
        for (name, script) in [("waits", WAITS), ("leaves", LEAVES)] {
            let d = testdir::fresh(&format!("stops-{name}"));
            let started = d.join("started");
            let stops = Arc::new(Stops::default());
            let number = stops.new_stop("page".into());
            let program = testkit::fake_tool(&d, name, script);
            let answer = start(&stops, number, program, &d, &started);
            wait_for(&started);
            assert_eq!(numbers(&stops), [number], "{name}");
            stops.stop(number);
            assert_eq!(answer.recv_timeout(LONG), Ok(Ok(None)), "{name}");
            assert!(numbers(&stops).is_empty(), "{name}");
        }
    }

    #[test]
    fn adr0353_i3_stopping_one_program_leaves_the_other_to_its_end() {
        let d = testdir::fresh("stops-two");
        let stops = Arc::new(Stops::default());
        let [first, second] = [0, 1].map(|_| stops.new_stop("page".into()));
        let [a, b, go] = ["a", "b", "go"].map(|name| d.join(name));
        let waits = testkit::fake_tool(&d, "waits", WAITS);
        let script = format!(
            "echo > \"$1\"\nwhile [ ! -e {} ]; do sleep 0.05; done\necho out\necho err >&2\nexit 3\n",
            testkit::quoted(&go)
        );
        let ends = testkit::fake_tool(&d, "ends", &script);
        let stopped = start(&stops, first, waits, &d, &a);
        let other = start(&stops, second, ends, &d, &b);
        wait_for(&a);
        wait_for(&b);
        stops.stop(first);
        assert_eq!(stopped.recv_timeout(LONG), Ok(Ok(None)));
        // a stop of a run that has ended reaches no other
        stops.stop(first);
        std::fs::write(&go, "").unwrap();
        let out = other.recv_timeout(LONG).unwrap().unwrap().unwrap();
        assert_eq!(
            (out.code, out.stdout.as_str(), out.stderr.as_str()),
            (3, "out\n", "err\n")
        );
        assert!(numbers(&stops).is_empty());
    }

    #[test]
    fn adr0353_i2_i8_a_stop_that_comes_first_keeps_the_program_from_starting() {
        let d = testdir::fresh("stops-first");
        let started = d.join("started");
        let stops = Arc::new(Stops::default());
        let number = stops.new_stop("page".into());
        stops.stop(number);
        assert!(numbers(&stops).is_empty());
        let program = testkit::fake_tool(&d, "tool", "echo > \"$1\"\n");
        // a number that was never given starts nothing either
        for number in [number, 99] {
            let answer = start(&stops, number, program.clone(), &d, &started);
            assert_eq!(answer.recv_timeout(LONG), Ok(Ok(None)));
        }
        assert!(!started.exists());
    }

    #[test]
    fn adr0353_i1_i8_another_load_of_the_page_stops_the_runs_of_the_one_before() {
        let d = testdir::fresh("stops-load");
        let started = d.join("started");
        let stops = Arc::new(Stops::default());
        let running = stops.new_stop("one".into());
        let unused = stops.new_stop("one".into());
        assert_eq!(numbers(&stops), [running, unused]);
        let program = testkit::fake_tool(&d, "waits", WAITS);
        let answer = start(&stops, running, program, &d, &started);
        wait_for(&started);
        let next = stops.new_stop("two".into());
        assert_eq!(answer.recv_timeout(LONG), Ok(Ok(None)));
        assert_eq!(numbers(&stops), [next]);
        assert!(![running, unused].contains(&next));
    }

    #[test]
    fn adr0353_i8_a_run_that_ends_or_fails_is_forgotten() {
        let d = testdir::fresh("stops-ends");
        let stops = Stops::default();
        // more output than a pipe's buffer, on both streams
        let script = "head -c 300000 /dev/zero | tr '\\0' a\nhead -c 300000 /dev/zero | tr '\\0' b >&2\nexit 7\n";
        let program = testkit::fake_tool(&d, "tool", script);
        let number = stops.new_stop("page".into());
        let out = stops.run(number, |stop| run_stoppable(&program, &d, &[], stop));
        assert_eq!(out, Ok(Some(run(&program, &d, &[]).unwrap())));
        assert!(numbers(&stops).is_empty());
        let number = stops.new_stop("page".into());
        assert!(stops
            .run(number, |stop| run_stoppable(&d.join("none"), &d, &[], stop))
            .is_err());
        assert!(numbers(&stops).is_empty());
    }
}
