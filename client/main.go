package main

import (
	"bytes"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

type M = map[string]any

var certB64, address string
var home, _ = os.UserHomeDir()
var config, _ = os.UserConfigDir()
var dir = filepath.Join(config, "DeviceTogetherClient")
var keyPath = filepath.Join(dir, "device.key")
var denied = errors.New("主机未授权或已撤销")
var offline = errors.New("无法验证或连接主机，请确认在同一局域网，主机 DT 已运行，并使用最新安装包")

type hub struct {
	url, key string
	client   *http.Client
}

func str(v any) string { s, _ := v.(string); return s }
func (h *hub) call(route string, body M) (M, error) {
	data, _ := json.Marshal(body)
	method := "POST"
	if body == nil {
		method = "GET"
		data = nil
	}
	r, e := http.NewRequest(method, h.url+route, bytes.NewReader(data))
	if e != nil {
		return nil, e
	}
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("X-DT", "1")
	if h.key != "" && body != nil {
		r.Header.Set("Authorization", "Bearer "+h.key)
	}
	resp, e := h.client.Do(r)
	if e != nil {
		return nil, offline
	}
	defer resp.Body.Close()
	if resp.StatusCode == 403 {
		return nil, denied
	}
	var out M
	if json.NewDecoder(io.LimitReader(resp.Body, 65536)).Decode(&out) != nil {
		return nil, offline
	}
	if resp.StatusCode != 200 {
		return nil, errors.New(str(out["error"]))
	}
	return out, nil
}
func discover() (*hub, error) {
	pem, _ := base64.StdEncoding.DecodeString(certB64)
	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM(pem) {
		return nil, offline
	}
	h := &hub{client: &http.Client{Timeout: 5 * time.Second, Transport: &http.Transport{TLSClientConfig: &tls.Config{RootCAs: pool, MinVersion: tls.VersionTLS12}}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
	candidates := []string{}
	conn, e := net.ListenUDP("udp4", nil)
	if e == nil {
		defer conn.Close()
		conn.SetDeadline(time.Now().Add(700 * time.Millisecond))
		conn.WriteToUDP([]byte("device-together/discover/1"), &net.UDPAddr{IP: net.IPv4bcast, Port: 48443})
		buf := make([]byte, 128)
		for {
			n, peer, err := conn.ReadFromUDP(buf)
			if err != nil {
				break
			}
			addr := strings.TrimPrefix(string(buf[:n]), "DT1 ")
			ip, port, err := net.SplitHostPort(addr)
			if err == nil && port == "8443" && peer.IP.IsPrivate() && peer.IP.String() == ip {
				candidates = append(candidates, addr)
				break
			}
		}
	}
	for _, addr := range append(candidates, address) {
		h.url = "https://" + addr
		if reply, e := h.call("/discover", nil); e == nil && reply["app"] == "Device Together" {
			return h, nil
		}
	}
	return nil, offline
}
func main() {
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "--background":
			background()
		case "--probe":
			h, e := discover()
			if e != nil {
				fmt.Println(e)
				os.Exit(1)
			}
			fmt.Println(h.url)
		}
		return
	}
	if e := setup(); e != nil {
		notice(e.Error())
	}
}
func token() string {
	b, _ := os.ReadFile(keyPath)
	if len(b) == 64 {
		return string(b)
	}
	return ""
}
func setup() error {
	key := token()
	if key != "" && !confirm("打开工作台？\n选择「否」可进入解除接入选项。") {
		if !confirm("确认撤销本机授权、退出关联浏览器并关闭登录自启？") {
			return nil
		}
		h, e := discover()
		if e != nil {
			if !confirm("主机离线，只移除本机凭证和自启？请另在主机撤销接入。") {
				return nil
			}
		} else {
			h.key = key
			if _, e = h.call("/join/leave", M{}); e != nil {
				return e
			}
		}
		return uninstall()
	}
	h, e := discover()
	if e != nil {
		return e
	}
	h.key = key
	if key != "" {
		s, e := h.call("/join/poll", M{})
		if e != nil {
			return e
		}
		if s["state"] != "accepted" {
			if e = uninstall(); e != nil {
				return e
			}
			key = ""
		}
	}
	if key == "" {
		if !confirm("发现主机 " + h.url + "\n申请加入？批准后会安装客户端，在登录系统时自动后台运行。双方可查看 Codex 对话、项目状态并向已打开的 Codex 发指令。请只连接自己的可信主机。SMB 不会自动连接。") {
			return nil
		}
		name, _ := os.Hostname()
		name = regexp.MustCompile(`[^-.\pL\pN_ ]`).ReplaceAllString(name, "_")
		if name == "" || len([]rune(name)) > 64 {
			name = platform
		}
		b := make([]byte, 32)
		if _, e = rand.Read(b); e != nil {
			return e
		}
		h.key = hex.EncodeToString(b)
		s, e := h.call("/join/request", M{"os": platform, "name": name})
		if e != nil {
			return e
		}
		for {
			if !confirm("校验码   " + str(s["code"]) + "\n请在 主机菜单栏 DT → 电脑接入审批中输入此码。5 分钟内批准后点「是」完成安装。点「否」撤回。") {
				_, e = h.call("/join/leave", M{})
				return e
			}
			v, e := h.call("/join/poll", M{})
			if e != nil {
				return e
			}
			if v["state"] == "accepted" {
				break
			}
			if v["state"] != "waiting" {
				return errors.New("申请被拒绝或已过期，请重新打开客户端")
			}
		}
		if e = os.MkdirAll(dir, 0700); e != nil {
			return e
		}
		f, e := os.OpenFile(keyPath, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
		if e != nil {
			return e
		}
		_, e = f.WriteString(h.key)
		f.Close()
		if e != nil {
			os.Remove(keyPath)
			return e
		}
	}
	if e = install(); e != nil {
		return fmt.Errorf("后台启动失败，请重新打开客户端重试：%w", e)
	}
	out, e := h.call("/join/open", M{})
	if e != nil {
		return e
	}
	return browse(h.url + "/join#" + str(out["ticket"]))
}
func background() {
	key := token()
	if key == "" || !single() {
		return
	}
	var h *hub
	var receipt, answer M
	for token() == key {
		if h == nil {
			var err error
			h, err = discover()
			if err != nil {
				time.Sleep(10 * time.Second)
				continue
			}
			h.key = key
			s, e := h.call("/join/poll", M{})
			if e != nil {
				h = nil
				time.Sleep(8 * time.Second)
				continue
			}
			if s["state"] != "accepted" {
				return
			}
		}
		info := status()
		info["answer"] = answer
		info["receipt"] = receipt
		out, e := h.call("/pulse", info)
		if e == denied {
			return
		}
		if e != nil {
			h = nil
			time.Sleep(6 * time.Second)
			continue
		}
		if token() != key {
			return
		}
		receipt = nil
		answer = nil
		if r, ok := out["read"].(M); ok {
			data := history(r)
			b, _ := json.Marshal(data)
			if len(b) > 5000000 {
				data = M{"error": "历史记录过大，请在本机查看"}
			}
			answer = M{"rid": r["rid"], "data": data}
		}
		if j, ok := out["job"].(M); ok {
			receipt = M{"id": j["id"], "result": runJob(j)}
		}
		if answer == nil && receipt == nil {
			time.Sleep(2 * time.Second)
		}
	}
}
func command(path string, args ...string) *exec.Cmd {
	c := exec.Command(path, args...)
	prepare(c)
	return c
}
