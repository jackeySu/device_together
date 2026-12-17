package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

func settings(id string) M {
	db := index("state")
	if db == nil {
		return nil
	}
	defer db.Close()
	var model, effort, provider string
	if db.QueryRow("SELECT coalesce(model,''),coalesce(reasoning_effort,''),model_provider FROM threads WHERE id=?", id).Scan(&model, &effort, &provider) != nil {
		return nil
	}
	data := M{"model": model, "effort": effort, "choices": []M{}}
	file := "models_cache.json"
	if provider == "custom" && strings.HasPrefix(model, "deepseek-") {
		file = "cc-switch-model-catalog.json"
	} else if provider != "openai" {
		return data
	}
	b, e := os.ReadFile(filepath.Join(root, file))
	if e != nil {
		return data
	}
	var catalog struct {
		Models []struct {
			Slug, Visibility string
			Name             string                    `json:"display_name"`
			Default          string                    `json:"default_reasoning_level"`
			Levels           []struct{ Effort string } `json:"supported_reasoning_levels"`
		}
	}
	if json.Unmarshal(b, &catalog) != nil {
		return data
	}
	choices := []M{}
	for _, m := range catalog.Models {
		if m.Visibility != "list" || m.Slug == "" || len(m.Levels) == 0 {
			continue
		}
		levels := []string{}
		for _, l := range m.Levels {
			levels = append(levels, l.Effort)
		}
		if m.Name == "" {
			m.Name = m.Slug
		}
		choices = append(choices, M{"model": m.Slug, "name": m.Name, "default": m.Default, "levels": levels})
	}
	data["choices"] = choices
	return data
}
func idle(id string) bool {
	data := history(M{"thread": id})
	if data["error"] != nil || data["queued"] != nil && data["queued"] != 0 {
		return false
	}
	turns := data["turns"].([]Turn)
	return len(turns) == 0 || turns[len(turns)-1].Status != "inProgress"
}
func apply(job M) string {
	id, model, effort := str(job["thread"]), str(job["model"]), str(job["effort"])
	choices, _ := settings(id)["choices"].([]M)
	if !slices.ContainsFunc(choices, func(c M) bool { return c["model"] == model && slices.Contains(c["levels"].([]string), effort) }) {
		return "不支持的模型或思考程度"
	}
	if !idle(id) {
		return "会话正在执行或有排队消息，请空闲后再试"
	}
	c := command(cli, "app-server")
	c.Dir = home
	in, e := c.StdinPipe()
	if e != nil {
		return "无法启动 Codex"
	}
	out, e := c.StdoutPipe()
	if e != nil || c.Start() != nil {
		return "无法启动 Codex"
	}
	timer := time.AfterFunc(13*time.Second, func() { c.Process.Kill(); out.Close() })
	defer func() { in.Close(); timer.Stop(); c.Process.Kill(); c.Wait() }()
	send := json.NewEncoder(in)
	recv := json.NewDecoder(out)
	call := func(n int, method string, params M) M {
		if send.Encode(M{"method": method, "id": n, "params": params}) != nil {
			return nil
		}
		for {
			var v M
			if recv.Decode(&v) != nil {
				return nil
			}
			if v["method"] != nil {
				if v["id"] != nil {
					send.Encode(M{"id": v["id"], "error": M{"code": -32601, "message": "No interactive approvals"}})
				}
				continue
			}
			if v["id"] == float64(n) {
				r, _ := v["result"].(M)
				return r
			}
		}
	}
	if call(1, "initialize", M{"clientInfo": M{"name": "device_together", "version": "1.0"}, "capabilities": M{"experimentalApi": true}}) == nil {
		return "无法初始化 Codex"
	}
	send.Encode(M{"method": "initialized"})
	t, _ := call(2, "thread/resume", M{"threadId": id, "excludeTurns": true})["thread"].(M)
	status, _ := t["status"].(M)
	if t["id"] != id || status["type"] != "idle" || t["canAcceptDirectInput"] == false || !idle(id) {
		return "会话非空闲或只读，未应用"
	}
	if call(3, "thread/settings/update", M{"threadId": id, "model": model, "effort": effort}) == nil {
		return "目标 Codex 未确认设置更新"
	}
	t, _ = call(4, "thread/read", M{"threadId": id})["thread"].(M)
	if t["model"] != model || t["reasoningEffort"] != effort {
		return "原生设置未确认，请刷新后检查"
	}
	return "已保存"
}

var projectMu sync.Mutex
var cached = []M{}
var nextScan time.Time

func projects() []M {
	projectMu.Lock()
	defer projectMu.Unlock()
	if time.Now().After(nextScan) {
		nextScan = time.Now().Add(time.Minute)
		go func() {
			base := env("DT_PROJECTS", filepath.Join(home, "codexProject"))
			dirs, _ := os.ReadDir(base)
			rows := []M{}
			for _, d := range dirs {
				if !d.IsDir() || strings.HasPrefix(d.Name(), ".") || len(rows) >= 100 {
					continue
				}
				path := filepath.Join(base, d.Name())
				row := M{"name": d.Name(), "branch": "", "summary": "未建仓库"}
				rows = append(rows, row)
				if _, e := os.Stat(filepath.Join(path, ".git")); e != nil {
					continue
				}
				c := command("git", "--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--ignore-submodules=all", "--porcelain=v2", "--branch")
				c.Dir = path
				s, e := output(c, 5*time.Second)
				if e != nil {
					row["summary"] = "Git 不可用"
					continue
				}
				row["summary"] = "干净"
				for _, l := range strings.Split(s, "\n") {
					if strings.HasPrefix(l, "# branch.head ") {
						row["branch"] = strings.TrimPrefix(l, "# branch.head ")
					} else if l != "" && !strings.HasPrefix(l, "#") {
						row["summary"] = "有改动"
					}
				}
			}
			projectMu.Lock()
			cached = rows
			nextScan = time.Now().Add(time.Minute)
			projectMu.Unlock()
		}()
	}
	return cached
}
