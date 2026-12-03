use std::process::Command;

/// 把 git 短哈希注入编译产物，供「关于」页显示构建来源；
/// 没有 git 或不在仓库里时保持 `unknown`，不阻断构建。
fn build_hash() -> String {
    Command::new("git")
        .args(["rev-parse", "--short", "HEAD"])
        .output()
        .ok()
        .filter(|output| output.status.success())
        .and_then(|output| String::from_utf8(output.stdout).ok())
        .map(|text| text.trim().to_owned())
        .filter(|text| !text.is_empty())
        .unwrap_or_else(|| "unknown".to_owned())
}

fn main() {
    println!("cargo:rustc-env=GLIMMER_BUILD_HASH={}", build_hash());
    println!("cargo:rerun-if-changed=../.git/HEAD");
    tauri_build::build()
}
