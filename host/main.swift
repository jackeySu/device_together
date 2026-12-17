import Cocoa
import Darwin

final class Host: NSObject, NSApplicationDelegate {
    private var task: Process?
    private var item: NSStatusItem!
    private var status: NSMenuItem!
    private var lock: Int32 = -1
    private var leaving = false
    private static func config(_ key: String) -> String {
        guard let value = Bundle.main.object(forInfoDictionaryKey: key) as? String else {
            fatalError("Missing build setting " + key)
        }
        return value
    }
    private let ip = Host.config("DTAddress")
    private let port = Host.config("DTPort")
    private var url: String { "https://" + ip + ":" + port }
    private let root = URL(fileURLWithPath: Host.config("DTRoot"))
    private let priv = URL(fileURLWithPath: Host.config("DTData")).appendingPathComponent("Private")

    func applicationDidFinishLaunching(_ notification: Notification) {
        try? FileManager.default.createDirectory(at: priv, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        lock = Darwin.open(priv.appendingPathComponent("host.lock").path, O_CREAT|O_RDWR, 0o600)
        if lock < 0 || flock(lock, LOCK_EX|LOCK_NB) != 0 { NSApp.terminate(nil); return }
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        item.button?.title = "DT"
        let menu = NSMenu()
        status = menu.addItem(withTitle: "正在启动", action: nil, keyEquivalent: "")
        menu.addItem(NSMenuItem.separator())
        for (s,a) in [("打开工作台",#selector(dashboard)),("电脑接入审批",#selector(approve)),("打开共享目录",#selector(folder)),("重新启动工作台",#selector(restart)),("退出并停止工作台",#selector(quit))]{
            menu.addItem(withTitle:s,action:a,keyEquivalent:"").target=self
        }
        item.menu=menu
        start()
    }
    func start(){
        if task?.isRunning == true || leaving { return }
        let p=Process()
        p.executableURL=URL(fileURLWithPath:Host.config("DTNode"))
        p.currentDirectoryURL=root
        p.arguments=["hub.mjs"]
        var env=ProcessInfo.processInfo.environment
        env["DT_HOST_PID"]=String(ProcessInfo.processInfo.processIdentifier)
        env["DT_IP"]=ip
        env["DT_PORT"]=port
        env["DT_HOME"]=Host.config("DTData")
        env["PATH"]="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        p.environment=env
        let log=priv.appendingPathComponent("host.log")
        FileManager.default.createFile(atPath:log.path,contents:nil,attributes:[.posixPermissions:0o600])
        if let handle=try? FileHandle(forWritingTo:log){p.standardOutput=handle;p.standardError=handle}
        p.terminationHandler = { [weak self] child in
            DispatchQueue.main.async {
                guard let self=self, self.task === child else {return}
                self.task=nil
                self.status.title="启动失败或已停止 · 检查 host.log"
                self.item.button?.title="DT !"
            }
        }
        do {try p.run();task=p;status.title="主机运行中 · " + ip + ":" + port;item.button?.title="DT"}
        catch{status.title="无法启动 · 检查 Node.js 和项目路径"}
    }
    func stop(){
        let p=task
        task=nil
        if let p=p,p.isRunning{p.terminate();p.waitUntilExit()}
    }
    @objc func restart(){stop();start()}
    @objc func quit(){NSApp.terminate(nil)}
    @objc func dashboard(){NSWorkspace.shared.open(URL(string:url)!) }
    @objc func approve(){NSWorkspace.shared.open(URL(string:url+"/join")!) }
    @objc func folder(){NSWorkspace.shared.open(priv.deletingLastPathComponent().appendingPathComponent("Shared"))}
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {dashboard();return true}
    func applicationWillTerminate(_ notification: Notification){leaving=true;stop()}
}
let app=NSApplication.shared
let delegate=Host()
app.setActivationPolicy(.accessory)
app.delegate=delegate
app.run()
