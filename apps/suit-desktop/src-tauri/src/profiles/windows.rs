use super::{Blocker, DataEnvironment, Maintenance, Path, REQUEST, Request, Task, fs, request};
use DataEnvironment::{Demo, Production};
use rfd::{MessageButtons, MessageDialog, MessageDialogResult};
use serde_json::Value;
use suit_import::{
    Report,
    maintenance::{Action, Recovery, Review},
};

struct Text(Value);
impl Text {
    fn new(english: bool) -> Self {
        let raw = if english {
            include_str!("../../../src/locales/en.json")
        } else {
            include_str!("../../../src/locales/es.json")
        };
        Self(serde_json::from_str::<Value>(raw).expect("bundled locale")["profile"].clone())
    }
    fn t(&self, key: &str) -> &str {
        self.0[key].as_str().expect("profile locale")
    }
    fn name(&self, env: DataEnvironment) -> &str {
        self.t(if env == Demo { "demo" } else { "production" })
    }
    fn dialog(&self, body: &str) -> MessageDialog {
        MessageDialog::new()
            .set_title(self.t("title"))
            .set_description(body)
    }
    fn show(&self, body: &str) {
        self.dialog(body).show();
    }
    fn confirm(&self, body: &str, action: &str) -> bool {
        // TaskDialog selects the first button by default. Esc, dialog failure
        // and system results never match the explicit second custom button.
        let buttons =
            MessageButtons::OkCancelCustom(self.t("cancel").into(), self.t(action).into());
        matches!(self.dialog(body).set_buttons(buttons).show(),MessageDialogResult::Custom(s) if s==self.t(action))
    }
    fn summary(&self, r: &Report) -> String {
        let p = &r.pending;
        format!(
            "{} · {} {}\n{} QC · {} QC · {} {}\n{} {}\n{} {} · {} {} · {} {}",
            self.name(r.environment),
            r.viewers,
            self.t("viewers"),
            r.giveaway_qc,
            r.loyalty_qc,
            r.wallet_tickets,
            self.t("tickets"),
            self.t("wallet"),
            r.wallet_since
                .map(|at| at.to_string())
                .unwrap_or_else(|| "—".into()),
            self.t("games"),
            p.coin + p.quiz + p.races,
            self.t("draws"),
            p.giveaways,
            self.t("prizes"),
            p.prizes
        )
    }
    fn review(&self, r: &Review) -> bool {
        let action = match r.action {
            Action::Import => "import",
            Action::StartEmpty => "startEmpty",
            Action::Replace => "replace",
        };
        let mut body = format!(
            "{}\n{}\n{}\n{}",
            self.t(action),
            r.id,
            self.t("candidate"),
            self.summary(&r.candidate)
        );
        if let Some(sha) = &r.source_sha256 {
            body.push_str(&format!("\nSHA-256 · {}", &sha[..16]));
        }
        if let Some(old) = &r.destination {
            body.push_str(&format!(
                "\n\n{}\n{}\n{}",
                self.t("destination"),
                self.summary(old),
                self.t("warning")
            ));
        }
        if let Some(sha) = &r.recovery_sha256 {
            body.push_str(&format!(
                "\n{} · SHA-256 {}",
                self.t("verified"),
                &sha[..16]
            ));
        }
        body.push_str("\n\n");
        body.push_str(self.t(if r.action == Action::StartEmpty {
            "emptyWarning"
        } else {
            "cutover"
        }));
        self.confirm(&body, action)
    }
    fn reason(&self, b: Blocker) -> &str {
        self.t(match b {
            Blocker::LegacyWallet => "legacy",
            Blocker::Coin
            | Blocker::Race
            | Blocker::Quiz
            | Blocker::Prize
            | Blocker::Giveaway
            | Blocker::ActiveGame
            | Blocker::InconsistentState => "pending",
            Blocker::WrongEnvironment => "different",
            Blocker::SourceChanged | Blocker::Expired | Blocker::Busy | Blocker::NeedsBackup => {
                "closed"
            }
            Blocker::MissingTarget | Blocker::RecoveryRequired => "blocked",
            _ => "invalid",
        })
    }
}

async fn run(m: &mut Maintenance, task: Task, text: &Text) -> Result<bool, Blocker> {
    match task {
        Task::StartEmpty => m.start_empty(|r| text.review(r)).await,
        Task::Switch => {
            let env = match m.selected()? {
                Demo => Production,
                Production => Demo,
            };
            m.switch(env, |r| {
                text.confirm(
                    &format!("{}\n{}", text.t("switch"), text.summary(r)),
                    "switch",
                )
            })
            .await
        }
        Task::ImportDemo | Task::ImportProduction => {
            let env = if matches!(task, Task::ImportDemo) {
                Demo
            } else {
                Production
            };
            let Some(path) = rfd::FileDialog::new()
                .set_title(text.t("picker"))
                .add_filter("SQLite", &["sqlite", "sqlite3", "db"])
                .pick_file()
            else {
                return Ok(false);
            };
            let report = m.diagnose(&path, env).await?;
            if !report.blockers.is_empty() {
                let reasons = report
                    .blockers
                    .iter()
                    .map(|b| text.reason(*b))
                    .collect::<std::collections::BTreeSet<_>>();
                text.show(&format!(
                    "{}\n{}\n{}",
                    text.summary(&report),
                    reasons.into_iter().collect::<Vec<_>>().join("\n"),
                    text.t("resolve")
                ));
                return Ok(false);
            }
            m.import(&path, env, |r| text.review(r)).await
        }
        _ => Ok(false),
    }
}

pub(super) fn startup(root: &Path) -> Result<Maintenance, Blocker> {
    let mut m = Maintenance::start(root).inspect_err(|_| {
        let t = Text::new(false);
        t.show(t.t("blocked"));
    })?;
    let request = request(root);
    let text = Text::new(matches!(request, Ok(Some(Request { english: true, .. }))));
    if let Some((id, env, replace)) = m.pending() {
        let body = format!(
            "{}\n{} · {}\n{}",
            text.t("recovery"),
            text.name(env),
            id,
            text.t(if replace { "restoreInfo" } else { "quarantine" })
        );
        let buttons = MessageButtons::YesNoCancelCustom(
            text.t("stop").into(),
            text.t("finish").into(),
            text.t("restore").into(),
        );
        let choice = match text.dialog(&body).set_buttons(buttons).show() {
            MessageDialogResult::Custom(s) if s == text.t("finish") => Recovery::Finish,
            MessageDialogResult::Custom(s)
                if s == text.t("restore") && text.confirm(&body, "restore") =>
            {
                Recovery::Revert
            }
            _ => Recovery::Stop,
        };
        tauri::async_runtime::block_on(m.recover(choice))
            .inspect_err(|_| text.show(text.t("blocked")))?;
        text.show(&format!(
            "{} · {}",
            text.t("selected"),
            text.name(m.selected()?)
        ));
    } else if !super::isolated() {
        if root.join(REQUEST).try_exists()? {
            fs::remove_file(root.join(REQUEST))?;
        }
        match request {
            Ok(Some(req)) => match tauri::async_runtime::block_on(run(&mut m, req.task, &text)) {
                Ok(true) => text.show(&format!(
                    "{} · {}\n{}",
                    text.t("selected"),
                    text.name(m.selected()?),
                    text.t("check")
                )),
                Ok(false) => (),
                Err(b) => text.show(text.reason(b)),
            },
            Err(_) => text.show(text.t("invalid")),
            Ok(None) => (),
        }
    }
    m.selected().inspect_err(|_| text.show(text.t("blocked")))?;
    Ok(m)
}
