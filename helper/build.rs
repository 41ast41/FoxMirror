// Embeds the FoxMirror icon and version info into the .exe.
fn main() {
    println!("cargo:rerun-if-changed=../assets/icons/foxmirror.ico");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    let mut res = winresource::WindowsResource::new();
    res.set_icon("../assets/icons/foxmirror.ico");
    res.set("ProductName", "FoxMirror");
    res.set("FileDescription", "FoxMirror helper");
    if let Err(e) = res.compile() {
        println!("cargo:warning=Icon not embedded: {e}");
    }
}
