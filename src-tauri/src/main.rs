#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if std::env::args_os().any(|arg| arg == "--ort-worker") {
        if let Err(err) = vrcpa_lib::ort_worker::run_stdio_worker() {
            eprintln!("[ort-worker] fatal: {err}");
            std::process::exit(1);
        }
        return;
    }

    vrcpa_lib::run();
}
