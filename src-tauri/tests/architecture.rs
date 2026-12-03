//! 架构约束：领域层不得依赖 Tauri 运行时。
//!
//! 用源码文本断言而不是模块依赖图，是为了让越界引用在 `cargo test` 阶段直接失败，
//! 不依赖人工 review。新增领域模块时把路径加进来。

#[test]
fn domain_layer_does_not_reference_tauri() {
    for file in [
        "src/version/manifest.rs",
        "src/version/patch.rs",
        "src/modpack.rs",
        "src/download/segments.rs",
    ] {
        let text = match std::fs::read_to_string(file) {
            Ok(text) => text,
            // 路径不存在说明模块已迁移，测试应失败而不是跳过。
            Err(error) => panic!("读取 {file} 失败：{error}"),
        };
        assert!(!text.contains("tauri::"), "{file} 不应依赖 tauri");
        assert!(!text.contains("AppHandle"), "{file} 不应依赖 AppHandle");
    }
}
