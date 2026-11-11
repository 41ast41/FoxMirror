//! FoxMirror helper.
//!
//! Started by Brave/Vivaldi (native messaging) when the FoxMirror extension asks
//! for bookmarks. It reads a temporary copy of a Firefox-family profile's
//! bookmark database and never writes to the browser's own files.

mod bookmarks;
mod messaging;
mod profiles;
mod register;

use std::path::PathBuf;
use std::time::Instant;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
pub const HOST_NAME: &str = "com.foxmirror.host";

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let first = args.first().map(String::as_str).unwrap_or("");

    let code = match first {
        // Browsers start the host with the caller's origin as the first argument.
        a if a.starts_with("chrome-extension://") => messaging::run(),
        "--version" => {
            println!("FoxMirror helper {VERSION}");
            0
        }
        "--list" => cli_list(),
        "--dump" => cli_dump(
            args.iter().skip(1).find(|a| !a.starts_with("--")).map(PathBuf::from),
            args.iter().any(|a| a == "--json"),
        ),
        "--register" => match args.get(1) {
            Some(id) => report(register::register(id)),
            None => {
                eprintln!("Usage: foxmirror-host --register <extension-id>");
                2
            }
        },
        "--unregister" => report(register::unregister()),
        _ => {
            print_help();
            if first.is_empty() || first == "--help" || first == "-h" { 0 } else { 2 }
        }
    };
    std::process::exit(code);
}

fn print_help() {
    println!(
        "FoxMirror helper {VERSION}

This program is started automatically by the FoxMirror browser extension.
You don't need to run it yourself.

Commands for testing:
  --list                      List Firefox-family profiles that have bookmarks
  --dump [profile-folder]     Read bookmarks and print a summary
  --dump [profile-folder] --json   Print the full bookmark tree as JSON
  --register <extension-id>   Let Brave/Vivaldi/Chrome/Edge start this helper
  --unregister                Undo --register
  --version"
    );
}

fn report(r: Result<String, String>) -> i32 {
    match r {
        Ok(msg) => {
            println!("{msg}");
            0
        }
        Err(e) => {
            eprintln!("Error: {e}");
            1
        }
    }
}

fn cli_list() -> i32 {
    let list = profiles::find_all();
    if list.is_empty() {
        println!("No Firefox-family profiles with bookmarks were found.");
        return 1;
    }
    for p in &list {
        println!(
            "{}{} / {}\n    {}",
            if p.is_default { "* " } else { "  " },
            p.browser,
            p.name,
            p.path.display()
        );
    }
    println!("\n* = default profile for that browser");
    0
}

fn cli_dump(profile: Option<PathBuf>, as_json: bool) -> i32 {
    let dir = match profile.or_else(|| profiles::default_profile().map(|p| p.path)) {
        Some(d) => d,
        None => {
            eprintln!("No Firefox-family profile found.");
            return 1;
        }
    };
    let started = Instant::now();
    let snap = match bookmarks::read(&dir) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("Error: {e}");
            return 1;
        }
    };
    if as_json {
        println!("{}", serde_json::to_string_pretty(&snap.json).unwrap_or_default());
        return 0;
    }
    println!("Profile:   {}", dir.display());
    println!("Bookmarks: {}", snap.bookmarks);
    println!("Folders:   {}", snap.folders);
    println!("Skipped:   {} (separators and Firefox-only smart folders)", snap.skipped);
    for (name, _) in bookmarks::ROOTS {
        let n = snap.json["roots"][name].as_array().map(|a| a.len()).unwrap_or(0);
        println!("  {name:<8} {n} top-level items");
    }
    println!("Hash:      {}", snap.hash);
    println!("Read in:   {} ms", started.elapsed().as_millis());
    0
}
