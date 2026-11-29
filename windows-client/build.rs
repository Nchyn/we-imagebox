use std::{env, fs, path::PathBuf};

/**
 * 把工具箱的单文件构建产物嵌入 exe。
 *
 * 前置：在仓库根目录执行 `pnpm build:single`，产出 dist-single/ 下四个文件：
 *   index.html           —— JS/CSS 全部内联的完整页面
 *   compress.worker.js   —— Web Worker（唯一独立脚本）
 *   favicon.svg / .ico   —— 图标
 *
 * 本脚本把它们复制进 OUT_DIR，再由 main.rs 用 include_bytes! 引用，
 * 因此不需要手工往仓库根拷贝任何东西。
 */
fn main() {
    // CARGO_MANIFEST_DIR = <repo>/windows-client，仓库根在上一级
    let root = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap())
        .parent()
        .unwrap()
        .to_owned();
    let dist = root.join("dist-single");
    let out = PathBuf::from(env::var("OUT_DIR").unwrap());

    // 源文件名 → OUT_DIR 里的目标名
    let assets = [
        ("index.html", "compressor.html"),
        ("compress.worker.js", "compress.worker.js"),
        ("favicon.svg", "favicon.svg"),
        ("favicon.ico", "favicon.ico"),
    ];

    for (src_name, dst_name) in assets {
        let src = dist.join(src_name);
        println!("cargo:rerun-if-changed={}", src.display());
        let bytes = fs::read(&src).unwrap_or_else(|e| {
            panic!(
                "读取 {} 失败：{e}\n请先在仓库根执行 pnpm build:single 生成 dist-single/",
                src.display()
            )
        });
        fs::write(out.join(dst_name), bytes).unwrap();
    }

    // 仅 Windows 目标设置 exe 图标与版本资源
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let icon = dist.join("favicon.ico");
        if icon.exists() {
            let mut res = winres::WindowsResource::new();
            res.set_icon(icon.to_str().unwrap());
            res.set("FileDescription", "Nchyn Toolbox 剪贴板");
            res.set("ProductName", "Nchyn Toolbox");
            res.compile().unwrap();
        }
    }
}
