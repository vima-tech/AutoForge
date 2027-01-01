use std::{env, fs, path::Path};

// Tauri 启用应用权限后，旧的直接 invoke 也需要授权。与共享注册表沿用同一
// command 标记，避免手写第二份命令表。实际调用仍由注册表和桌面 handler 校验。
fn collect_commands(path: &Path, names: &mut Vec<String>) {
    if path.is_dir() {
        for entry in fs::read_dir(path).unwrap() {
            collect_commands(&entry.unwrap().path(), names);
        }
    } else if path.extension().is_some_and(|ext| ext == "rs") {
        let source = fs::read_to_string(path).unwrap();
        for item in syn::parse_file(&source).unwrap().items {
            let syn::Item::Fn(f) = item else { continue };
            if f.attrs.iter().any(|a| {
                let parts = &a.path().segments;
                parts.len() == 2
                    && (parts[0].ident == "autoforge_macros" || parts[0].ident == "tauri")
                    && parts[1].ident == "command"
            }) {
                names.push(f.sig.ident.to_string());
            }
        }
    }
}

fn main() {
    let mut names = vec!["ctx.list".into(), "ctx.assemble".into(), "ctx.fetch".into()];
    for path in ["src/commands", "src/desktop.rs"] {
        println!("cargo:rerun-if-changed={path}");
        collect_commands(Path::new(path), &mut names);
    }
    names.sort();
    let file = Path::new(&env::var_os("OUT_DIR").unwrap()).join("registered.toml");
    fs::write(
        &file,
        format!(
            r#"[[permission]]
identifier = "allow-registered-commands"
description = "Invoke registered AutoForge commands from the main window."
commands.allow = {names:?}
"#
        ),
    )
    .unwrap();
    let manifest = tauri_build::AppManifest::new()
        .permissions_path_pattern(file.to_string_lossy().into_owned().leak());
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest)).unwrap();
}
