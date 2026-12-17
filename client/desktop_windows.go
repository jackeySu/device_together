package main

import (
	"golang.org/x/sys/windows"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

const platform = "Windows"

func init() {
	dir = filepath.Join(os.Getenv("LOCALAPPDATA"), "DeviceTogether")
	keyPath = filepath.Join(dir, "device.key")
}

var app = filepath.Join(os.Getenv("LOCALAPPDATA"), "DeviceTogether", "DeviceTogether.exe")

const runKey = `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`

var mutex windows.Handle

func single() bool {
	var e error
	mutex, e = windows.CreateMutex(nil, false, windows.StringToUTF16Ptr("Local\\DeviceTogetherClient"))
	return e == nil
}
func prepare(c *exec.Cmd) { c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true} }
func dialog(msg string, flag uintptr) bool {
	r, _, _ := windows.NewLazySystemDLL("user32.dll").NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(windows.StringToUTF16Ptr(msg))), uintptr(unsafe.Pointer(windows.StringToUTF16Ptr("Device Together"))), flag|0x10000)
	return r == 6
}
func notice(msg string)       { dialog(msg, 0) }
func confirm(msg string) bool { return dialog(msg, 4) }
func system(name string) string {
	return filepath.Join(os.Getenv("SystemRoot"), "System32", name+".exe")
}
func browse(url string) error {
	return windows.ShellExecute(0, windows.StringToUTF16Ptr("open"), windows.StringToUTF16Ptr(url), nil, nil, 1)
}
func uninstall() error {
	if e := os.Remove(keyPath); e != nil && !os.IsNotExist(e) {
		return e
	}
	return command(system("reg"), "delete", runKey, "/v", "DeviceTogether", "/f").Run()
}
func install() error {
	exe, e := os.Executable()
	if e != nil {
		return e
	}
	if !strings.EqualFold(exe, app) {
		if e = os.MkdirAll(filepath.Dir(app), 0700); e != nil {
			return e
		}
		b, e := os.ReadFile(exe)
		if e != nil {
			return e
		}
		if e = os.WriteFile(app+".new", b, 0700); e != nil {
			return e
		}
		os.Remove(app + ".old")
		if _, e = os.Stat(app); e == nil {
			if e = os.Rename(app, app+".old"); e != nil {
				return e
			}
		}
		if e = os.Rename(app+".new", app); e != nil {
			return e
		}
	}
	if e = command(system("reg"), "add", runKey, "/v", "DeviceTogether", "/t", "REG_SZ", "/d", `"`+app+`" --background`, "/f").Run(); e != nil {
		return e
	}
	// Place a launcher in the current user's Start menu.
	shortcut := command(system("WindowsPowerShell/v1.0/powershell"), "-NoProfile", "-NonInteractive", "-Command", `$p=Join-Path ([Environment]::GetFolderPath('Programs')) 'Device Together.lnk'; $s=(New-Object -ComObject WScript.Shell).CreateShortcut($p); $s.TargetPath=Join-Path $env:LOCALAPPDATA 'DeviceTogether\DeviceTogether.exe'; $s.Save()`)
	_ = shortcut.Run()
	return command(app, "--background").Start()
}
func processes() *exec.Cmd { return command(system("tasklist"), "/FO", "CSV", "/NH") }
func candidates() []string {
	paths := []string{}
	// Look for the desktop app's bundled CLI in its Windows package.
	if loc, e := output(command(system("WindowsPowerShell/v1.0/powershell"), "-NoProfile", "-NonInteractive", "-Command", `Get-AppxPackage -Name OpenAI.Codex | Select-Object -ExpandProperty InstallLocation`), 4*time.Second); e == nil && strings.TrimSpace(loc) != "" {
		base := filepath.Join(strings.TrimSpace(loc), "app", "resources")
		paths = append(paths, filepath.Join(base, "codex.exe"), filepath.Join(base, "codex-cli", "bin", "codex.exe"))
	}
	for _, p := range []string{filepath.Join(os.Getenv("APPDATA"), "npm", "node_modules", "@openai", "codex"), filepath.Join(os.Getenv("LOCALAPPDATA"), "Programs", "Codex", "resources")} {
		for _, glob := range []string{"codex.exe", "vendor/*/codex/codex.exe", "node_modules/@openai/codex-win32-x64/vendor/*/codex/codex.exe", "codex-cli/bin/codex.exe"} {
			matches, _ := filepath.Glob(filepath.Join(p, glob))
			paths = append(paths, matches...)
		}
	}
	return paths
}
