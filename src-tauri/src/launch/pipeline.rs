//! 启动阶段与进度事件。
//!
//! 启动是一条流水线而不是一次系统调用：每个阶段单独计时、单独失败，错误文案带上
//! 阶段名，界面才能回答"卡在哪一步"。事件名 `game://stage`，负载见 `StageEvent`。

use serde::Serialize;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StageEvent {
    pub version_id: String,
    pub stage: String,
    pub label: String,
    pub progress: u8,
    pub error: String,
}

#[derive(Clone, Copy)]
pub(crate) struct StageSpec {
    pub id: &'static str,
    pub label: &'static str,
    pub weight: u8,
}

/// 权重合计 100。`spawn` 之后由 `Reporter::finish` 补上运行态事件。
pub(crate) const STAGES: &[StageSpec] = &[
    StageSpec {
        id: "resolve",
        label: "解析版本",
        weight: 20,
    },
    StageSpec {
        id: "java",
        label: "检查 Java",
        weight: 20,
    },
    StageSpec {
        id: "arguments",
        label: "拼装启动参数",
        weight: 30,
    },
    StageSpec {
        id: "spawn",
        label: "启动进程",
        weight: 30,
    },
];

fn spec(id: &str) -> StageSpec {
    STAGES
        .iter()
        .find(|spec| spec.id == id)
        .copied()
        .unwrap_or(StageSpec {
            id: "",
            label: "启动",
            weight: 0,
        })
}

pub(crate) struct Reporter<F: FnMut(StageEvent)> {
    version_id: String,
    emit: F,
    progress: u8,
}

impl<F: FnMut(StageEvent)> Reporter<F> {
    pub(crate) fn new(version_id: &str, emit: F) -> Self {
        Self {
            version_id: version_id.to_owned(),
            emit,
            progress: 0,
        }
    }

    pub(crate) fn step<T>(
        &mut self,
        id: &'static str,
        work: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        let spec = spec(id);
        let progress = self.progress;
        (self.emit)(StageEvent {
            version_id: self.version_id.clone(),
            stage: spec.id.to_owned(),
            label: spec.label.to_owned(),
            progress,
            error: String::new(),
        });

        match work() {
            Ok(value) => {
                self.progress = progress.saturating_add(spec.weight).min(100);
                Ok(value)
            }
            Err(message) => {
                let message = format!("{}失败：{message}", spec.label);
                (self.emit)(StageEvent {
                    version_id: self.version_id.clone(),
                    stage: spec.id.to_owned(),
                    label: spec.label.to_owned(),
                    progress,
                    error: message.clone(),
                });
                Err(message)
            }
        }
    }

    pub(crate) fn finish(&mut self) {
        self.progress = 100;
        (self.emit)(StageEvent {
            version_id: self.version_id.clone(),
            stage: "ready".to_owned(),
            label: "已启动".to_owned(),
            progress: 100,
            error: String::new(),
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::RefCell, rc::Rc};

    fn collect() -> (Rc<RefCell<Vec<StageEvent>>>, impl FnMut(StageEvent)) {
        let events = Rc::new(RefCell::new(Vec::new()));
        let sink = events.clone();
        (events, move |event| sink.borrow_mut().push(event))
    }

    #[test]
    fn weights_fill_progress_to_one_hundred() {
        let total: u8 = STAGES.iter().map(|spec| spec.weight).sum();
        assert_eq!(total, 100);
    }

    #[test]
    fn steps_emit_enter_and_advance_progress() {
        let (events, emit) = collect();
        let mut reporter = Reporter::new("1.20.1", emit);

        reporter.step("resolve", || Ok::<_, String>(1)).expect("ok");
        reporter.step("java", || Ok::<_, String>(2)).expect("ok");
        reporter.finish();

        let events = events.borrow();
        let stages: Vec<&str> = events.iter().map(|event| event.stage.as_str()).collect();
        assert_eq!(stages, vec!["resolve", "java", "ready"]);
        assert_eq!(events[0].progress, 0);
        assert_eq!(events[1].progress, 20);
        assert_eq!(events[2].progress, 100);
        assert!(events.iter().all(|event| event.version_id == "1.20.1"));
    }

    #[test]
    fn failure_carries_stage_label_and_stops_progress() {
        let (events, emit) = collect();
        let mut reporter = Reporter::new("1.20.1", emit);

        let error = reporter
            .step("java", || Err::<(), _>("找不到 Java".to_owned()))
            .expect_err("should fail");
        assert_eq!(error, "检查 Java失败：找不到 Java");

        let events = events.borrow();
        assert_eq!(events.len(), 2);
        assert_eq!(events[1].stage, "java");
        assert_eq!(events[1].progress, 0);
        assert_eq!(events[1].error, "检查 Java失败：找不到 Java");
    }

    #[test]
    fn unknown_stage_does_not_panic() {
        let (events, emit) = collect();
        let mut reporter = Reporter::new("1.20.1", emit);
        reporter.step("nope", || Ok::<_, String>(())).expect("ok");
        assert_eq!(events.borrow()[0].label, "启动");
    }
}
