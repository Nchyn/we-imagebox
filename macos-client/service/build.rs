use std::{env, fs, path::PathBuf};

// 与 Windows 客户端 build.rs 保持同一套输入：仓库根 dist-single/ 下四个文件。
// index.html 已是 JS/CSS 全内联的单文件页面，compress.worker.js 是唯一独立脚本。
fn main() {
    // CARGO_MANIFEST_DIR = <repo>/macos-client/service，仓库根往上两级
    let root = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap())
        .parent()
        .and_then(|p| p.parent())
        .expect("macos-client/service 应位于仓库根下")
        .to_owned();
    let dist = root.join("dist-single");
    let out = PathBuf::from(env::var("OUT_DIR").unwrap());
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
}
