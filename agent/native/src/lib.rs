use napi_derive::napi;
use std::{collections::HashSet, ops::Range};

#[napi(object)]
pub struct Hunk {
    pub old_start: u32,
    pub old_lines: u32,
    pub new_start: u32,
    pub new_lines: u32,
    pub lines: Vec<String>,
}

fn append_lines(out: &mut Vec<String>, prefix: char, lines: &[&str]) {
    for line in lines {
        out.push(format!(
            "{prefix}{}",
            line.strip_suffix('\n').unwrap_or(line)
        ));
        if !line.ends_with('\n') {
            out.push(r"\ No newline at end of file".to_owned());
        }
    }
}

struct Replacement {
    old: Range<usize>,
    new: Range<usize>,
}

// Find replacements where the unchanged lines are the only possible longest
// common subsequence. Leave moves, ambiguous alignments and insert-only edits
// to the original diff implementation.
#[napi]
pub fn replacement_hunks(before: String, after: String, context: u32) -> Option<Vec<Hunk>> {
    let old: Vec<_> = before.split_inclusive('\n').collect();
    let new: Vec<_> = after.split_inclusive('\n').collect();
    let head = old.iter().zip(&new).take_while(|(a, b)| a == b).count();
    let tail = old[head..]
        .iter()
        .rev()
        .zip(new[head..].iter().rev())
        .take_while(|(a, b)| a == b)
        .count();
    let old_end = old.len() - tail;
    let new_end = new.len() - tail;
    if old_end == head || new_end == head {
        return None;
    }
    let mut edits = Vec::new();
    if old_end == new_end {
        let mut i = head;
        while i < old_end {
            if old[i] == new[i] {
                i += 1;
                continue;
            }
            let start = i;
            while i < old_end && old[i] != new[i] {
                i += 1;
            }
            edits.push(Replacement {
                old: start..i,
                new: start..i,
            });
        }
    } else {
        edits.push(Replacement {
            old: head..old_end,
            new: head..new_end,
        });
    }
    let removed: HashSet<_> = edits
        .iter()
        .flat_map(|e| old[e.old.clone()].iter().copied())
        .collect();
    let added: HashSet<_> = edits
        .iter()
        .flat_map(|e| new[e.new.clone()].iter().copied())
        .collect();
    if !removed.is_disjoint(&added) {
        return None;
    }
    let mut offset = head;
    for edit in &edits {
        if old[offset..edit.old.start]
            .iter()
            .any(|s| removed.contains(s) || added.contains(s))
        {
            return None;
        }
        offset = edit.old.end;
    }
    if old[offset..]
        .iter()
        .any(|s| removed.contains(s) || added.contains(s))
    {
        return None;
    }

    let context = context as usize;
    let mut result = Vec::new();
    let mut edits = edits.iter().peekable();
    while let Some(mut edit) = edits.next() {
        let old_start = edit.old.start.saturating_sub(context);
        let new_start = edit.new.start.saturating_sub(context);
        let mut cursor = old_start;
        let mut lines = Vec::new();
        loop {
            append_lines(&mut lines, ' ', &old[cursor..edit.old.start]);
            append_lines(&mut lines, '-', &old[edit.old.clone()]);
            append_lines(&mut lines, '+', &new[edit.new.clone()]);
            cursor = edit.old.end;
            if let Some(next) = edits.next_if(|next| next.old.start - cursor <= 2 * context) {
                edit = next;
            } else {
                break;
            }
        }
        let suffix = context.min(old.len() - cursor);
        append_lines(&mut lines, ' ', &old[cursor..cursor + suffix]);
        result.push(Hunk {
            old_start: (old_start + 1) as u32,
            new_start: (new_start + 1) as u32,
            old_lines: (cursor + suffix - old_start) as u32,
            new_lines: (edit.new.end + suffix - new_start) as u32,
            lines,
        });
    }
    Some(result)
}

// Darwin local sockets: never trust the pid or uid in an application message.
#[cfg(target_os = "macos")]
extern "C" {
    fn getsockopt(fd: i32, level: i32, opt: i32, val: *mut i32, len: *mut u32) -> i32;
    fn getpeereid(fd: i32, uid: *mut u32, gid: *mut u32) -> i32;
    fn proc_pidinfo(pid: i32, flavor: i32, arg: u64, buf: *mut u64, len: i32) -> i32;
}

#[cfg(target_os = "macos")]
#[napi]
pub fn peer_pid(fd: i32) -> Option<i32> {
    let (mut pid, mut len) = (0, 4);
    // SOL_LOCAL, LOCAL_PEERPID
    let rc = unsafe { getsockopt(fd, 0, 2, &mut pid, &mut len) };
    (rc == 0 && len == 4 && pid > 0).then_some(pid)
}

#[cfg(target_os = "macos")]
#[napi]
pub fn peer_uid(fd: i32) -> Option<u32> {
    let (mut uid, mut gid) = (0, 0);
    let rc = unsafe { getpeereid(fd, &mut uid, &mut gid) };
    (rc == 0).then_some(uid)
}

#[cfg(target_os = "macos")]
#[napi]
pub fn process_birth(pid: i32) -> Option<String> {
    // PROC_PIDTBSDINFO, Darwin proc_bsdinfo ends in two u64 timeval fields.
    let mut info = [0u64; 17];
    let size = std::mem::size_of_val(&info) as i32;
    let n = unsafe { proc_pidinfo(pid, 3, 0, info.as_mut_ptr(), size) };
    (pid > 0 && n == size).then(|| format!("{}:{}", info[15], info[16]))
}
