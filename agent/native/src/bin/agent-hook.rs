use chrono::{SecondsFormat, Utc};
use serde_json::{json, Value};
use std::{
    env,
    error::Error,
    fs::OpenOptions,
    io::{self, Read, Write},
    os::unix::fs::OpenOptionsExt,
    path::PathBuf,
    process::{Command, ExitCode, Stdio},
};

fn run() -> Result<ExitCode, Box<dyn Error>> {
    let mut bytes = Vec::new();
    io::stdin().read_to_end(&mut bytes)?;
    let event: Value = serde_json::from_slice(&bytes)?;
    let id = event["session_id"].as_str().ok_or("missing session id")?;
    if id.is_empty()
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err("invalid session id".into());
    }
    let name = event["hook_event_name"]
        .as_str()
        .ok_or("missing event name")?;
    // launch.mjs supplies the same state path to both implementations.
    let root = PathBuf::from(env::var_os("QWEN4_STATE_DIR").ok_or("missing state directory")?);
    let goal = root.join(format!("goal-{id}.json")).try_exists()?;
    let handoff = name == "UserPromptSubmit" && root.join("shared.jsonl").try_exists()?;
    let marker = name == "Stop"
        && event["last_assistant_message"]
            .as_str()
            .is_some_and(|s| s.contains("<␊"));
    if goal || handoff || marker {
        let mut args = env::args_os().skip(1);
        let mut child = Command::new(args.next().ok_or("missing node")?)
            .arg(args.next().ok_or("missing hook script")?)
            .stdin(Stdio::piped())
            .spawn()?;
        let forwarded = child
            .stdin
            .take()
            .ok_or("missing hook stdin")?
            .write_all(&bytes);
        let status = child.wait()?;
        forwarded?;
        return Ok(ExitCode::from(status.code().unwrap_or(1) as u8));
    }
    let mut record = json!({"at": Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true),
                            "session": id, "event": name});
    if let Some(tool) = event.get("tool_name") {
        record["tool"] = tool.clone();
    }
    let mut line = serde_json::to_vec(&record)?;
    line.push(b'\n');
    OpenOptions::new()
        .create(true)
        .append(true)
        .mode(0o600)
        .open(root.join("events.jsonl"))?
        .write_all(&line)?;
    Ok(ExitCode::SUCCESS)
}
fn main() -> ExitCode {
    run().unwrap_or_else(|error| {
        eprintln!("agent-hook: {error}");
        ExitCode::FAILURE
    })
}
