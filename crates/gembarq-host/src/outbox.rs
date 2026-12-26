//! Files and lines that wait on this PC until their folder can be reached (A-76).
//!
//! What is put here is on this PC's disk before [`Outbox::put`] returns, so neither a network that is
//! down nor a restart loses it. One thread per folder sends it, oldest first, and tries again every
//! few seconds while the folder is away.
//!
//! On disk an entry is two files: `<number>.data` with the content and `<number>.json` with where it
//! goes. The second one is written last and removed first, so it says whether the entry counts.
//! An entry is sent at least once: a PC that loses power while it sends can send it again.

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock, PoisonError, Weak};
use std::time::{Duration, Instant, SystemTime};

use serde::{Deserialize, Serialize};

/// Lines for one file are kept together up to this size.
const MAX_LINES_BYTES: u64 = 1024 * 1024;

/// How an [`Outbox`] works.
#[derive(Debug, Clone)]
pub struct OutboxOptions {
    /// Folder on this PC. Made when it is first needed.
    pub dir: PathBuf,
    /// Most bytes kept at a time.
    pub max_bytes: u64,
    /// Forgets the oldest entries when it is full, rather than refusing new ones.
    pub drop_oldest: bool,
    /// How long to wait before a folder that is away is tried again.
    pub retry: Duration,
    /// How long lines are collected before they are sent.
    pub collect: Duration,
    /// How long [`Outbox::put`] waits for the folder to take the entry.
    pub wait: Duration,
}

impl OutboxOptions {
    /// Usual behavior for what an app saves: nothing is ever forgotten.
    #[must_use]
    pub fn new(dir: PathBuf, max_bytes: u64) -> Self {
        Self {
            dir,
            max_bytes,
            drop_oldest: false,
            retry: Duration::from_secs(10),
            collect: Duration::ZERO,
            wait: Duration::from_secs(2),
        }
    }
}

/// What to put in a folder.
#[derive(Debug, Clone, Copy)]
pub enum Content<'a> {
    /// A copy of this file. It gets a free name.
    File(&'a Path),
    /// A line at the end of a file.
    Line(&'a str),
}

/// What became of an entry when [`Outbox::put`] returned.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Put {
    /// The name in the folder; the wanted one while the entry still waits.
    pub name: String,
    /// The folder has it.
    pub sent: bool,
}

/// Something worth telling about.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OutboxEvent {
    /// A folder cannot be reached, or takes no files. Told once, until it works again.
    Away {
        /// The folder.
        folder: String,
        /// Why, in words.
        problem: String,
    },
    /// Everything that waited for the folder is there now.
    Sent {
        /// The folder.
        folder: String,
    },
    /// The outbox is full and forgot its oldest entries. Told once, until everything was sent.
    Dropped {
        /// The folder.
        folder: String,
    },
}

type Listener = Arc<dyn Fn(OutboxEvent) + Send + Sync>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Kind {
    File,
    Lines,
}

/// `<number>.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Label {
    folder: String,
    /// Folders inside the folder, outermost first.
    into: Vec<String>,
    name: String,
    kind: Kind,
}

#[derive(Debug, Default)]
struct Sent {
    name: Mutex<Option<String>>,
    told: Condvar,
}

#[derive(Debug)]
struct Entry {
    number: u64,
    label: Label,
    bytes: u64,
    /// It is being sent, so nothing may be added to it.
    sending: bool,
    /// It may be in the folder already, all of it or a part.
    tried: bool,
    sent: Arc<Sent>,
}

#[derive(Debug, Default)]
struct Queue {
    entries: VecDeque<Entry>,
    /// A thread takes care of this queue.
    working: bool,
    /// Try now rather than after the usual wait.
    poke: bool,
    /// Why the last try failed.
    problem: Option<String>,
    dropped: bool,
    trying_since: Option<Instant>,
}

#[derive(Default)]
struct State {
    places: BTreeMap<String, PathBuf>,
    queues: HashMap<String, Queue>,
    next: u64,
    bytes: u64,
    listener: Option<Listener>,
}

struct Inner {
    options: OutboxOptions,
    state: Mutex<State>,
    wake: Condvar,
}

/// See the [module docs](self).
#[derive(Clone)]
pub struct Outbox {
    inner: Arc<Inner>,
}

impl std::fmt::Debug for Outbox {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Outbox")
            .field("options", &self.inner.options)
            .finish_non_exhaustive()
    }
}

impl Outbox {
    /// Opens the outbox in `options.dir` with what an earlier run left in it. Nothing is sent before
    /// [`Self::set_places`] says where the folders are.
    #[must_use]
    pub fn open(options: OutboxOptions) -> Self {
        let mut state = State::default();
        load(&options.dir, &mut state);
        Self {
            inner: Arc::new(Inner {
                options,
                state: Mutex::new(state),
                wake: Condvar::new(),
            }),
        }
    }

    /// The outbox of this process for `options.dir`, open until the process ends. A package that is
    /// loaded again gets the same one, so nothing is sent twice.
    #[must_use]
    pub fn shared(options: OutboxOptions) -> Self {
        static OPEN: OnceLock<Mutex<HashMap<PathBuf, Outbox>>> = OnceLock::new();
        let mut open = OPEN
            .get_or_init(Mutex::default)
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        open.entry(options.dir.clone())
            .or_insert_with(|| Self::open(options))
            .clone()
    }

    /// Says where the folders are on this PC, and starts sending what waits for them.
    pub fn set_places(&self, places: BTreeMap<String, PathBuf>) {
        let mut st = self.inner.lock();
        st.places = places;
        let waiting: Vec<String> = st
            .queues
            .iter()
            .filter(|(_, q)| !q.entries.is_empty())
            .map(|(f, _)| f.clone())
            .collect();
        for folder in waiting {
            self.inner.start(&mut st, &folder);
        }
        self.inner.wake.notify_all();
    }

    /// Tells `listener` when a folder goes away and when everything was sent.
    pub fn listen(&self, listener: impl Fn(OutboxEvent) + Send + Sync + 'static) {
        self.inner.lock().listener = Some(Arc::new(listener));
    }

    /// How many files wait for `folder`.
    #[must_use]
    pub fn waiting(&self, folder: &str) -> usize {
        self.inner
            .lock()
            .queues
            .get(folder)
            .map_or(0, |q| q.entries.len())
    }

    /// Tries `folder` now, because it was seen to be there.
    pub fn poke(&self, folder: &str) {
        if let Some(q) = self.inner.lock().queues.get_mut(folder)
            && q.problem.is_some()
        {
            q.poke = true;
            self.inner.wake.notify_all();
        }
    }

    /// Keeps `content` on this PC and sends it to `folder` as `name`, in the folders `into` inside it.
    /// Waits a moment for the folder to take it, unless the folder is known to be away.
    pub fn put(
        &self,
        folder: &str,
        into: &[String],
        name: &str,
        content: Content<'_>,
    ) -> std::io::Result<Put> {
        let inner = &self.inner;
        let label = Label {
            folder: folder.to_string(),
            into: into.to_vec(),
            name: name.to_string(),
            kind: match content {
                Content::File(_) => Kind::File,
                Content::Line(_) => Kind::Lines,
            },
        };
        let sent = match content {
            Content::File(src) => inner.keep_file(src, label)?,
            Content::Line(line) => inner.keep_line(line, label)?,
        };
        let hopeful = {
            let mut st = inner.lock();
            inner.start(&mut st, folder);
            inner.wake.notify_all();
            st.places.contains_key(folder)
                && st.queues.get(folder).is_none_or(|q| {
                    q.problem.is_none()
                        && q.trying_since
                            .is_none_or(|t| t.elapsed() < inner.options.wait)
                })
        };
        let collects = matches!(content, Content::Line(_)) && !inner.options.collect.is_zero();
        let mut got = sent.name.lock().unwrap_or_else(PoisonError::into_inner);
        if hopeful && !collects {
            got = sent
                .told
                .wait_timeout_while(got, inner.options.wait, |n| n.is_none())
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
        Ok(Put {
            sent: got.is_some(),
            name: got.clone().unwrap_or_else(|| name.to_string()),
        })
    }
}

impl Inner {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn data(&self, number: u64) -> PathBuf {
        self.options.dir.join(format!("{number:016}.data"))
    }

    fn label(&self, number: u64) -> PathBuf {
        self.options.dir.join(format!("{number:016}.json"))
    }

    /// Makes room for `more` bytes, or says that there is none.
    fn make_room(&self, st: &mut State, more: u64) -> std::io::Result<Vec<OutboxEvent>> {
        let mut events = Vec::new();
        while st.bytes.saturating_add(more) > self.options.max_bytes {
            let oldest = st
                .queues
                .iter()
                .filter_map(|(f, q)| {
                    let e = q.entries.iter().find(|e| !e.sending)?;
                    Some((e.number, f.clone()))
                })
                .min();
            let (Some((number, folder)), true) = (oldest, self.options.drop_oldest) else {
                return Err(std::io::Error::other(format!(
                    "{} MB already wait on this PC to be sent, and it keeps no more than that",
                    self.options.max_bytes / (1024 * 1024)
                )));
            };
            self.forget(st, &folder, number);
            if let Some(q) = st.queues.get_mut(&folder)
                && !std::mem::replace(&mut q.dropped, true)
            {
                events.push(OutboxEvent::Dropped { folder });
            }
        }
        Ok(events)
    }

    /// Takes an entry out of the queue and off the disk.
    fn forget(&self, st: &mut State, folder: &str, number: u64) -> Option<Entry> {
        let q = st.queues.get_mut(folder)?;
        let at = q.entries.iter().position(|e| e.number == number)?;
        let entry = q.entries.remove(at)?;
        st.bytes = st.bytes.saturating_sub(entry.bytes);
        let _ = std::fs::remove_file(self.label(number));
        let _ = std::fs::remove_file(self.data(number));
        Some(entry)
    }

    fn keep_file(&self, src: &Path, label: Label) -> std::io::Result<Arc<Sent>> {
        let bytes = std::fs::metadata(src)?.len();
        std::fs::create_dir_all(&self.options.dir)?;
        let (number, events) = {
            let mut st = self.lock();
            let events = self.make_room(&mut st, bytes)?;
            // Reserved now, so that two files copied at the same time both fit.
            st.bytes += bytes;
            st.next += 1;
            (st.next, events)
        };
        self.tell(events);
        let done = std::fs::copy(src, self.data(number))
            .and_then(|_| sync(&self.data(number)))
            .and_then(|()| self.write_label(number, &label));
        let mut st = self.lock();
        if let Err(e) = done {
            st.bytes = st.bytes.saturating_sub(bytes);
            let _ = std::fs::remove_file(self.data(number));
            return Err(e);
        }
        Ok(add(&mut st, number, label, bytes))
    }

    fn keep_line(&self, line: &str, label: Label) -> std::io::Result<Arc<Sent>> {
        let text = one_line(line);
        let more = text.len() as u64;
        std::fs::create_dir_all(&self.options.dir)?;
        let mut st = self.lock();
        let events = self.make_room(&mut st, more)?;
        // The last entry for the same file takes the line, unless it is on its way.
        let last = st.queues.get_mut(&label.folder).and_then(|q| {
            q.entries
                .iter_mut()
                .rev()
                .find(|e| e.label.name == label.name && e.label.into == label.into)
        });
        let sent = match last {
            Some(e)
                if e.label.kind == Kind::Lines
                    && !e.sending
                    && e.bytes + more <= MAX_LINES_BYTES =>
            {
                let (number, before, sent) = (e.number, e.bytes, Arc::clone(&e.sent));
                self.append(&self.data(number), &text, before)?;
                e.bytes += more;
                st.bytes += more;
                sent
            }
            _ => {
                st.next += 1;
                let number = st.next;
                let done = self
                    .append(&self.data(number), &text, 0)
                    .and_then(|()| self.write_label(number, &label));
                if let Err(e) = done {
                    let _ = std::fs::remove_file(self.data(number));
                    return Err(e);
                }
                st.bytes += more;
                add(&mut st, number, label, more)
            }
        };
        drop(st);
        self.tell(events);
        Ok(sent)
    }

    /// Adds to a kept file of `before` bytes; a disk that is full leaves no half line in it.
    fn append(&self, path: &Path, text: &str, before: u64) -> std::io::Result<()> {
        let mut f = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)?;
        let done = f.write_all(text.as_bytes()).and_then(|()| {
            // Log lines come many a second and are in the log file too.
            if self.options.collect.is_zero() {
                f.sync_data()
            } else {
                Ok(())
            }
        });
        if done.is_err() {
            let _ = f.set_len(before);
        }
        done
    }

    fn write_label(&self, number: u64, label: &Label) -> std::io::Result<()> {
        let part = self.options.dir.join(format!("{number:016}.part"));
        let mut f = std::fs::File::create(&part)?;
        f.write_all(&serde_json::to_vec(label)?)?;
        if self.options.collect.is_zero() {
            f.sync_data()?;
        }
        drop(f);
        std::fs::rename(&part, self.label(number))
    }

    fn tell(&self, events: Vec<OutboxEvent>) {
        if events.is_empty() {
            return;
        }
        let listener = self.lock().listener.clone();
        if let Some(l) = listener {
            for e in events {
                l(e);
            }
        }
    }

    /// Has a thread look after `folder`, when there is something to send and somewhere to send it.
    fn start(self: &Arc<Self>, st: &mut State, folder: &str) {
        if !st.places.contains_key(folder) {
            return;
        }
        let Some(q) = st.queues.get_mut(folder) else {
            return;
        };
        if q.working || q.entries.is_empty() {
            return;
        }
        let (me, name) = (Arc::downgrade(self), folder.to_string());
        q.working = std::thread::Builder::new()
            .name("gembarq-outbox".into())
            .spawn(move || work(&me, &name))
            .is_ok();
    }

    /// Waits until it is time to try again: after `time`, or sooner when somebody pokes.
    fn pause(&self, folder: &str, time: Duration) {
        let until = Instant::now() + time;
        let mut st = self.lock();
        loop {
            if let Some(q) = st.queues.get_mut(folder)
                && std::mem::take(&mut q.poke)
            {
                return;
            }
            let Some(left) = until
                .checked_duration_since(Instant::now())
                .filter(|d| !d.is_zero())
            else {
                return;
            };
            st = self
                .wake
                .wait_timeout(st, left)
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
    }

    /// Remembers how the last try went, and tells about it when that changed.
    fn note(&self, folder: &str, problem: Option<String>) {
        let mut events = Vec::new();
        {
            let mut st = self.lock();
            if let Some(q) = st.queues.get_mut(folder) {
                q.trying_since = None;
                let folder = folder.to_string();
                match (&q.problem, &problem) {
                    (None, Some(p)) => events.push(OutboxEvent::Away {
                        folder,
                        problem: p.clone(),
                    }),
                    (Some(_), None) => events.push(OutboxEvent::Sent { folder }),
                    _ => {}
                }
                if problem.is_none() {
                    q.dropped = false;
                }
                q.problem = problem;
            }
        }
        self.tell(events);
    }

    /// Sends everything that waits for `folder`. The error says why something is left.
    fn send_all(&self, folder: &str, root: &Path) -> Result<(), String> {
        std::fs::read_dir(root).map_err(|e| crate::folders::read_problem(&e))?;
        let mut left = None;
        // Lines of one file stay in order: after one that failed, the others for it wait too.
        let mut skip: Vec<(Vec<String>, String)> = Vec::new();
        let mut after = 0;
        loop {
            let (number, label, tried) = {
                let mut st = self.lock();
                let Some(q) = st.queues.get_mut(folder) else {
                    break;
                };
                let Some(e) = q.entries.iter_mut().find(|e| {
                    e.number > after
                        && !skip
                            .iter()
                            .any(|(i, n)| *i == e.label.into && *n == e.label.name)
                }) else {
                    break;
                };
                e.sending = true;
                q.trying_since = Some(Instant::now());
                (e.number, e.label.clone(), e.tried)
            };
            after = number;
            match send(&self.data(number), root, &label, tried, number) {
                Ok(name) => {
                    let gone = self.forget(&mut self.lock(), folder, number);
                    if let Some(e) = gone {
                        *e.sent.name.lock().unwrap_or_else(PoisonError::into_inner) = Some(name);
                        e.sent.told.notify_all();
                    }
                }
                Err(err) => {
                    let mut st = self.lock();
                    let e = st
                        .queues
                        .get_mut(folder)
                        .and_then(|q| q.entries.iter_mut().find(|e| e.number == number));
                    if let Some(e) = e {
                        e.sending = false;
                        e.tried = true;
                    }
                    drop(st);
                    // The folder went away meanwhile: no need to try the others.
                    std::fs::read_dir(root).map_err(|e| crate::folders::read_problem(&e))?;
                    left = Some(format!("cannot save \"{}\": {err}", label.name));
                    skip.push((label.into, label.name));
                }
            }
        }
        left.map_or(Ok(()), Err)
    }
}

/// Looks after one folder until nothing waits for it.
fn work(outbox: &Weak<Inner>, folder: &str) {
    loop {
        let Some(me) = outbox.upgrade() else { return };
        let collect = me.options.collect;
        if !collect.is_zero() {
            me.pause(folder, collect);
        }
        let root = {
            let mut st = me.lock();
            let root = st.places.get(folder).cloned();
            let Some(q) = st.queues.get_mut(folder) else {
                return;
            };
            let Some(root) = root.filter(|_| !q.entries.is_empty()) else {
                q.working = false;
                return;
            };
            q.trying_since = Some(Instant::now());
            root
        };
        let problem = me.send_all(folder, &root).err();
        let failed = problem.is_some();
        me.note(folder, problem);
        if failed {
            me.pause(folder, me.options.retry);
        }
    }
}

fn add(st: &mut State, number: u64, label: Label, bytes: u64) -> Arc<Sent> {
    let sent = Arc::new(Sent::default());
    let q = st.queues.entry(label.folder.clone()).or_default();
    // Copies made at the same time can end in another order than they began.
    let at = q.entries.partition_point(|e| e.number < number);
    q.entries.insert(
        at,
        Entry {
            number,
            label,
            bytes,
            sending: false,
            tried: false,
            sent: Arc::clone(&sent),
        },
    );
    sent
}

/// Reads what an earlier run left. Content without a label was never promised to anybody.
fn load(dir: &Path, st: &mut State) {
    let Ok(files) = std::fs::read_dir(dir) else {
        return;
    };
    let mut labels = BTreeMap::new();
    let mut others = Vec::new();
    for path in files.flatten().map(|e| e.path()) {
        let number = path
            .file_stem()
            .and_then(|s| s.to_str())
            .filter(|s| s.len() == 16)
            .and_then(|s| s.parse::<u64>().ok());
        let (Some(number), Some(ext)) = (number, path.extension().and_then(|e| e.to_str())) else {
            continue;
        };
        st.next = st.next.max(number);
        if ext == "json" {
            let label = std::fs::read(&path)
                .ok()
                .and_then(|b| serde_json::from_slice::<Label>(&b).ok());
            if let Some(label) = label {
                labels.insert(number, label);
            }
        } else if ext == "data" || ext == "part" {
            others.push((number, path));
        }
    }
    for (number, path) in others {
        let data = path.extension().is_some_and(|e| e == "data");
        if data && let Some(label) = labels.remove(&number) {
            let bytes = std::fs::metadata(&path).map_or(0, |m| m.len());
            st.bytes += bytes;
            let folder = label.folder.clone();
            add(st, number, label, bytes);
            if let Some(q) = st.queues.get_mut(&folder)
                && let Some(e) = q.entries.iter_mut().find(|e| e.number == number)
            {
                e.tried = true;
            }
        } else if !path.with_extension("json").exists() {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// `line` with its end. A line break inside would make two lines of one.
pub(crate) fn one_line(line: &str) -> String {
    let mut text = line
        .trim_end()
        .replace("\r\n", " ")
        .replace(['\r', '\n'], " ");
    text.push('\n');
    text
}

fn sync(path: &Path) -> std::io::Result<()> {
    // Windows wants write access for this.
    std::fs::OpenOptions::new()
        .write(true)
        .open(path)?
        .sync_data()
}

/// Puts one entry in its folder and returns the name it got.
fn send(
    data: &Path,
    root: &Path,
    label: &Label,
    tried: bool,
    number: u64,
) -> std::io::Result<String> {
    let dir = crate::folders::make_inside(root, &label.into)?;
    match label.kind {
        Kind::File => {
            if tried && same_content(data, &dir.join(&label.name)) {
                return Ok(label.name.clone());
            }
            let when = std::fs::metadata(data).and_then(|m| m.modified()).ok();
            crate::folders::save_new(data, &dir, &label.name, &number.to_string(), when)
        }
        Kind::Lines => {
            add_lines(&dir.join(&label.name), &std::fs::read(data)?)?;
            Ok(label.name.clone())
        }
    }
}

/// Adds whole lines to a file. A line that an earlier try left half written ends first.
pub(crate) fn add_lines(path: &Path, lines: &[u8]) -> std::io::Result<()> {
    let unfinished = std::fs::File::open(path)
        .and_then(|mut f| {
            f.seek(SeekFrom::End(-1))?;
            let mut last = [0];
            f.read_exact(&mut last)?;
            Ok(last != *b"\n")
        })
        // No file yet, an empty one, or one that may be added to but not read.
        .unwrap_or(false);
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)?;
    if unfinished {
        let mut all = Vec::with_capacity(lines.len() + 1);
        all.push(b'\n');
        all.extend_from_slice(lines);
        f.write_all(&all)?;
    } else {
        f.write_all(lines)?;
    }
    f.sync_data()
}

fn same_content(a: &Path, b: &Path) -> bool {
    let same = || -> std::io::Result<bool> {
        if std::fs::metadata(a)?.len() != std::fs::metadata(b)?.len() {
            return Ok(false);
        }
        let (mut a, mut b) = (
            std::io::BufReader::new(std::fs::File::open(a)?),
            std::io::BufReader::new(std::fs::File::open(b)?),
        );
        let (mut x, mut y) = ([0; 8192], [0; 8192]);
        loop {
            let n = a.read(&mut x)?;
            if n == 0 {
                return Ok(true);
            }
            b.read_exact(&mut y[..n])?;
            if x[..n] != y[..n] {
                return Ok(false);
            }
        }
    };
    same().unwrap_or(false)
}

/// The day of a time in milliseconds since the Unix epoch, in UTC like the lines of the log files.
fn utc_day(now: SystemTime) -> String {
    let ms = now
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    crate::logging::utc_timestamp(ms)[..10].to_string()
}

/// Sends the log lines of the Instancer to a folder as well (`[log.send]`). A logger writes to it.
pub struct LogSender {
    outbox: Outbox,
    into: Vec<String>,
    prefix: String,
    new_folder: crate::logging::NewFolder,
    line: Vec<u8>,
}

/// The one folder of a log outbox.
const LOG_FOLDER: &str = "log";

impl LogSender {
    /// Sends lines to where `[log.send]` says. They wait in `dir`, at most `max_bytes` of them.
    /// `tell` hears when the folder goes away and when it is back.
    #[must_use]
    pub fn new(
        send: &crate::logging::LogSend,
        dir: PathBuf,
        max_bytes: u64,
        tell: impl Fn(OutboxEvent) + Send + Sync + 'static,
    ) -> Self {
        Self::with_options(
            send,
            OutboxOptions {
                drop_oldest: true,
                collect: Duration::from_secs(5),
                ..OutboxOptions::new(dir, max_bytes)
            },
            tell,
        )
    }

    fn with_options(
        send: &crate::logging::LogSend,
        options: OutboxOptions,
        tell: impl Fn(OutboxEvent) + Send + Sync + 'static,
    ) -> Self {
        let outbox = Outbox::open(options);
        outbox.listen(tell);
        outbox.set_places(BTreeMap::from([(
            LOG_FOLDER.to_string(),
            send.root.clone(),
        )]));
        Self {
            outbox,
            into: send.into.clone(),
            prefix: send.prefix.clone(),
            new_folder: send.new_folder,
            line: Vec::new(),
        }
    }
}

impl Write for LogSender {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.line.extend_from_slice(buf);
        Ok(buf.len())
    }

    /// The logger flushes after each line. A line that cannot be kept is in the log file still, so
    /// that is no failure of the logger.
    fn flush(&mut self) -> std::io::Result<()> {
        let line = std::mem::take(&mut self.line);
        let text = String::from_utf8_lossy(&line);
        if text.trim().is_empty() {
            return Ok(());
        }
        let day = utc_day(SystemTime::now());
        let mut into = self.into.clone();
        into.extend(self.new_folder.name_for(&day).map(str::to_string));
        let name = format!("{}{}_{day}.log", self.prefix, crate::logging::LOG_FILE);
        let _ = self
            .outbox
            .put(LOG_FOLDER, &into, &name, Content::Line(&text));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Setup {
        temp: tempfile::TempDir,
        events: Arc<Mutex<Vec<OutboxEvent>>>,
    }

    impl Setup {
        fn new() -> Self {
            let temp = tempfile::tempdir().unwrap();
            std::fs::create_dir(temp.path().join("nas")).unwrap();
            Self {
                temp,
                events: Arc::default(),
            }
        }
        fn nas(&self) -> PathBuf {
            self.temp.path().join("nas")
        }
        fn away(&self) {
            std::fs::rename(self.nas(), self.temp.path().join("unplugged")).unwrap();
        }
        fn back(&self) {
            std::fs::rename(self.temp.path().join("unplugged"), self.nas()).unwrap();
        }
        fn options(&self) -> OutboxOptions {
            OutboxOptions {
                retry: Duration::from_millis(20),
                ..OutboxOptions::new(self.temp.path().join("outbox"), 1024 * 1024)
            }
        }
        fn open(&self, options: OutboxOptions) -> Outbox {
            let o = Outbox::open(options);
            let events = Arc::clone(&self.events);
            o.listen(move |e| events.lock().unwrap().push(e));
            o.set_places(BTreeMap::from([("logs".to_string(), self.nas())]));
            o
        }
        fn src(&self, text: &str) -> PathBuf {
            let p = self.temp.path().join("src.csv");
            std::fs::write(&p, text).unwrap();
            p
        }
        fn kept(&self) -> usize {
            std::fs::read_dir(self.temp.path().join("outbox")).map_or(0, Iterator::count)
        }
    }

    fn until(what: &str, f: impl Fn() -> bool) {
        let t = Instant::now();
        while !f() {
            assert!(t.elapsed() < Duration::from_secs(10), "never: {what}");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    fn day() -> Vec<String> {
        vec!["2026-12-26".into()]
    }

    #[test]
    fn a_folder_that_is_there_gets_it_at_once() {
        let s = Setup::new();
        let o = s.open(s.options());
        let src = s.src("a");
        let put = o.put("logs", &day(), "r.csv", Content::File(&src)).unwrap();
        assert_eq!((put.name.as_str(), put.sent), ("r.csv", true));
        let put = o.put("logs", &day(), "r.csv", Content::File(&src)).unwrap();
        assert_eq!((put.name.as_str(), put.sent), ("r (2).csv", true));
        assert_eq!(o.waiting("logs"), 0);
        assert_eq!(s.kept(), 0, "nothing is left on the PC");
        assert_eq!(
            std::fs::read(s.nas().join("2026-12-26/r.csv")).unwrap(),
            b"a"
        );
    }

    #[test]
    fn what_waits_is_sent_in_order_once_the_folder_is_back() {
        let s = Setup::new();
        s.away();
        let o = s.open(s.options());
        let put = o
            .put("logs", &day(), "r.csv", Content::File(&s.src("first")))
            .unwrap();
        assert!(!put.sent);
        for line in ["one", "two\nhalves", "three\n"] {
            o.put("logs", &[], "log.txt", Content::Line(line)).unwrap();
        }
        o.put("logs", &day(), "r.csv", Content::File(&s.src("second")))
            .unwrap();
        assert_eq!(o.waiting("logs"), 3, "lines of one file wait together");
        assert!(!s.nas().exists(), "the folder itself is never made");
        s.back();
        until("sent", || o.waiting("logs") == 0);
        let read = |f: &str| std::fs::read_to_string(s.nas().join(f)).unwrap();
        assert_eq!(read("log.txt"), "one\ntwo halves\nthree\n");
        assert_eq!(read("2026-12-26/r.csv"), "first");
        assert_eq!(read("2026-12-26/r (2).csv"), "second");
        until("told", || s.events.lock().unwrap().len() == 2);
        let events = s.events.lock().unwrap();
        assert!(matches!(&events[0], OutboxEvent::Away { folder, .. } if folder == "logs"));
        assert!(matches!(&events[1], OutboxEvent::Sent { .. }));
        assert_eq!(s.kept(), 0);
    }

    #[test]
    fn a_restart_loses_nothing_and_sends_nothing_twice() {
        let s = Setup::new();
        s.away();
        {
            let o = s.open(s.options());
            o.put("logs", &[], "sent.csv", Content::File(&s.src("same")))
                .unwrap();
            o.put("logs", &[], "new.csv", Content::File(&s.src("new")))
                .unwrap();
            o.put("logs", &[], "log.txt", Content::Line("one")).unwrap();
        }
        // Content whose label was never written, as after a power cut.
        std::fs::write(s.temp.path().join("outbox/0000000000000099.data"), "x").unwrap();
        s.back();
        // This one had arrived just before the PC went off; that line only in part.
        std::fs::write(s.nas().join("sent.csv"), "same").unwrap();
        std::fs::write(s.nas().join("log.txt"), "zero\non").unwrap();
        let o = s.open(s.options());
        until("sent", || o.waiting("logs") == 0);
        let mut there: Vec<_> = std::fs::read_dir(s.nas())
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        there.sort();
        assert_eq!(there, ["log.txt", "new.csv", "sent.csv"]);
        let log = std::fs::read_to_string(s.nas().join("log.txt")).unwrap();
        assert_eq!(log, "zero\non\none\n");
        assert_eq!(s.kept(), 0);
    }

    #[test]
    fn a_full_outbox_refuses_or_forgets_the_oldest() {
        let s = Setup::new();
        s.away();
        let o = s.open(OutboxOptions {
            max_bytes: 10,
            ..s.options()
        });
        let src = s.src("123456");
        o.put("logs", &[], "a", Content::File(&src)).unwrap();
        let e = o.put("logs", &[], "b", Content::File(&src)).unwrap_err();
        assert!(e.to_string().contains("already wait"), "{e}");

        let logs = s.open(OutboxOptions {
            dir: s.temp.path().join("log-outbox"),
            max_bytes: 10,
            drop_oldest: true,
            ..s.options()
        });
        for (name, line) in [("mon", "12345"), ("tue", "67890"), ("wed", "abcde")] {
            logs.put("logs", &[], name, Content::Line(line)).unwrap();
        }
        assert_eq!(logs.waiting("logs"), 1);
        let dropped = |e: &&OutboxEvent| matches!(e, OutboxEvent::Dropped { .. });
        assert_eq!(s.events.lock().unwrap().iter().filter(dropped).count(), 1);
        s.back();
        until("sent", || logs.waiting("logs") == 0);
        assert_eq!(std::fs::read(s.nas().join("wed")).unwrap(), b"abcde\n");
    }

    #[test]
    fn one_file_that_fails_does_not_hold_up_the_others() {
        let s = Setup::new();
        // A file stands where a folder is needed.
        std::fs::write(s.nas().join("2026-12-26"), "").unwrap();
        let o = s.open(s.options());
        let src = s.src("a");
        let bad = o.put("logs", &day(), "a.csv", Content::File(&src)).unwrap();
        assert!(!bad.sent);
        o.put("logs", &[], "b.csv", Content::File(&src)).unwrap();
        // A file is in the folder a moment before it is off the list, so the list is what to wait for.
        until("the other", || o.waiting("logs") == 1);
        assert!(s.nas().join("b.csv").exists());
        std::fs::remove_file(s.nas().join("2026-12-26")).unwrap();
        until("sent", || o.waiting("logs") == 0);
    }

    #[test]
    fn folders_this_pc_does_not_know_keep_waiting() {
        let s = Setup::new();
        let o = s.open(s.options());
        let put = o
            .put("other", &[], "a", Content::File(&s.src("a")))
            .unwrap();
        assert!(!put.sent);
        o.set_places(BTreeMap::from([("other".to_string(), s.nas())]));
        until("sent", || o.waiting("other") == 0);
        assert!(s.nas().join("a").exists());
    }

    #[test]
    fn log_lines_go_to_a_file_for_each_day() {
        let s = Setup::new();
        let send = crate::logging::LogSend {
            root: s.nas(),
            into: vec!["line1".into()],
            prefix: "PC7_".into(),
            new_folder: crate::logging::NewFolder::Month,
        };
        let mut log = LogSender::with_options(
            &send,
            OutboxOptions {
                collect: Duration::from_millis(20),
                ..s.options()
            },
            |_| {},
        );
        for line in ["started\n", "stopped\n"] {
            log.write_all(line.as_bytes()).unwrap();
            log.flush().unwrap();
        }
        let day = utc_day(SystemTime::now());
        let file = s
            .nas()
            .join(format!("line1/{}/PC7_instancer_{day}.log", &day[..7]));
        until("sent", || {
            std::fs::read_to_string(&file).is_ok_and(|t| t == "started\nstopped\n")
        });
    }
}
