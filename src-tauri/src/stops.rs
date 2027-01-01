//! Runs that the page preview (docs/adr/0353) and an import (docs/adr/0374) can stop. A number names one
//! run before it starts, so a stop that comes first keeps the program from starting.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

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
pub struct Stops {
    kept: Mutex<Kept>,
    /// Told when a run ends.
    ended: Condvar,
}

#[derive(Default)]
struct Kept {
    page: String,
    next: u64,
    runs: HashMap<u64, Arc<AtomicBool>>,
    /// The works that have begun and not ended, also those asked to stop.
    working: usize,
    /// Aleph quits: nothing begins.
    closing: bool,
}

impl Kept {
    fn stop_runs(&mut self) {
        for (_, asked) in self.runs.drain() {
            asked.store(true, Ordering::SeqCst);
        }
    }
}

impl Stops {
    fn kept(&self) -> MutexGuard<'_, Kept> {
        self.kept.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// A number for one run. `page` names one load of the webview; a new name stops the runs of the
    /// one before, whose results nothing can receive.
    pub fn new_stop(&self, page: String) -> u64 {
        let mut kept = self.kept();
        if kept.page != page {
            kept.page = page;
            kept.stop_runs();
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

    /// Stops every run, lets no other begin, and waits for their ends no longer than `limit`
    /// (docs/adr/0374).
    pub fn stop_all(&self, limit: Duration) {
        let mut kept = self.kept();
        kept.closing = true;
        kept.stop_runs();
        let _ = self
            .ended
            .wait_timeout_while(kept, limit, |kept| kept.working > 0);
    }

    /// Does the work of the number with its stop, and forgets the number. None, without the work,
    /// when the number is not kept: it was stopped, or has ended.
    pub fn run<T>(
        &self,
        number: u64,
        work: impl FnOnce(&Stop) -> Result<Option<T>, String>,
    ) -> Result<Option<T>, String> {
        let asked = {
            let mut kept = self.kept();
            let Some(asked) = kept.runs.get(&number).filter(|_| !kept.closing).cloned() else {
                return Ok(None);
            };
            kept.working += 1;
            asked
        };
        let _forgets = Forgets(self, number);
        work(&Stop(Some(asked)))
    }
}

/// Forgets the number of a run that ends, also by a panic.
struct Forgets<'a>(&'a Stops, u64);

impl Drop for Forgets<'_> {
    fn drop(&mut self) {
        let mut kept = self.0.kept();
        kept.runs.remove(&self.1);
        kept.working -= 1;
        self.0.ended.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsops::testdir;
    use crate::platform::testkit;
    use crate::process::{run, run_input_stoppable, run_stoppable, Out};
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

    #[test]
    fn adr0374_i3_a_program_that_does_not_read_its_input_is_stopped_with_what_it_started() {
        // more than a pipe's buffer
        let input = "x".repeat(1 << 20);
        for (name, script) in [("waits", WAITS), ("leaves", LEAVES)] {
            let d = testdir::fresh(&format!("stops-input-{name}"));
            let started = d.join("started");
            let stops = Stops::default();
            let number = stops.new_stop("page".into());
            let program = testkit::fake_tool(&d, name, script);
            let args = [started.display().to_string()];
            let answer = std::thread::scope(|scope| {
                let run = scope.spawn(|| {
                    stops.run(number, |stop| {
                        run_input_stoppable(&program, &d, &args, &input, stop)
                    })
                });
                wait_for(&started);
                stops.stop(number);
                run.join().unwrap()
            });
            assert_eq!(answer, Ok(None), "{name}");
        }
    }

    // ADR 0374
    #[test]
    fn a_stoppable_program_reads_its_whole_input() {
        let d = testdir::fresh("stops-input-read");
        let input = "a long line of input\n".repeat(50_000);
        let stops = Stops::default();
        let number = stops.new_stop("page".into());
        let out = stops
            .run(number, |stop| {
                run_input_stoppable(&testkit::cat(), &d, &[], &input, stop)
            })
            .unwrap()
            .unwrap();
        assert_eq!((out.code, out.stdout == input), (0, true));
    }

    #[test]
    fn adr0374_i8_quitting_ends_every_program_before_it_goes_on_and_starts_no_other() {
        let d = testdir::fresh("stops-quit");
        let stops = Arc::new(Stops::default());
        let program = testkit::fake_tool(&d, "waits", WAITS);
        let answers = ["a", "b"].map(|name| {
            let started = d.join(name);
            let number = stops.new_stop("page".into());
            let answer = start(&stops, number, program.clone(), &d, &started);
            wait_for(&started);
            answer
        });
        let unused = stops.new_stop("page".into());
        stops.stop_all(LONG);
        assert_eq!(stops.kept().working, 0);
        for answer in answers {
            assert_eq!(answer.recv_timeout(LONG), Ok(Ok(None)));
        }
        let late = d.join("late");
        for number in [unused, stops.new_stop("page".into())] {
            let answer = start(&stops, number, program.clone(), &d, &late);
            assert_eq!(answer.recv_timeout(LONG), Ok(Ok(None)));
        }
        assert!(!late.exists());
    }

    #[test]
    fn adr0374_i8_quitting_waits_no_longer_than_its_limit() {
        let stops = Stops::default();
        stops.stop_all(LONG);
        let stops = Stops::default();
        let number = stops.new_stop("page".into());
        let (begun, begins) = mpsc::channel();
        let (end, ends) = mpsc::channel::<()>();
        let limit = Duration::from_millis(50);
        std::thread::scope(|scope| {
            scope.spawn(|| {
                // a work that looks at no stop, as the writes of a save
                stops.run(number, move |_| {
                    begun.send(()).unwrap();
                    let _ = ends.recv();
                    Ok(Some(()))
                })
            });
            begins.recv().unwrap();
            let start = Instant::now();
            stops.stop_all(limit);
            assert!((limit..LONG).contains(&start.elapsed()));
            drop(end);
        });
    }
}
