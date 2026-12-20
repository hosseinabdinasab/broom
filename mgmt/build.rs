// The web UI's translations are whatever is in static/i18n/: a new language is a new file there, nothing else.
// Writes the list assets.rs ships (names, and in a local build their bytes).
use std::fmt::Write;

fn main() {
    let root = std::env::var("CARGO_MANIFEST_DIR").expect("set by cargo");
    let dir = std::path::Path::new(&root).join("static/i18n");
    println!("cargo:rerun-if-changed={}", dir.display());
    let mut files: Vec<String> = std::fs::read_dir(&dir)
        .expect("static/i18n")
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .filter(|n| n.ends_with(".json"))
        .collect();
    files.sort();
    let mut names = String::from("const I18N_NAMES: &[&str] = &[\n");
    let mut bytes = String::from(
        "#[cfg(not(feature = \"external-assets\"))]\nconst I18N_EMBEDDED: &[&[u8]] = &[\n",
    );
    for f in &files {
        let _ = writeln!(names, "    \"static/i18n/{f}\",");
        let _ = writeln!(
            bytes,
            "    include_bytes!(concat!(env!(\"CARGO_MANIFEST_DIR\"), \"/static/i18n/{f}\")),"
        );
    }
    let out = std::env::var("OUT_DIR").expect("set by cargo");
    std::fs::write(
        std::path::Path::new(&out).join("i18n.rs"),
        format!("{names}];\n{bytes}];\n"),
    )
    .expect("write i18n.rs");
}
