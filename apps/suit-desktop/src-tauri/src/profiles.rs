//! The webview can request a maintenance prompt on the next normal launch.
//! Only native startup code can select paths, review evidence or consent.
#[cfg(windows)]
mod windows;

use crate::state::AppState;
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};
use suit_core::{DataEnvironment, Error, ErrorCode};
use suit_import::{Blocker, maintenance::Maintenance};
use tauri::State;

const REQUEST: &str = "profile-request.json";

#[derive(Deserialize, Serialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum Task {
    Status,
    Cancel,
    ImportDemo,
    ImportProduction,
    StartEmpty,
    Switch,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    task: Task,
    english: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    available: bool,
    demo: bool,
    production: bool,
    pending: Option<Task>,
}

pub fn isolated() -> bool {
    cfg!(debug_assertions)
        && std::env::var_os("SUIT_DATA_DIR").is_some()
        && std::env::var_os("SUIT_ENV").is_some()
}

pub fn failure(_: Blocker) -> std::io::Error {
    std::io::Error::other("Profile maintenance required")
}

fn request(dir: &Path) -> Result<Option<Request>, Blocker> {
    let path = dir.join(REQUEST);
    if !path.try_exists()? {
        return Ok(None);
    }
    let metadata = fs::symlink_metadata(&path)?;
    if !metadata.is_file() || metadata.len() > 256 {
        return Err(Blocker::InvalidData);
    }
    serde_json::from_slice(&fs::read(path)?)
        .map(Some)
        .map_err(|_| Blocker::InvalidData)
}

fn schedule(m: &Maintenance, dir: &Path, task: Task, english: bool) -> Result<Status, Blocker> {
    let available = cfg!(windows) && !isolated();
    let path = dir.join(REQUEST);
    match task {
        Task::Status => (),
        Task::Cancel => {
            if path.try_exists()? {
                fs::remove_file(path)?
            }
        }
        _ if !available => return Err(Blocker::UnsafePath),
        _ => {
            use std::io::Write;
            let mut file = fs::File::create_new(path)?;
            file.write_all(
                &serde_json::to_vec(&Request { task, english })
                    .map_err(|_| Blocker::InvalidData)?,
            )?;
            file.sync_all()?;
        }
    }
    Ok(Status {
        available,
        demo: m.exists(DataEnvironment::Demo)?,
        production: m.exists(DataEnvironment::Production)?,
        pending: request(dir)?.map(|r| r.task),
    })
}

#[tauri::command]
pub fn app_profile(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    maintenance: State<'_, Maintenance>,
    task: Task,
    english: bool,
) -> Result<Status, Error> {
    if window.label() != "main" || state.database().is_none() {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "Profile unavailable",
        ));
    }
    schedule(&maintenance, &state.data_dir, task, english)
        .map_err(|_| Error::internal("Profile request failed"))
}

pub fn startup(dir: &Path) -> std::io::Result<Maintenance> {
    #[cfg(windows)]
    {
        windows::startup(dir).map_err(failure)
    }
    #[cfg(not(windows))]
    {
        let m = Maintenance::start(dir).map_err(failure)?;
        m.selected().map_err(failure)?;
        Ok(m)
    }
}
