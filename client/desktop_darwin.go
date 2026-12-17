package main

import (
	"bytes"
	"encoding/xml"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
)

const platform = "macOS"

var app = filepath.Join(home, "Applications", "Device Together.app")
var plist = filepath.Join(home, "Library", "LaunchAgents", "local.devicetogether.client.plist")
var lock *os.File

func single() bool {
	var err error
	lock, err = os.OpenFile(filepath.Join(dir, "active.lock"), os.O_CREATE|os.O_RDWR, 0600)
	return err == nil && syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) == nil
}
func prepare(*exec.Cmd) {}
func dialog(msg, buttons string) bool {
	out, e := exec.Command("/usr/bin/osascript", "-e", `on run argv
 activate
 return button returned of (display dialog (item 1 of argv) with title "Device Together" buttons `+buttons+`)
end run`, "--", msg).Output()
	return e == nil && strings.TrimSpace(string(out)) == "是"
}
func confirm(msg string) bool { return dialog(msg, `{"否","是"} default button "是"`) }
func notice(msg string)       { dialog(msg, `{"好"}`) }
func browse(url string) error { return command("/usr/bin/open", url).Run() }
func uninstall() error {
	if e := os.Remove(keyPath); e != nil && !os.IsNotExist(e) {
		return e
	}
	if e := os.Remove(plist); e != nil && !os.IsNotExist(e) {
		return e
	}
	return nil
}
func install() error {
	exe, e := os.Executable()
	if e != nil {
		return e
	}
	src := filepath.Clean(filepath.Join(filepath.Dir(exe), "../.."))
	if src != app {
		if e = os.MkdirAll(filepath.Dir(app), 0700); e != nil {
			return e
		}
		if e = command("/usr/bin/ditto", src, app).Run(); e != nil {
			return e
		}
	}
	if e = os.MkdirAll(filepath.Dir(plist), 0700); e != nil {
		return e
	}
	var buf bytes.Buffer
	target := filepath.Join(app, "Contents", "MacOS", "DeviceTogether")
	xml.EscapeText(&buf, []byte(target))
	data := `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>Label</key><string>local.devicetogether.client</string><key>RunAtLoad</key><true/><key>ProgramArguments</key><array><string>` + buf.String() + `</string><string>--background</string></array></dict></plist>`
	if e = os.WriteFile(plist, []byte(data), 0600); e != nil {
		return e
	}
	return command("/usr/bin/open", "-n", app, "--args", "--background").Run()
}
func candidates() []string {
	return []string{"/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex", "/Applications/Codex.app/Contents/Resources/codex", "/opt/homebrew/bin/codex", "/usr/local/bin/codex"}
}
func processes() *exec.Cmd { return command("/bin/ps", "-axo", "comm=") }
